import { Router, Request, Response } from 'express';
import fs from 'fs/promises';
import fsSync from 'fs';
import {
  sendFileToChannel,
  downloadFile,
  streamFileToResponse,
  parseRangeHeader,
  isSessionAuthError,
  streamPartsToResponse,
  downloadParts,
  deleteMessage,
} from './telegram.js';
import { acquireClient, releaseClient, invalidateClient, secureMaxBytes, MAX_UPLOAD_BYTES, TELEGRAM_FILE_MAX } from './telegramPool.js';
import { isBotMtprotoConfigured, botChannelId, botSessionString, getBotClient } from './botMtproto.js';
import { uploadPartsInWorker, splitParts } from './secureUpload.js';
import {
  streamBotFileToResponse,
  downloadBotFileBuffer,
  deleteBotMessage,
  streamChunkedBotFileToResponse,
  downloadChunkedBotFileBuffer,
} from './telegramBot.js';
import {
  uploadViaStandardQueue,
  uploadChunkedViaQueue,
  STANDARD_MAX_BYTES,
  STANDARD_CHUNK_SIZE,
} from './standardStorage.js';
import { extractAuth, usesSecureStorage, signDownloadToken } from './jwtAuth.js';
import { roleFor, ownerUser, effectiveAccess, cleanEmails, type Role } from './sharing.js';
import { previewFile, previewStatus, startPreview, dropPreview, VIDEO_PREVIEW_MAX_SOURCE } from './videoPreview.js';
import { sendShareInvite } from './email.js';
import { getTracks, subtitleFile, subtitleStatus, streamConverted, dropMedia } from './media.js';
import { User, File, AbuseFlag, UserFile, FileChunk, StorageMode, Notification, type IUser } from './models.js';
import { initUploadProgress, updateUploadProgress, markUploadDone, markUploadFailed, getUploadProgress } from './uploadProgressStore.js';
import { registerBgUpload, completeBgUpload, failBgUpload, getBgUpload } from './bgUploadStore.js';
import crypto from 'crypto';
import { registerSseClient, unregisterSseClient } from './sse.js';
import path from 'path';
import AdmZip from 'adm-zip';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

const router = Router();

const localUploadDir = isLocalDevelopmentStorage();
function isLocalDevelopmentStorage() {
  return process.env.NODE_ENV === 'development' && process.env.VOIDBOX_LOCAL_UPLOAD_DIR
    ? path.resolve(process.env.VOIDBOX_LOCAL_UPLOAD_DIR) : null;
}

function buildCandidateChannels(
  fileChannelId: number | undefined | null,
  auth: { channel_id?: number } | null | undefined,
  dbUser: { channel_id?: number; channel_ids?: number[] } | null | undefined
): number[] {
  const candidateChannels: number[] = [];
  if (fileChannelId) {
    candidateChannels.push(fileChannelId);
  } else {
    if (auth?.channel_id && !candidateChannels.includes(auth.channel_id)) {
      candidateChannels.push(auth.channel_id);
    }
    if (dbUser?.channel_id && !candidateChannels.includes(dbUser.channel_id)) {
      candidateChannels.push(dbUser.channel_id);
    }
    if (dbUser?.channel_ids && Array.isArray(dbUser.channel_ids)) {
      dbUser.channel_ids.forEach((cid: number) => {
        if (!candidateChannels.includes(cid)) {
          candidateChannels.push(cid);
        }
      });
    }
  }
  return candidateChannels;
}
const isDev = process.env.NODE_ENV !== 'production';

/**
 * Read-only file traffic: previews, thumbnails, video range requests, file info. One library page
 * or one video seek makes dozens of these, so they get their own generous per-IP budget instead of
 * sharing the general one (which used to 429 previews and thumbnails during normal browsing).
 */
const MEDIA_READ = /^\/(download|thumb|file|note-content|zip-list|video-preview)\//;
export function isMediaRead(method: string, path: string): boolean {
  return (method === 'GET' || method === 'HEAD') && MEDIA_READ.test(path);
}
const mediaLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isDev ? 50_000 : 1500,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !isMediaRead(req.method, req.path),
});

// Global: 200 req/min — generous enough for library pages, tight enough to block abuse
const limiter = rateLimit({ windowMs: 60 * 1000, max: isDev ? 5_000 : 200, skip: (req) => isMediaRead(req.method, req.path) });

// Progress polling: dedicated 500 req/min limiter (registered BEFORE global limiter)
const progressLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isDev ? 50_000 : 500,
  standardHeaders: true,
  legacyHeaders: false,
});

// GET /upload-progress/:uploadId — polled by frontend during upload/processing phase
// Must be registered BEFORE router.use(limiter) to bypass the global rate limit.
router.get('/upload-progress/:uploadId', progressLimiter, (req, res) => {
  const { uploadId } = req.params;
  const progress = getUploadProgress(uploadId);
  if (!progress) {
    return res.json({ totalBytes: 0, processedBytes: 0, totalChunks: 0, processedChunks: 0, done: false });
  }
  res.json(progress);
});

// mydrops: dedicated 600 req/min so the library page never 429s
const mydropsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isDev ? 50_000 : 600,
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(mediaLimiter);
router.use(limiter);

/** Thumbnails come from the browser as small JPEG data URLs. Anything else, or anything big, is dropped. */
const MAX_THUMBNAIL_CHARS = 256 * 1024;
function cleanThumbnail(v: unknown): string | undefined {
  return typeof v === 'string' && v.length <= MAX_THUMBNAIL_CHARS && /^data:image\/(jpeg|png|webp);base64,/.test(v) ? v : undefined;
}

/** In lite mode (?lite=1) lists carry has_thumbnail instead of the image itself; the app loads
 *  each one from /thumb/:slug, so the list stays a few KB instead of tens of KB per drop. */
function liteRows<T extends { thumbnail?: string | null }>(rows: T[]) {
  return rows.map(({ thumbnail, ...rest }) => ({ ...rest, has_thumbnail: Boolean(thumbnail) }));
}

function isValidDate(d: any) {
  return !isNaN(new Date(d).getTime());
}

