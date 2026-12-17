import { File, UserFile, User, FileChunk, bytesSharedElsewhere } from './models.js';
import { deleteBotMessage } from './telegramBot.js';
import { acquireClient, releaseClient } from './telegramPool.js';
import { deleteMessage } from './telegram.js';
import fs from 'fs/promises';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import { getActiveTempPaths } from './bgUploadStore.js';
import { cleanupResumableSessions } from './resumableUpload.js';

/** Multipart temp files older than this are orphans (a live upload keeps writing, so its mtime is fresh). */
export const STALE_TEMP_MS = 3 * 60 * 60 * 1000;

function requestTempPaths(files: unknown): string[] {
  if (!files || typeof files !== 'object') return [];
  const out: string[] = [];
  for (const entry of Object.values(files as Record<string, unknown>)) {
    for (const f of Array.isArray(entry) ? entry : [entry]) {
      const p = (f as { tempFilePath?: unknown } | null)?.tempFilePath;
      if (typeof p === 'string' && p) out.push(p);
    }
  }
  return out;
}

/**
 * Express middleware, right after express-fileupload: once the request is over (answered, refused or
 * aborted), delete the temp files it wrote unless a background upload took them over. Routes that
 * refuse an upload (401, 400, 413, 429) or never expected a file no longer leave bytes in the temp dir.
 */
export function sweepRequestTempFiles(req: Request, res: Response, next: NextFunction) {
  const temps = requestTempPaths((req as any).files);
  if (temps.length) {
    let swept = false;
    const sweep = () => {
      if (swept) return;
      swept = true;
      const active = getActiveTempPaths();
      for (const p of temps) if (!active.has(p)) fs.unlink(p).catch(() => {});
    };
    res.once('finish', sweep);
    res.once('close', sweep);
  }
  next();
}

/** Janitor pass: orphaned temp files older than STALE_TEMP_MS, then expired resumable sessions. */
export async function cleanStaleTempFiles(dir: string, now = Date.now()): Promise<number> {
  const active = getActiveTempPaths();
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  let removed = 0;
  for (const n of names) {
    const fp = path.join(dir, n);
    if (active.has(fp) || active.has(`${dir}/${n}`)) continue; // a background upload still reads it
    const st = await fs.stat(fp).catch(() => null);
    if (!st || !st.isFile() || now - st.mtimeMs <= STALE_TEMP_MS) continue; // dirs (resumable/) are not temp files
    await fs.unlink(fp).then(() => { removed++; }, () => {});
  }
  if (removed > 0) console.log(`[temp-janitor] removed ${removed} stale file(s) from ${dir}`);
  await cleanupResumableSessions(now);
  return removed;
}

/** Telegram deletes that fail are retried each run for this long before the rows are dropped anyway. */
const DELETE_RETRY_MS = 24 * 60 * 60 * 1000;

export async function cleanupExpiredFiles() {
  const expiredFiles = await File.find({
    expiry_at: { $ne: null, $lt: new Date() }
  });

  for (const file of expiredFiles) {
    try {
      console.log(`[cron] cleaning up expired file: slug=${file.slug}, storage_mode=${file.storage_mode}`);
      // Set when a Telegram delete fails, so the rows stay and the next run tries again.
      let telegramLeft = false;

      // An instant copy shares its bytes with another drop: drop only this one's rows.
      const shared = await bytesSharedElsewhere(file);
      if (shared) await FileChunk.deleteMany({ file_slug: file.slug }).catch(() => {});

      // 1. Delete standard/secure messages from Telegram
      if (shared) {
        // nothing to delete in Telegram
      } else if (file.storage_mode === 'standard') {
        if (file.is_chunked) {
          const chunks = await FileChunk.find({ file_slug: file.slug });
          for (const chunk of chunks) {
            await deleteBotMessage(chunk.telegram_message_id).catch((e) => {
              telegramLeft = true;
              console.error(`[cron] failed standard chunk deletion:`, e?.message);
            });
          }
          if (!telegramLeft) await FileChunk.deleteMany({ file_slug: file.slug }).catch(() => {});
        } else if (file.telegram_message_id) {
          await deleteBotMessage(file.telegram_message_id).catch((e) => {
            telegramLeft = true;
            console.error(`[cron] failed standard file deletion:`, e?.message);
          });
        }
      } else if (file.storage_mode === 'secure' && (file.telegram_message_id || file.is_chunked)) {
        // For secure files, locate the uploader's session and channel ID
        const userFile = await UserFile.findOne({ slug: file.slug });
        if (userFile) {
          const user = await User.findById(userFile.user_id);
          const targetChannelId = (file as any).channel_id;
          const candidateChannels: number[] = [];
          if (targetChannelId) {
            candidateChannels.push(targetChannelId);
          } else if (user) {
            if (user.channel_id) candidateChannels.push(user.channel_id);
            if (user.channel_ids && Array.isArray(user.channel_ids)) {
              user.channel_ids.forEach((cid: number) => {
                if (!candidateChannels.includes(cid)) candidateChannels.push(cid);
              });
            }
          }

          if (user && user.telegram_session && candidateChannels.length > 0) {
            // Multi-part Secure files are several messages; delete every part.
            const ids = file.is_chunked
              ? (await FileChunk.find({ file_slug: file.slug })).map((c) => parseInt(c.telegram_message_id, 10))
              : [parseInt(file.telegram_message_id, 10)];
            if (!ids.length || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
              console.warn(`[cron] invalid telegram_message_id for file ${file.slug}, skipping deleteMessage`);
            } else {
              const client = await acquireClient(user.telegram_session);
              telegramLeft = true;
              try {
                for (const channelId of candidateChannels) {
                  try {
                    for (const id of ids) await deleteMessage(client, channelId, id);
                    if (file.is_chunked) await FileChunk.deleteMany({ file_slug: file.slug }).catch(() => {});
                    telegramLeft = false;
                    break;
                  } catch (e: any) {
                    console.error(`[cron] failed secure file deletion attempt on channel ${channelId}:`, e?.message);
                  }
                }
              } finally {
                releaseClient(user.telegram_session);
              }
            }
          }
        }
      }

      // 2. Telegram still holds it: keep the rows and retry next run, for a day at most.
      if (telegramLeft && Date.now() - new Date(file.expiry_at!).getTime() < DELETE_RETRY_MS) {
        console.warn(`[cron] Telegram delete failed for ${file.slug}; retrying next run`);
        continue;
      }
      const tempPath = (file as any).temp_file_path as string | undefined;
      if (tempPath && !shared) await fs.unlink(tempPath).catch(() => {});

      // 3. Delete database records
      await UserFile.deleteMany({ slug: file.slug });
      await File.deleteOne({ _id: file._id });
      console.log(`[cron] cleaned up expired file ${file._id} (slug: ${file.slug})`);
    } catch (err) {
      console.error(`[cron] failed to cleanup file ${file._id}:`, err);
    }
  }
}