/** Phones often send an empty or generic type. Serve a real one by extension so iOS plays video and shows images. */
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  heic: 'image/heic', heif: 'image/heif', svg: 'image/svg+xml', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip',
};
function serveMime(file: { name?: string; mimetype?: string | null }): string {
  if (file.mimetype && file.mimetype !== 'application/octet-stream') return file.mimetype;
  const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function safeFilename(name: string): string {
  return path.basename(name).replace(/[^a-zA-Z0-9_\-.]/g, '_');
}

export async function resolveSecureMode(req: Request): Promise<{
  auth: NonNullable<ReturnType<typeof extractAuth>>;
  user: IUser;
  secure: boolean;
  effectiveSession: string | undefined;
  effectiveChannelId: number | undefined;
} | null> {
  const auth = extractAuth(req);
  if (!auth) return null;
  const user = await User.findById(auth.id);
  if (!user) return null;
  // Fall back to DB values if JWT is missing session/channel (stale token scenario)
  const effectiveSession: string | undefined = auth.session || user.telegram_session || undefined;
  const effectiveChannelId: number | undefined = auth.channel_id || user.channel_id || undefined;
  const secure = Boolean(
    (user.secure_upload_enabled ?? auth.secure_upload_enabled) &&
    effectiveSession &&
    effectiveChannelId &&
    user.telegram_id
  );
  return { auth, user, secure, effectiveSession, effectiveChannelId };
}

// POST /upload
// Public: upload limits, so the app can check sizes before sending anything.
router.get('/limits', (_req, res) => {
  res.json({ maxUploadBytes: MAX_UPLOAD_BYTES, telegramPartBytes: TELEGRAM_FILE_MAX });
});

/**
 * A new upload whose Telegram step failed must not stay in the owner's vault as a normal drop.
 * Its vault entry and temp copy go now. The File row stays 'failed' for a while so the uploader's
 * poll of GET /file/:slug can see what happened, then it goes too. The app retries by sending the
 * file again, so nothing else needs the temp copy.
 */
const FAILED_UPLOAD_KEEP_MS = 10 * 60 * 1000;
export async function discardFailedUpload(slug: string, tempPath: string | undefined, uploadId: string, error: string) {
  markUploadFailed(uploadId, error.slice(0, 300));
  await File.updateOne({ slug }, { tg_upload_status: 'failed', $unset: { bg_upload_id: '', temp_file_path: '' } }).catch(() => {});
  await Promise.allSettled([
    UserFile.deleteMany({ slug }),
    FileChunk.deleteMany({ file_slug: slug }),
    tempPath ? fs.unlink(tempPath) : Promise.resolve(),
  ]);
  setTimeout(() => { File.deleteOne({ slug, tg_upload_status: 'failed' }).catch(() => {}); }, FAILED_UPLOAD_KEEP_MS).unref?.();
}

/** Largest upload this account may send now (also checked when a resumable session starts). */
export function uploadMaxBytes(secure: boolean): number {
  return secure || isBotMtprotoConfigured() ? MAX_UPLOAD_BYTES : STANDARD_MAX_BYTES;
}

/**
 * Everything after the bytes are on disk. POST /upload (one multipart request) and the resumable
 * upload's complete step (resumableUpload.ts, which puts the assembled temp file in req.files) both
 * end here, so storage, progress and failure handling are one code path.
 */
export async function handleUpload(req: Request, res: Response) {
  const resolved = await resolveSecureMode(req);
  if (!resolved) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const { auth, user, effectiveSession, effectiveChannelId } = resolved;
  const isNote = req.body.is_note === 'true';
  // Who can open it (sharing.ts). New drops are private unless the uploader picks "Anyone with the link".
  const access = req.body.access === 'link' ? 'link' as const : 'restricted' as const;
  const folder = cleanName(req.body.folder);
  if (folder && !user.folders?.includes(folder)) {
    return res.status(400).json({ error: 'The selected folder no longer exists.' });
  }
  const secure = isNote ? false : resolved.secure;

  const u = user as any;
  console.log(
    `[upload] mode=\x1b[${secure ? '32' : '33'}m${secure ? 'SECURE' : 'STANDARD'}\x1b[0m` +
    ` | secure_enabled=${u.secure_upload_enabled}` +
    ` | has_session=${!!effectiveSession}` +
    ` | jwt_session=${!!auth.session}` +
    ` | db_session=${!!u.telegram_session}` +
    ` | channel_id=${effectiveChannelId ?? 'none'}` +
    ` | telegram_id=${u.telegram_id ?? 'none'}`
  );

  // If user wants secure but credentials are missing, fail loudly instead of silent fallback
  if (u.secure_upload_enabled && !secure && !isNote) {
    return res.status(400).json({
      error: 'Telegram session missing. Please re-link Telegram to use Secure Upload.',
      code: 'telegram_link_required',
    });
  }

  if (!req.files?.file) {
    return res.status(400).json({ error: 'No file uploaded.' });
  }

  const file = Array.isArray(req.files.file) ? req.files.file[0] : req.files.file;
  const { name, size, mimetype, data, tempFilePath } = file;
  const tempPath = tempFilePath;

  // Files larger than Telegram's per-file limit are stored as several parts, so the only cap is
  // the server's temp disk (MAX_UPLOAD_BYTES). Standard over the legacy Bot API keeps its 2 GB cap.
  const maxSize = uploadMaxBytes(secure);
  if (size > maxSize) {
    if (tempPath) fs.unlink(tempPath).catch(() => {});
    return res.status(413).json({ error: `File too large (max ${Math.round(maxSize / 1024 ** 3)} GB per upload).` });
  }

  const slug = crypto.randomBytes(12).toString('base64url');
  const ext = path.extname(name);
  const uniqueName = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  const storage_mode: StorageMode = secure ? 'secure' : 'standard';

  const uploader_ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '') as string;
  let expiry_at: Date | undefined;
  if (req.body.expiry_at && isValidDate(req.body.expiry_at)) {
    const d = new Date(req.body.expiry_at);
    if (d <= new Date()) {
      if (tempPath) fs.unlink(tempPath).catch(() => {});
      return res.status(400).json({ error: 'Expiry date must be in the future.' });
    }
    expiry_at = d;
  } else if (req.body.expiry_days && !isNaN(Number(req.body.expiry_days))) {
    const days = Number(req.body.expiry_days);
    if (days <= 0) {
      if (tempPath) fs.unlink(tempPath).catch(() => {});
      return res.status(400).json({ error: 'Expiry days must be greater than 0.' });
    }
    expiry_at = new Date(Date.now() + days * 86400000);
  }
  const uploadId = typeof req.body.upload_id === 'string' ? req.body.upload_id : crypto.randomUUID();

  // The isolated localhost launcher provides a dedicated filesystem store for demo uploads.
  if (localUploadDir && !secure) {
    const storedPath = path.join(localUploadDir, slug);
    try {
      await fs.mkdir(localUploadDir, { recursive: true });
      if (tempPath) {
        await fs.copyFile(tempPath, storedPath, fsSync.constants.COPYFILE_EXCL);
        await fs.unlink(tempPath).catch(() => {});
      } else {
        await fs.writeFile(storedPath, data, { flag: 'wx' });
      }
      await File.create({ access, name, size, mimetype, slug, uploader_ip, storage_mode, expiry_at,
        telegram_file_id: '', telegram_message_id: '', tg_upload_status: 'done', temp_file_path: storedPath });
      await UserFile.create({ user_id: auth.id, name, size, mimetype, slug, storage_mode, expiry_at,
        notes: req.body.notes || undefined, folder, thumbnail: cleanThumbnail(req.body.thumbnail), type: isNote ? 'note' : 'file' });
      return res.status(201).json({ slug, storage_mode, bg_upload: false, backend: 'local',
        file: { name, size, mimetype, created_at: new Date().toISOString(), download_count: 0, expiry_at: expiry_at ?? null } });
    } catch (error) {
      await Promise.allSettled([File.deleteOne({ slug }), fs.unlink(storedPath)]);
      if (tempPath) await fs.unlink(tempPath).catch(() => {});
      console.error('[local-upload] save failed:', error);
      return res.status(500).json({ error: 'Could not save file locally.' });
    }
  }

  const uploadSource = tempPath || data;

  // ════════════════════════════════════════════════════════════════════════════
  // SECURE PATH: background GramJS upload
  // ════════════════════════════════════════════════════════════════════════════
  if (secure) {
    if (!tempPath) {
      return res.status(400).json({ error: 'Temp file path missing — cannot use worker upload.' });
    }
    // One Telegram file per part: 2000 MiB, or 4000 MiB when the linked account has Premium.
    const secureParts = splitParts(size, await secureMaxBytes(effectiveSession!));
    const multiPart = secureParts.length > 1;

    try {
      // 1. Create DB records immediately with status='pending'
      await File.create({ access,
        name, size, mimetype, slug, uploader_ip,
        telegram_file_id: '',
        telegram_message_id: '',
        storage_mode,
        tg_upload_status: 'pending',
        temp_file_path: tempPath,
        bg_upload_id: uploadId,
        download_count: 0,
        channel_id: effectiveChannelId,
        ...(multiPart && { is_chunked: true, total_chunks: secureParts.length, part_transport: 'mtproto' }),
        ...(expiry_at && { expiry_at }),
      });
      await UserFile.create({
        user_id: auth.id,
        name,
        slug,
        mimetype,
        size,
        storage_mode,
        notes: req.body.notes || null,
        folder,
        type: isNote ? 'note' : 'file',
        thumbnail: cleanThumbnail(req.body.thumbnail),
        ...(expiry_at && { expiry_at }),
      });
    } catch (err) {
      console.error('[upload] DB create error:', err);
      fs.unlink(tempPath).catch(() => {});
      return res.status(500).json({ error: 'Failed to save upload metadata.' });
    }

    // 2. Register in bg store (protects temp file from janitor)
    registerBgUpload(slug, tempPath, uploadId);
    initUploadProgress(uploadId, size, 1);

    // 3. Respond immediately — user is done!
    res.status(201).json({
      slug,
      storage_mode,
      bg_upload: true,
      file: { name, size, mimetype, created_at: new Date().toISOString(), download_count: 0, expiry_at: expiry_at ?? null },
    });

    // 4. Fire-and-forget background Telegram upload
    console.log(`[bg-upload] starting secure upload | slug=${slug} | size=${(size/1024/1024).toFixed(1)}MB`);
    setImmediate(async () => {
      try {
        await File.updateOne({ slug }, { tg_upload_status: 'uploading' });
        const stored = await uploadPartsInWorker({
          sessionStr: effectiveSession!,
          channelId: effectiveChannelId!,
          filePath: tempPath,
          filename: uniqueName,
          mimetype,
          fileSize: size,
          uploadId,
          parts: secureParts,
        });
        if (multiPart) {
          await FileChunk.insertMany(stored.map((p, i) => ({
            file_slug: slug, chunk_index: i, telegram_file_id: p.file_id, telegram_message_id: p.message_id, size: p.size,
          })));
        }
        const tgInfo = stored[0];
        await File.updateOne({ slug }, {
          ...(multiPart ? {} : { telegram_file_id: tgInfo.file_id, telegram_message_id: tgInfo.message_id }),
          tg_upload_status: 'done',
          $unset: { temp_file_path: '', bg_upload_id: '' },
        });
        markUploadDone(uploadId);
        completeBgUpload(slug);
        console.log(`[bg-upload] secure upload done | slug=${slug} | msg_id=${tgInfo.message_id}`);
        // Clean up temp file now that it's safely on Telegram
        fs.unlink(tempPath).catch(err => console.error(`[bg-upload] temp cleanup error: ${err?.message}`));
      } catch (err: any) {
        const msg = err?.message || String(err);
        console.error(`[bg-upload] secure upload FAILED | slug=${slug} | error=${msg}`);
        failBgUpload(slug);
        await discardFailedUpload(slug, tempPath, uploadId, msg);
      }
    });

    return;
  }

  // ════════════════════════════════════════════════════════════════════════════
  // STANDARD PATH: background Bot API upload
  // ════════════════════════════════════════════════════════════════════════════

  // For notes, skip background — they're tiny and synchronous is fine
  if (isNote) {
    try {
      let tgInfo;
      if (size > STANDARD_CHUNK_SIZE) {
        const totalChunks = Math.ceil(size / STANDARD_CHUNK_SIZE);
        if (uploadId) initUploadProgress(uploadId, size, totalChunks);
        const fileMeta = await File.create({ access,
          name, size, mimetype, slug, uploader_ip,
          telegram_file_id: '',
          telegram_message_id: '',
          storage_mode,
          is_chunked: true,
          total_chunks: totalChunks,
          download_count: 0,
          ...(expiry_at && { expiry_at }),
        });
        await uploadChunkedViaQueue(uploadSource, uniqueName, size, async (chunkIndex, _total, info) => {
          const chunkBytes = Math.min(STANDARD_CHUNK_SIZE, size - chunkIndex * STANDARD_CHUNK_SIZE);
          if (uploadId) updateUploadProgress(uploadId, chunkBytes);
          await FileChunk.create({
            file_slug: slug,
            chunk_index: chunkIndex,
            telegram_file_id: info.file_id,
            telegram_message_id: info.message_id,
            size: chunkBytes,
          });
        });
        if (uploadId) markUploadDone(uploadId);
        await UserFile.create({
          user_id: auth.id, name, slug, mimetype, size, storage_mode,
          notes: req.body.notes || null, folder, type: 'note',
          thumbnail: cleanThumbnail(req.body.thumbnail),
          ...(expiry_at && { expiry_at }),
        });
        if (tempPath) fs.unlink(tempPath).catch(() => {});
        return res.status(201).json({
          slug, storage_mode,
          file: { name: fileMeta.name, size: fileMeta.size, mimetype: fileMeta.mimetype, created_at: fileMeta.created_at, download_count: 0, expiry_at: fileMeta.expiry_at },
        });
      }
      if (uploadId) initUploadProgress(uploadId, size, 1);
      tgInfo = await uploadViaStandardQueue(uploadSource, uniqueName, mimetype);
      if (!tgInfo?.file_id) return res.status(500).json({ error: 'Upload did not return a file_id.' });
      if (uploadId) { updateUploadProgress(uploadId, size); markUploadDone(uploadId); }
      const fileMeta = await File.create({ access,
        name, size, mimetype, slug, uploader_ip,
        telegram_file_id: tgInfo.file_id,
        telegram_message_id: tgInfo.message_id,
        storage_mode, download_count: 0,
        ...(expiry_at && { expiry_at }),
      });
      await UserFile.create({
        user_id: auth.id, name, slug, mimetype, size, storage_mode,
        notes: req.body.notes || null, folder, type: 'note',
        thumbnail: cleanThumbnail(req.body.thumbnail),
        ...(expiry_at && { expiry_at }),
      });
      if (tempPath) fs.unlink(tempPath).catch(() => {});
      return res.status(201).json({
        slug, storage_mode,
        file: { name: fileMeta.name, size: fileMeta.size, mimetype: fileMeta.mimetype, created_at: fileMeta.created_at, download_count: 0, expiry_at: fileMeta.expiry_at },
      });
    } catch (err: any) {
      if (tempPath) fs.unlink(tempPath).catch(() => {});
      return res.status(500).json({ error: `Note upload failed: ${err?.message || 'Unknown error'}` });
    }
  }

  // Standard file upload — background push
  if (!tempPath) {
    return res.status(400).json({ error: 'Temp file path missing.' });
  }

  // Standard storage: the shared bot over MTProto (≤2000 MiB parts) when configured, else Bot API chunks.
  const viaMtproto = isBotMtprotoConfigured();
  const mtParts = viaMtproto ? splitParts(size, TELEGRAM_FILE_MAX) : [];
  const totalChunks = viaMtproto ? mtParts.length : size > STANDARD_CHUNK_SIZE ? Math.ceil(size / STANDARD_CHUNK_SIZE) : 1;
  const isChunked = viaMtproto || size > STANDARD_CHUNK_SIZE;

  try {
    // Create DB records immediately
    await File.create({ access,
      name, size, mimetype, slug, uploader_ip,
      telegram_file_id: '',
      telegram_message_id: '',
      storage_mode,
      is_chunked: isChunked,
      ...(isChunked && { total_chunks: totalChunks }),
      ...(viaMtproto && { part_transport: 'mtproto' }),
      tg_upload_status: 'pending',
      temp_file_path: tempPath,
      bg_upload_id: uploadId,
      download_count: 0,
      ...(expiry_at && { expiry_at }),
    });
    await UserFile.create({
      user_id: auth.id,
      name,
      slug,
      mimetype,
      size,
      storage_mode,
      notes: req.body.notes || null,
      folder,
      type: 'file',
      thumbnail: cleanThumbnail(req.body.thumbnail),
      ...(expiry_at && { expiry_at }),
    });
  } catch (err) {
    console.error('[upload] DB create error:', err);
    fs.unlink(tempPath).catch(() => {});
    return res.status(500).json({ error: 'Failed to save upload metadata.' });
  }

  registerBgUpload(slug, tempPath, uploadId);
  initUploadProgress(uploadId, size, totalChunks);

  // Respond immediately
  res.status(201).json({
    slug,
    storage_mode,
    bg_upload: true,
    file: { name, size, mimetype, created_at: new Date().toISOString(), download_count: 0, expiry_at: expiry_at ?? null },
  });

  // Fire-and-forget background Bot API upload
  console.log(`[bg-upload] starting standard upload | slug=${slug} | size=${(size/1024/1024).toFixed(1)}MB | chunked=${isChunked}`);
  setImmediate(async () => {
    try {
      await File.updateOne({ slug }, { tg_upload_status: 'uploading' });

      if (viaMtproto) {
        const stored = await uploadPartsInWorker({
          sessionStr: await botSessionString(),
          channelId: botChannelId(),
          filePath: tempPath,
          filename: uniqueName,
          mimetype,
          fileSize: size,
          uploadId,
          parts: mtParts,
        });
        await FileChunk.insertMany(stored.map((p, i) => ({
          file_slug: slug, chunk_index: i, telegram_file_id: p.file_id, telegram_message_id: p.message_id, size: p.size,
        })));
        await File.updateOne({ slug }, { tg_upload_status: 'done', $unset: { temp_file_path: '', bg_upload_id: '' } });
      } else if (isChunked) {
        await uploadChunkedViaQueue(uploadSource, uniqueName, size, async (chunkIndex, _total, tgInfo) => {
          const chunkBytes = Math.min(STANDARD_CHUNK_SIZE, size - chunkIndex * STANDARD_CHUNK_SIZE);
          updateUploadProgress(uploadId, chunkBytes);
          console.log(`[bg-upload] chunk ${chunkIndex + 1}/${totalChunks} | slug=${slug}`);
          await FileChunk.create({
            file_slug: slug,
            chunk_index: chunkIndex,
            telegram_file_id: tgInfo.file_id,
            telegram_message_id: tgInfo.message_id,
            size: chunkBytes,
          });
        });
        await File.updateOne({ slug }, {
          tg_upload_status: 'done',
          $unset: { temp_file_path: '', bg_upload_id: '' },
        });
      } else {
        const tgInfo = await uploadViaStandardQueue(uploadSource, uniqueName, mimetype);
        if (!tgInfo?.file_id) throw new Error('Upload did not return a file_id.');
        updateUploadProgress(uploadId, size);
        await File.updateOne({ slug }, {
          telegram_file_id: tgInfo.file_id,
          telegram_message_id: tgInfo.message_id,
          tg_upload_status: 'done',
          $unset: { temp_file_path: '', bg_upload_id: '' },
        });
      }

      markUploadDone(uploadId);
      completeBgUpload(slug);
      console.log(`[bg-upload] standard upload done | slug=${slug}`);
      fs.unlink(tempPath).catch(err => console.error(`[bg-upload] temp cleanup error: ${err?.message}`));
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.error(`[bg-upload] standard upload FAILED | slug=${slug} | error=${msg}`);
      failBgUpload(slug);
      await discardFailedUpload(slug, tempPath, uploadId, msg);
    }
  });
}
router.post('/upload', handleUpload);

router.get('/file/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const file = await File.findOne({ slug });
    if (!file) {
      return res.status(404).json({ error: 'File not found.' });
    }
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) {
      return res.status(410).json({ error: 'File expired.' });
    }
    const auth = extractAuth(req);
    const role = await roleFor(file, auth);
    if (!role) return denyAccess(res, auth);

    res.json({
      role,
      access: effectiveAccess(file),
      ...(role === 'owner' && { shared_count: file.shared_with?.length ?? 0 }),
      name: file.name,
      size: file.size,
      mimetype: file.mimetype,
      storage_mode: file.storage_mode,
      created_at: file.created_at,
      download_count: file.download_count,
      expiry_at: file.expiry_at,
      download_url: `/api/download/${slug}`,
      tg_upload_status: file.tg_upload_status ?? 'done',
      bg_upload_id: file.bg_upload_id,
      channel_id: file.channel_id,
    });
  } catch (err) {
    console.error('File info error:', err);
    res.status(500).json({ error: 'Failed to fetch file info.' });
  }
});

/**
 * A drop's bytes never change for its slug, so in-app previews may stay in the browser's cache:
 * reopening a video, image or PDF then plays from disk instead of Telegram. Private (per browser),
 * and error answers (always JSON) are never cached.
 */
function cachePreview(req: Request, res: Response) {
  if (req.query.preview !== '1') return;
  res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
  const json = res.json.bind(res);
  res.json = (body: any) => { res.removeHeader('Cache-Control'); return json(body); };
}

const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isDev ? 5_000 : 20,
  // req.ip honours 'trust proxy' (Caddy); the raw X-Forwarded-For header can be set by anyone.
  keyGenerator: (req) => `${req.params.slug}:${ipKeyGenerator(req.ip || 'anon')}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many download requests for this file. Try again in a minute.' },
  // Video players send many Range requests while buffering and seeking; only count real downloads.
  skip: (req) => req.query.preview === '1' || (typeof req.headers.range === 'string' && !/^bytes=0-/.test(req.headers.range)),
});

router.get('/download/:slug', downloadLimiter, async (req: Request, res: Response) => {
  const auth = extractAuth(req);
  const { slug } = req.params;

  try {
    const file = await File.findOne({ slug });
    if (!file) {
      return res.status(404).json({ error: 'File not found.' });
    }
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) {
      return res.status(410).json({ error: 'File expired.' });
    }
    const role = await roleFor(file, auth);
    if (!role) return denyAccess(res, auth);
    cachePreview(req, res);
    // In-app previews (?preview=1) and range requests after the first byte are not downloads.
    const rangeHdr = typeof req.headers.range === 'string' ? req.headers.range : '';
    if (req.query.preview !== '1' && (!rangeHdr || /^bytes=0-/.test(rangeHdr))) {
      await File.updateOne({ _id: file._id }, { $inc: { download_count: 1 } });
    }

    const safeName = safeFilename(file.name);
    // In-app previews are shown inline, so phones that open the URL view it instead of saving it.
    const inline = serveMime(file) === 'application/pdf' || req.query.preview === '1';
    const tgStatus = (file as any).tg_upload_status ?? 'done';

    // ── Temp-file fallback: serve from ephemeral disk while bg upload is in-flight ──
    if (tgStatus !== 'done' || (file as any).temp_file_path) {
      // pending, uploading or failed: the temp file (kept on failure) is the copy to serve
      const tempPath = (file as any).temp_file_path as string | undefined;
      if (tempPath) {
        try {
          const stat = await fs.stat(tempPath);
          const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, stat.size);
          const stream = fsSync.createReadStream(tempPath, range ? { start: range.start, end: range.end } : undefined);
          await new Promise<void>((resolve, reject) => {
            let opened = false;
            stream.once('open', () => {
              opened = true;
              resolve();
            });
            stream.once('error', (err) => {
              if (!opened) {
                reject(err);
              }
            });
          });

          res.setHeader('Content-Type', serveMime(file));
          res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`);
          res.setHeader('Accept-Ranges', 'bytes');
          if (range) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${stat.size}`);
            res.setHeader('Content-Length', String(range.end - range.start + 1));
          } else {
            res.setHeader('Content-Length', String(stat.size));
          }

          stream.on('error', (err) => {
            console.error('[download-tempfile] stream error:', err);
            if (!res.headersSent) res.status(500).json({ error: 'Failed to stream temp file.' });
          });

          stream.pipe(res);
          return;
        } catch (err: any) {
          // temp file not accessible or stream failed to open — fall through to Telegram
          console.warn(`[download-tempfile] temp file not accessible: ${tempPath}`, err?.message || err);
        }
      }
      return res.status(503).json({ error: tgStatus === 'failed' ? 'Upload to Telegram failed. Please re-upload this file.' : 'File is still being processed. Please try again in a moment.' });
    }

    if (file.storage_mode === 'secure') {
      const { session: dlSession, channels: candidateChannels } = await secureSource(file, role, auth);
      if (!dlSession || candidateChannels.length === 0) {
        return res.status(role === 'owner' ? 401 : 503).json({ error: role === 'owner'
          ? 'Telegram session / channel required for this file. Please re-link Telegram.'
          : 'The owner’s Telegram is not linked right now, so this Secure drop can’t be opened.' });
      }

      const range = parseRangeHeader(
        typeof req.headers.range === 'string' ? req.headers.range : undefined,
        file.size
      );

      const client = await acquireClient(dlSession);
      try {
        let streamSuccess = false;
        let lastErr: any = null;
        // Multi-part Secure file: stream its parts in order from the file's channel.
        if (file.is_chunked && (file as any).part_transport === 'mtproto') {
          const parts = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 });
          if (parts.length !== file.total_chunks) return res.status(500).json({ error: 'File parts missing.' });
          await streamPartsToResponse(client, file.channel_id || candidateChannels[0],
            parts.map((p) => ({ messageId: parseInt(p.telegram_message_id, 10), size: p.size })), res,
            { fileSize: file.size, mimetype: serveMime(file), filename: safeName, inline, range });
          return;
        }
        for (const channelId of candidateChannels) {
          try {
            await streamFileToResponse(
              client,
              channelId,
              parseInt(file.telegram_message_id, 10),
              res,
              {
                fileSize: file.size,
                mimetype: serveMime(file),
                filename: safeName,
                inline,
                range,
              }
            );
            streamSuccess = true;
            break;
          } catch (err: any) {
            lastErr = err;
            if (res.headersSent) {
              throw err;
            }
            console.warn(`[download] failed attempting channel ${channelId}:`, err?.message || err);
          }
        }
        if (!streamSuccess) {
          throw lastErr || new Error('All download channel attempts failed');
        }
      } catch (err: any) {
        if (isSessionAuthError(err?.message || '')) {
          await invalidateClient(dlSession);
          if (!res.headersSent) {
            return res.status(401).json({ error: 'Telegram session expired. Please re-link Telegram.' });
          }
        }
        if (!res.headersSent) {
          return res.status(500).json({ error: 'Failed to download file.' });
        }
      } finally {
        releaseClient(dlSession);
      }
      return;
    }

    if (file.is_chunked && (file as any).part_transport === 'mtproto') {
      // Standard file stored by the bot over MTProto (≤2000 MiB parts).
      const parts = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 });
      if (parts.length !== file.total_chunks) return res.status(500).json({ error: 'File parts missing.' });
      const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, file.size);
      await streamPartsToResponse(await getBotClient(), botChannelId(),
        parts.map((p) => ({ messageId: parseInt(p.telegram_message_id, 10), size: p.size })), res,
        { fileSize: file.size, mimetype: serveMime(file), filename: safeName, inline, range });
      return;
    }

    if (file.is_chunked) {
      const chunks = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 });
      if (chunks.length === 0) {
        return res.status(500).json({ error: 'File chunks not found.' });
      }
      const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, file.size);
      await streamChunkedBotFileToResponse(chunks, res, {
        mimetype: serveMime(file), filename: safeName, inline, fileSize: file.size, range, chunkSize: STANDARD_CHUNK_SIZE,
      });
    } else {
      const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, file.size);
      await streamBotFileToResponse(file.telegram_file_id, res, {
        mimetype: serveMime(file), filename: safeName, inline, fileSize: file.size, range,
      });
    }
  } catch (err: any) {
    console.error('Download error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to download file.' });
    } else {
      res.destroy(); // a half-sent file: end it, or the browser waits forever
    }
  }
});

router.post('/flag', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const { file_id, slug, reason } = req.body;
    if (!reason || (!file_id && !slug)) {
      return res.status(400).json({ error: 'Missing file_id/slug or reason.' });
    }
    let fid = file_id;
    if (!fid && slug) {
      const file = await File.findOne({ slug });
      if (!file) return res.status(404).json({ error: 'File not found.' });
      fid = file._id;
    }
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '') as string;
    await AbuseFlag.create({ file_id: fid, reason, ip });
    res.json({ success: true });
  } catch (err) {
    console.error('Flag error:', err);
    res.status(500).json({ error: 'Failed to flag file.' });
  }
});

/** A temp file is kept only while the Telegram copy is pending, uploading or failed: then it is the copy to read. */
/** Where to read a Secure drop: the owner's Telegram session and channel, whoever is opening it. */
async function secureSource(file: any, role: Role, auth: ReturnType<typeof extractAuth>) {
  const owner = role === 'owner' && auth ? await User.findById(auth.id).lean() as any : await ownerUser(file.slug) as any;
  const session: string | undefined = (role === 'owner' && auth?.session) || owner?.telegram_session || undefined;
  const channels = buildCandidateChannels(file.channel_id, role === 'owner' ? auth : null, owner);
  return { session, channels };
}

/** 403 for signed-in people without access, 401 when signing in might help. */
function denyAccess(res: Response, auth: ReturnType<typeof extractAuth>) {
  return res.status(auth ? 403 : 401).json({ error: auth ? 'You need access to open this drop.' : 'Sign in to open this drop.', code: 'no_access', signed_in: !!auth });
}

/** Notes and code previews read the whole file into memory: refuse anything bigger. */
const MAX_TEXT_READ_BYTES = 10 * 1024 * 1024;

async function readTempCopy(file: any): Promise<Buffer | null> {
  if (!file.temp_file_path) return null;
  try { return await fs.readFile(file.temp_file_path); } catch { return null; }
}

// ── Playable copies of videos the browser can't decode (HEVC from phones) ──────────────────
// Same access as the drop itself (see sharing.ts).
async function videoPreviewAccess(req: Request): Promise<{ ok: true; file: any; auth: any } | { ok: false; status: number; error: string }> {
  const file = await File.findOne({ slug: req.params.slug }).lean() as any;
  if (!file) return { ok: false, status: 404, error: 'File not found.' };
  if (file.expiry_at && new Date(file.expiry_at) < new Date()) return { ok: false, status: 410, error: 'File expired.' };
  if (!String(file.mimetype || '').startsWith('video/') && !/\.(mp4|mov|m4v|mkv|webm|3gp|avi|wmv|flv|mpe?g|mts|m2ts|ogv)$/i.test(file.name || '')) {
    return { ok: false, status: 400, error: 'Not a video.' };
  }
  const auth = extractAuth(req);
  if (!await roleFor(file, auth)) return { ok: false, status: auth ? 403 : 401, error: 'You need access to open this drop.' };
  return { ok: true, file, auth };
}

// GET /video-preview/:slug/status — starts the conversion if needed and reports progress.
router.get('/video-preview/:slug/status', async (req, res) => {
  try {
    const access = await videoPreviewAccess(req);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    const current = previewStatus(access.file.slug);
    if (current.status === 'ready' || current.status === 'working') return res.json(current);
    if ((access.file.size || 0) > VIDEO_PREVIEW_MAX_SOURCE) return res.json({ status: 'too-big', progress: 0 });
    const job = startPreview(access.file.slug, access.auth ? signDownloadToken(String(access.auth.id)) : undefined);
    res.json(job);
  } catch (err: any) {
    console.error('[video-preview] status error:', err?.message || err);
    res.status(500).json({ error: 'Could not prepare the video.' });
  }
});

// GET /video-preview/:slug — the converted H.264 copy (Range supported by sendFile).
router.get('/video-preview/:slug', async (req, res) => {
  try {
    const access = await videoPreviewAccess(req);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    const file = previewFile(access.file.slug);
    if (!file) return res.status(404).json({ error: 'Not ready yet.' });
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', access.file.storage_mode === 'secure' ? 'private, max-age=3600' : 'public, max-age=3600');
    res.sendFile(file, { headers: { 'Content-Type': 'video/mp4' } });
  } catch (err: any) {
    console.error('[video-preview] serve error:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not send the video.' });
  }
});

// ── Player: track list, embedded subtitles as WebVTT, converted audio/picture (media.ts) ──
const mediaToken = (auth: any) => (auth ? signDownloadToken(String(auth.id)) : undefined);

router.get('/media/:slug/tracks', async (req, res) => {
  try {
    const access = await videoPreviewAccess(req);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    res.json(await getTracks(access.file.slug, mediaToken(access.auth)));
  } catch (err: any) {
    console.error('[media] tracks error:', err?.message || err);
    res.status(500).json({ error: 'Could not read this video’s tracks.' });
  }
});

router.get('/media/:slug/subtitles/:n', async (req, res) => {
  try {
    const access = await videoPreviewAccess(req);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    const n = parseInt(req.params.n, 10);
    const tracks = await getTracks(access.file.slug, mediaToken(access.auth));
    const track = tracks.subtitles.find((t) => t.n === n);
    if (!track) return res.status(404).json({ error: 'No such subtitle track.' });
    if (!track.text) return res.status(415).json({ error: 'Picture subtitles can’t be shown.' });
    const ready = subtitleFile(access.file.slug, n);
    if (ready) {
      res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
      return res.sendFile(ready, { headers: { 'Content-Type': 'text/vtt; charset=utf-8' } });
    }
    res.status(202).json(subtitleStatus(access.file.slug, n, mediaToken(access.auth), tracks.duration));
  } catch (err: any) {
    console.error('[media] subtitles error:', err?.message || err);
    res.status(500).json({ error: 'Could not prepare subtitles.' });
  }
});

router.get('/media/:slug/stream', async (req, res) => {
  try {
    const access = await videoPreviewAccess(req);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    const audio = req.query.audio === undefined ? null : parseInt(String(req.query.audio), 10);
    const start = Math.max(0, parseFloat(String(req.query.t || '0')) || 0);
    if (audio !== null && (!Number.isInteger(audio) || audio < 0)) return res.status(400).json({ error: 'Bad audio track.' });
    streamConverted(access.file.slug, mediaToken(access.auth), { audio, start, video: req.query.video === 'h264' ? 'h264' : 'copy' }, res);
  } catch (err: any) {
    console.error('[media] stream error:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not start the video.' });
  }
});

router.get('/note-content/:slug', async (req, res) => {
  const auth = extractAuth(req);
  const { slug } = req.params;

  try {
    const file = await File.findOne({ slug });
    if (!file) return res.status(404).json({ error: 'File not found.' });
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) return res.status(410).json({ error: 'File expired.' });
    const role = await roleFor(file, auth);
    if (!role) return denyAccess(res, auth);
    if ((file.size || 0) > MAX_TEXT_READ_BYTES) return res.status(413).json({ error: 'File too large to show as text. Download it instead.' });

    let buffer = Buffer.alloc(0);
    const tempCopy = await readTempCopy(file);

    if (tempCopy) {
      buffer = tempCopy;
    } else if ((file.tg_upload_status ?? 'done') !== 'done') {
      return res.status(503).json({ error: 'File is still being processed. Please try again in a moment.' });
    } else if (file.storage_mode === 'secure') {
      const { session: noteSession, channels: candidateChannels } = await secureSource(file, role, auth);

      if (!noteSession || candidateChannels.length === 0) {
        return res.status(401).json({ error: 'Telegram session / channel required' });
      }

      const client = await acquireClient(noteSession);
      try {
        let bufferSuccess = false;
        let lastErr: any = null;
        for (const channelId of candidateChannels) {
          try {
            buffer = await downloadFile(
              client,
              channelId,
              parseInt(file.telegram_message_id, 10)
            );
            bufferSuccess = true;
            break;
          } catch (err: any) {
            lastErr = err;
            console.warn(`[note-content] failed attempting channel ${channelId}:`, err?.message || err);
          }
        }
        if (!bufferSuccess) {
          throw lastErr || new Error('All download channel attempts failed');
        }
      } finally {
        releaseClient(noteSession);
      }
    } else if (file.is_chunked && (file as any).part_transport === 'mtproto') {
      const parts = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 });
      buffer = await downloadParts(await getBotClient(), botChannelId(),
        parts.map((p) => ({ messageId: parseInt(p.telegram_message_id, 10), size: p.size })));
    } else if (file.is_chunked) {
      const chunks = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 });
      buffer = await downloadChunkedBotFileBuffer(chunks);
    } else {
      buffer = await downloadBotFileBuffer(file.telegram_file_id);
    }

    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Cache-Control', 'private, max-age=604800, immutable'); // a drop's text never changes
    res.send(buffer.toString('utf-8'));
  } catch (err) {
    console.error('Note content error:', err);
    res.status(500).json({ error: 'Failed to fetch note content.' });
  }
});

router.get('/zip-list/:slug', async (req, res) => {
  const auth = extractAuth(req);
  const { slug } = req.params;

  try {
    const file = await File.findOne({ slug });
    if (!file) return res.status(404).json({ error: 'File not found.' });
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) return res.status(410).json({ error: 'File expired.' });
    const role = await roleFor(file, auth);
    if (!role) return denyAccess(res, auth);
    if (file.mimetype !== 'application/zip' && file.mimetype !== 'application/x-zip-compressed') {
      return res.status(400).json({ error: 'Not a ZIP file.' });
    }
    if (file.size > 20 * 1024 * 1024) {
      return res.status(400).json({ error: 'ZIP file too large for preview.' });
    }

    let buffer = Buffer.alloc(0);
    const tempCopy = await readTempCopy(file);

    if (tempCopy) {
      buffer = tempCopy;
    } else if ((file.tg_upload_status ?? 'done') !== 'done') {
      return res.status(503).json({ error: 'File is still being processed. Please try again in a moment.' });
    } else if (file.storage_mode === 'secure') {
      const { session: zipSession, channels: candidateChannels } = await secureSource(file, role, auth);

      if (!zipSession || candidateChannels.length === 0) {
        return res.status(401).json({ error: 'Telegram session / channel required' });
      }

      const client = await acquireClient(zipSession);
      try {
        let bufferSuccess = false;
        let lastErr: any = null;
        for (const channelId of candidateChannels) {
          try {
            buffer = await downloadFile(
              client,
              channelId,
              parseInt(file.telegram_message_id, 10)
            );
            bufferSuccess = true;
            break;
          } catch (err: any) {
            lastErr = err;
            console.warn(`[zip-list] failed attempting channel ${channelId}:`, err?.message || err);
          }
        }
        if (!bufferSuccess) {
          throw lastErr || new Error('All download channel attempts failed');
        }
      } finally {
        releaseClient(zipSession);
      }
    } else if (file.is_chunked && (file as any).part_transport === 'mtproto') {
      const parts = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 });
      buffer = await downloadParts(await getBotClient(), botChannelId(),
        parts.map((p) => ({ messageId: parseInt(p.telegram_message_id, 10), size: p.size })));
    } else if (file.is_chunked) {
      const chunks = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 });
      buffer = await downloadChunkedBotFileBuffer(chunks);
    } else {
      buffer = await downloadBotFileBuffer(file.telegram_file_id);
    }

    const zip = new AdmZip(buffer);
    const files = zip.getEntries().map((e: AdmZip.IZipEntry) => e.entryName);
    res.json({ files });
  } catch (err) {
    console.error('ZIP list error:', err);
    res.status(500).json({ error: 'Failed to extract ZIP file list.' });
  }
});

// GET /thumb/:slug — one drop's thumbnail as an image, cached by the browser.
// Same access rule as the file: Standard drops are public by link, Secure drops need the owner.
router.get('/thumb/:slug', mydropsLimiter, async (req, res) => {
  try {
    const row = await UserFile.findOne({ slug: req.params.slug }, { thumbnail: 1, user_id: 1, storage_mode: 1 }).lean();
    const m = row?.thumbnail && /^data:(image\/(?:jpeg|png|webp));base64,(.*)$/s.exec(row.thumbnail);
    if (!row || !m) return res.status(404).end();
    const file = await File.findOne({ slug: req.params.slug }, { slug: 1, access: 1, storage_mode: 1, shared_with: 1 }).lean();
    const isPublic = !!file && effectiveAccess(file as any) === 'link';
    if (!file || !await roleFor(file as any, extractAuth(req))) return res.status(404).end();
    res.setHeader('Content-Type', m[1]);
    // A slug's thumbnail never changes; who may see it can, so only public drops are cached publicly.
    res.setHeader('Cache-Control', `${isPublic ? 'public' : 'private'}, max-age=${isPublic ? 604800 : 300}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(m[2], 'base64'));
  } catch {
    res.status(500).end();
  }
});

router.get('/mydrops', mydropsLimiter, async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const lite = req.query.lite === '1';
    const files = await UserFile.aggregate([
      { $match: { user_id: auth.id, trashed_at: null } },
      { $lookup: { from: File.collection.name, localField: 'slug', foreignField: 'slug', as: 'fileMeta' } },
      ...(lite ? [
        { $set: { has_thumbnail: { $gt: [{ $strLenBytes: { $ifNull: ['$thumbnail', ''] } }, 0] } } },
        { $unset: 'thumbnail' },
      ] : []),
      { $set: { expiry_at: { $cond: [
        { $gt: [{ $size: '$fileMeta' }, 0] },
        { $ifNull: [{ $arrayElemAt: ['$fileMeta.expiry_at', 0] }, null] },
        '$expiry_at',
      ] } } },
      { $match: { $or: [{ expiry_at: null }, { expiry_at: { $gt: new Date() } }] } },
      { $set: {
        access: { $ifNull: [{ $arrayElemAt: ['$fileMeta.access', 0] }, { $cond: [{ $eq: ['$storage_mode', 'standard'] }, 'link', 'restricted'] }] },
        shared_count: { $size: { $ifNull: [{ $arrayElemAt: ['$fileMeta.shared_with', 0] }, []] } },
      } },
      { $project: { fileMeta: 0 } },
      { $sort: { created_at: -1 } },
    ]);
    res.json({ files });
  } catch (err) {
    console.error('mydrops fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch user files.' });
  }
});

// Trash changes a vault entry only. Existing share links keep their expiry and access rules.
router.get('/mydrops/trash', mydropsLimiter, async (req, res) => {
  const owner = extractAuth(req);
  if (!owner) return res.status(401).json({ error: 'Authentication required' });
  try {
    const files = await UserFile.find({ user_id: owner.id, trashed_at: { $ne: null } }).sort({ trashed_at: -1 }).lean();
    res.json({ files: req.query.lite === '1' ? liteRows(files) : files });
  } catch {
    res.status(500).json({ error: 'Could not load Trash' });
  }
});

router.post('/mydrops/trash', async (req, res) => {
  const owner = extractAuth(req);
  if (!owner) return res.status(401).json({ error: 'Authentication required' });
  const slugs = req.body?.slugs as unknown;
  const operation = req.body?.operation as unknown;
  if (!Array.isArray(slugs) || !slugs.length || slugs.length > 100 ||
    slugs.some(s => typeof s !== 'string' || !s || s.length > 128) ||
    typeof operation !== 'string' || !/^[a-f0-9-]{36}$/i.test(operation)) {
    return res.status(400).json({ error: 'Invalid Trash request' });
  }
  try {
    const scope = { user_id: owner.id, slug: { $in: slugs } };
    await UserFile.updateMany({ ...scope, trashed_at: null },
      { $set: { trashed_at: new Date(), trash_operation: operation } });
    const files = await UserFile.find({ ...scope, trash_operation: operation }).select('slug -_id').lean();
    res.json({ moved: files.map(file => file.slug), operation });
  } catch {
    res.status(500).json({ error: 'Could not move files to Trash' });
  }
});

router.post('/mydrops/trash/restore', async (req, res) => {
  const owner = extractAuth(req);
  if (!owner) return res.status(401).json({ error: 'Authentication required' });
  const { slug, operation } = req.body ?? {};
  const bySlug = typeof slug === 'string' && slug.length > 0 && slug.length <= 128;
  const byOperation = typeof operation === 'string' && /^[a-f0-9-]{36}$/i.test(operation);
  if (bySlug === byOperation) return res.status(400).json({ error: 'Specify one file or move operation' });
  try {
    const result = await UserFile.updateMany(
      { user_id: owner.id, trashed_at: { $ne: null }, trash_purging: { $ne: true }, ...(bySlug ? { slug } : { trash_operation: operation }) },
      { $unset: { trashed_at: 1, trash_operation: 1 } },
    );
    res.json({ restored: result.modifiedCount });
  } catch {
    res.status(500).json({ error: 'Could not restore files' });
  }
});

async function deleteUserDrop(slug: string, auth: any, fromTrash = false): Promise<{ ok: boolean; reason?: string }> {
  dropPreview(slug); void dropMedia(slug);
  const userFile = await UserFile.findOne({ slug, user_id: auth.id, ...(fromTrash ? { trash_purging: true } : { trash_purging: { $ne: true } }) });
  if (!userFile) return { ok: false, reason: 'not_found' };

  const fileMeta = await File.findOne({ slug });
  if (fileMeta) {
    try {
      const dbUser = await User.findById(auth.id);
      const candidateChannels = buildCandidateChannels(fileMeta.channel_id, auth, dbUser);

      const delSession: string | undefined = auth.session || (dbUser as any)?.telegram_session || undefined;
      if (fileMeta.storage_mode === 'secure' && delSession && candidateChannels.length > 0) {
        const client = await acquireClient(delSession);
        try {
          // A multi-part Secure file is several messages; delete every part.
          const ids = fileMeta.is_chunked
            ? (await FileChunk.find({ file_slug: slug })).map((c) => parseInt(c.telegram_message_id, 10))
            : [parseInt(fileMeta.telegram_message_id, 10)];
          for (const channelId of candidateChannels) {
            try {
              for (const id of ids) await deleteMessage(client, channelId, id);
              if (fileMeta.is_chunked) await FileChunk.deleteMany({ file_slug: slug });
              break;
            } catch (err) {
              console.warn(`[delete] failed attempting channel ${channelId}:`, err);
            }
          }
        } finally {
          releaseClient(delSession);
        }
      } else if (fileMeta.storage_mode === 'standard') {
        if (fileMeta.is_chunked) {
          const chunks = await FileChunk.find({ file_slug: slug });
          for (const chunk of chunks) {
            await deleteBotMessage(chunk.telegram_message_id).catch(() => {});
          }
          await FileChunk.deleteMany({ file_slug: slug });
        } else {
          await deleteBotMessage(fileMeta.telegram_message_id).catch(() => {});
        }
      }
    } catch (tgErr: any) {
      console.error('Telegram delete error (non-fatal):', tgErr?.message);
    }
    if (localUploadDir && fileMeta.temp_file_path && path.dirname(path.resolve(fileMeta.temp_file_path)) === localUploadDir) {
      await fs.unlink(fileMeta.temp_file_path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    await File.deleteOne({ slug });
  }
  await UserFile.deleteOne({ slug, user_id: auth.id });
  return { ok: true };
}

router.delete('/mydrops/trash/:slug', async (req, res) => {
  const owner = extractAuth(req);
  if (!owner) return res.status(401).json({ error: 'Authentication required' });
  const scope = { user_id: owner.id, slug: req.params.slug };
  try {
    const claim = await UserFile.findOneAndUpdate(
      { ...scope, trashed_at: { $ne: null }, trash_purging: { $ne: true } },
      { $set: { trash_purging: true } },
    );
    if (!claim) return res.status(404).json({ error: 'File unavailable in Trash' });
    await deleteUserDrop(req.params.slug, owner, true);
    res.json({ success: true });
  } catch (error) {
    await UserFile.updateOne(scope, { $unset: { trash_purging: 1 } }).catch(() => {});
    console.error('[trash] delete failed:', error);
    res.status(500).json({ error: 'Could not permanently delete file' });
  }
});

router.delete('/mydrops/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const result = await deleteUserDrop(slug, auth);
    if (!result.ok) return res.status(404).json({ error: 'File not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('mydrops delete error:', err);
    res.status(500).json({ error: 'Failed to delete user file.' });
  }
});

router.post('/mydrops/bulk-delete', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const slugs: unknown = req.body?.slugs;
    if (!Array.isArray(slugs) || slugs.length === 0) {
      return res.status(400).json({ error: 'slugs must be a non-empty array' });
    }
    if (slugs.length > 100) {
      return res.status(400).json({ error: 'Cannot delete more than 100 files at once' });
    }
    let deleted = 0;
    const failed: string[] = [];
    for (const s of slugs) {
      if (typeof s !== 'string') continue;
      const r = await deleteUserDrop(s, auth);
      if (r.ok) deleted++;
      else failed.push(s);
    }
    res.json({ success: true, deleted, failed });
  } catch (err) {
    console.error('mydrops bulk-delete error:', err);
    res.status(500).json({ error: 'Failed to bulk-delete user files.' });
  }
});

// ── Organisation: folders, stars, tags ────────────────────────────────────────
const MAX_NAME = 60;
const cleanName = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, MAX_NAME) : '');

// Store expiry on File, the record used by downloads and cleanup.
// ── Sharing (Drive-style): owner reads/sets who can open a drop ──────────────────────────────
async function sharePayload(file: any) {
  const emails: string[] = file.shared_with ?? [];
  const users = emails.length ? await User.find({ email: { $in: emails } }, { email: 1, first_name: 1, last_name: 1 }).lean() : [];
  const byEmail = new Map(users.map((u: any) => [u.email, u]));
  return {
    access: effectiveAccess(file),
    people: emails.map((email) => {
      const u: any = byEmail.get(email);
      return { email, name: u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() || null : null, has_account: !!u };
    }),
  };
}

router.get('/mydrops/:slug/share', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try {
    if (!await UserFile.exists({ slug: req.params.slug, user_id: auth.id })) return res.status(404).json({ error: 'Drop not found.' });
    const file = await File.findOne({ slug: req.params.slug }).lean();
    if (!file) return res.status(404).json({ error: 'Drop not found.' });
    res.json(await sharePayload(file));
  } catch (err) {
    console.error('share read error:', err);
    res.status(500).json({ error: 'Could not load sharing.' });
  }
});

/** Invite emails per owner per day: sharing must not become a way to send mail to anyone. */
const INVITES_PER_DAY = 30;
const inviteLog = new Map<string, number[]>();

async function inviteNewPeople(auth: NonNullable<ReturnType<typeof extractAuth>>, file: any, emails: string[]) {
  try {
    const existing = new Set((await User.find({ email: { $in: emails } }, { email: 1 }).lean()).map((u: any) => u.email));
    const strangers = emails.filter((email) => !existing.has(email));
    if (!strangers.length) return;
    const owner = await User.findById(auth.id, { email: 1, first_name: 1, last_name: 1 }).lean() as any;
    if (!owner?.email) return;
    const now = Date.now();
    const sent = (inviteLog.get(String(auth.id)) ?? []).filter((t) => now - t < 86_400_000);
    for (const to of strangers) {
      if (sent.length >= INVITES_PER_DAY) { console.warn(`[share] invite cap reached for ${auth.id}`); break; }
      sent.push(now);
      await sendShareInvite(to, {
        fromName: `${owner.first_name || ''} ${owner.last_name || ''}`.trim(), fromEmail: owner.email,
        fileName: file.name, slug: file.slug,
      }).catch((err) => console.error('[share] invite email failed:', err?.message || err));
    }
    inviteLog.set(String(auth.id), sent);
  } catch (err: any) {
    console.error('[share] invite error:', err?.message || err);
  }
}

router.patch('/mydrops/:slug/share', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try {
    if (!await UserFile.exists({ slug: req.params.slug, user_id: auth.id })) return res.status(404).json({ error: 'Drop not found.' });
    const set: Record<string, unknown> = {};
    if (req.body?.access !== undefined) {
      if (req.body.access !== 'link' && req.body.access !== 'restricted') return res.status(400).json({ error: 'Unknown access setting.' });
      set.access = req.body.access;
    }
    if (req.body?.people !== undefined) {
      const people = cleanEmails(req.body.people);
      if (!people) return res.status(400).json({ error: 'Enter full email addresses (up to 50 people).' });
      const own = auth.email?.toLowerCase();
      set.shared_with = people.filter((email) => email !== own);
    }
    const before = await File.findOneAndUpdate({ slug: req.params.slug }, { $set: set }, { new: false }).lean();
    if (!before) return res.status(404).json({ error: 'Drop not found.' });
    const file = { ...before, ...set } as any;
    res.json(await sharePayload(file));
    // People just added who have no VoidBox account get an invite email (best effort, after replying).
    const added = ((set.shared_with as string[] | undefined) ?? []).filter((email) => !(before.shared_with ?? []).includes(email));
    if (added.length) void inviteNewPeople(auth, file, added);
  } catch (err) {
    console.error('share update error:', err);
    res.status(500).json({ error: 'Could not save sharing.' });
  }
});

// Drops other people shared with this account's email (read-only for the viewer).
router.get('/shared-with-me', mydropsLimiter, async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try {
    const me = await User.findById(auth.id, { email: 1 }).lean();
    if (!me?.email) return res.json({ files: [] });
    const files = await File.find({
      shared_with: me.email.toLowerCase(),
      $or: [{ expiry_at: null }, { expiry_at: { $exists: false } }, { expiry_at: { $gt: new Date() } }],
    }, { slug: 1, name: 1, size: 1, mimetype: 1, storage_mode: 1, created_at: 1, expiry_at: 1, access: 1 }).sort({ created_at: -1 }).limit(500).lean();
    const rows = await UserFile.find({ slug: { $in: files.map((f) => f.slug) } }, { slug: 1, user_id: 1, type: 1, thumbnail: 1 }).lean();
    const rowBySlug = new Map(rows.map((r: any) => [r.slug, r]));
    const owners = await User.find({ _id: { $in: [...new Set(rows.map((r: any) => r.user_id))] } }, { first_name: 1, last_name: 1, email: 1 }).lean();
    const ownerById = new Map(owners.map((u: any) => [String(u._id), u]));
    res.json({ files: files.map((f: any) => {
      const row: any = rowBySlug.get(f.slug);
      const owner: any = row && ownerById.get(String(row.user_id));
      return {
        id: f.slug, slug: f.slug, name: f.name, size: f.size, mimetype: f.mimetype, storage_mode: f.storage_mode,
        created_at: f.created_at, expiry_at: f.expiry_at ?? null, type: row?.type || 'file',
        has_thumbnail: Boolean(row?.thumbnail), access: effectiveAccess(f), shared_with_me: true,
        owner_name: owner ? `${owner.first_name || ''} ${owner.last_name || ''}`.trim() || owner.email : null,
      };
    }) });
  } catch (err) {
    console.error('shared-with-me error:', err);
    res.status(500).json({ error: 'Could not load drops shared with you.' });
  }
});

router.patch('/mydrops/:slug/expiry', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const value: unknown = req.body?.expiry_at;
    const expiry = typeof value === 'string' ? new Date(value) : null;
    const now = new Date();
    if (value !== null && (!expiry || !(expiry > now))) {
      return res.status(400).json({ error: 'Choose a future expiry date or Never.' });
    }
    const slug = req.params.slug;
    if (!await UserFile.exists({ slug, user_id: auth.id })) {
      return res.status(404).json({ error: 'File not found' });
    }
    const file = await File.findOneAndUpdate(
      { slug, $or: [{ expiry_at: null }, { expiry_at: { $gt: now } }] },
      { $set: { expiry_at: expiry } },
      { new: true, projection: { expiry_at: 1 } }
    );
    if (!file) return res.status(404).json({ error: 'The file has expired or no longer exists.' });
    return res.json({ expiry_at: file.expiry_at ?? null });
  } catch (err) {
    console.error('mydrops expiry error:', err);
    return res.status(500).json({ error: 'Could not change expiry.' });
  }
});
// PATCH /mydrops/:slug  { folder?, starred?, tags? }
router.patch('/mydrops/:slug', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const set: Record<string, unknown> = {};
    if ('folder' in req.body) set.folder = cleanName(req.body.folder);
    if ('starred' in req.body) set.starred = req.body.starred === true;
    if ('name' in req.body) {
      // Rename: keep it a plain single-line name; the extension is the user's call.
      const name = String(req.body.name ?? '').replace(/[\u0000-\u001f\u007f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!name) return res.status(400).json({ error: 'Name required' });
      set.name = name;
    }
    if ('tags' in req.body) {
      if (!Array.isArray(req.body.tags)) return res.status(400).json({ error: 'tags must be an array' });
      set.tags = [...new Set(req.body.tags.map(cleanName).filter(Boolean))].slice(0, 12);
    }
    if (Object.keys(set).length === 0) return res.status(400).json({ error: 'Nothing to update' });
    const file = await UserFile.findOneAndUpdate({ slug: req.params.slug, user_id: auth.id }, { $set: set }, { new: true });
    if (!file) return res.status(404).json({ error: 'File not found' });
    // Preview pages and downloads read the name from the File record: keep it in step.
    if (typeof set.name === 'string') await File.updateOne({ slug: req.params.slug }, { $set: { name: set.name } });
    if (typeof set.folder === 'string' && set.folder) {
      await User.updateOne({ _id: auth.id }, { $addToSet: { folders: set.folder } });
    }
    res.json({ file });
  } catch (err) {
    console.error('mydrops patch error:', err);
    res.status(500).json({ error: 'Failed to update file.' });
  }
});

// POST /folders { name }  — create an (empty) folder
router.post('/folders', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Folder name required' });
  const user = await User.findByIdAndUpdate(auth.id, { $addToSet: { folders: name } }, { new: true });
  res.json({ folders: user?.folders || [] });
});

// PATCH /folders/:name { name }  — rename; moves its files too
router.patch('/folders/:name', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  const from = cleanName(req.params.name);
  const to = cleanName(req.body?.name);
  if (!from || !to) return res.status(400).json({ error: 'Folder name required' });
  await UserFile.updateMany({ user_id: auth.id, folder: from }, { $set: { folder: to } });
  const user = await User.findById(auth.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  user.folders = [...new Set((user.folders || []).map((f) => (f === from ? to : f)))];
  await user.save();
  res.json({ folders: user.folders });
});

// DELETE /folders/:name  — removes the folder; its files move to the top level
router.delete('/folders/:name', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  const name = cleanName(req.params.name);
  await UserFile.updateMany({ user_id: auth.id, folder: name }, { $set: { folder: '' } });
  const user = await User.findByIdAndUpdate(auth.id, { $pull: { folders: name } }, { new: true });
  res.json({ folders: user?.folders || [] });
});

// (upload-progress route is registered at the top of this file, before the global limiter)

// GET /api/notifications/active
router.get('/notifications/active', async (_req, res) => {
  try {
    const notifications = await Notification.find({ active: true }).sort({ created_at: -1 }).lean();
    res.json(notifications);
  } catch (err: any) {
    console.error('[API] Error fetching active notifications:', err);
    res.status(500).json({ error: 'Failed to fetch active notifications', details: err?.message });
  }
});

// GET /api/notifications/stream
router.get('/notifications/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  registerSseClient(res);

  // Send an initial comment to establish connection
  res.write(': sse-keep-alive\n\n');

  const interval = setInterval(() => {
    try {
      res.write(': sse-keep-alive\n\n');
    } catch {
      clearInterval(interval);
    }
  }, 30000);

  req.on('close', () => {
    clearInterval(interval);
    unregisterSseClient(res);
  });
});

export default router;
