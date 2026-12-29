import { Router, type NextFunction, type Request, type Response } from 'express';
import fs from 'fs/promises';
import fsSync from 'fs';
import { pipeline } from 'stream';
import {
  sendFileToChannel,
  downloadFile,
  streamFileToResponse,
  parseRangeHeader,
  isSessionAuthError,
  streamPartsToResponse,
  downloadParts,
} from './telegram.js';
import { acquireClient, releaseClient, invalidateClient, TELEGRAM_FILE_MAX } from './telegramPool.js';
import { shownName, shownText } from './shownText.js';
import { deleteStored } from './telegramDelete.js';
import { ShareLink } from './shareLinkModel.js';
import { CACHE, INVITES, MAX_UPLOAD_BYTES, NOTES, STREAMS } from './limits.js';
import { isBotMtprotoConfigured, botChannelId, getBotClient } from './botMtproto.js';
import { splitParts } from './secureUpload.js';
import { forgetParkedPush, hasRoomToPark, resumeSecurePushes, securePushState, startPush } from './telegramPush.js';
import { ENC_MIME, PLAIN_IN_VAULT, cleanEnc, cleanEncThumb } from './vault.js';
import { baseOf } from './noteText.js';
import { NoteText, bytesSharedElsewhere, noteCards, oneSave, queueNoteTexts, removeNoteData, saveNoteText } from './noteStore.js';
import { resolveFolderTarget, Folder, nameKey } from './folders.js';
import { isInternalRead } from './internalRead.js';
import { siteUrl } from './origins.js';
import { recordOpening, isReading } from './openings.js';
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
import { callerKey, extractAuth, usesSecureStorage, sameLogin, signDownloadToken } from './jwtAuth.js';
import { fileHeaders, PREFIX_BYTES, protectBytes, thumbnailBytes } from './safeServe.js';
import { openId } from './sealedIds.js';
import { roleFor, libraryRows, ownerUser, effectiveAccess, cleanEmails, type Access, type Role, inTrash, sharedPeople, accessEnds, MAX_SHARED_PEOPLE, sharedBy } from './sharing.js';
import { previewFile, previewStatus, startPreview, dropPreview, VIDEO_PREVIEW_MAX_SOURCE } from './videoPreview.js';
import { sendShareInvite } from './email.js';
import { queueProbes } from './mediaLibrary.js';
import { getTracks, subtitleFile, subtitleStatus, streamConverted, dropMedia } from './media.js';
import { User, File, AbuseFlag, UserFile, FileChunk, StorageMode, Notification, liveDropStages, type IUser } from './models.js';
import { claimUploadId, initUploadProgress, updateUploadProgress, markUploadDone, getUploadProgress } from './uploadProgressStore.js';
import { registerBgUpload, failBgUpload } from './bgUploadStore.js';
import { WORKER_ID } from './workers.js';
import crypto from 'crypto';
import { registerSseClient, sendSse, unregisterSseClient } from './sse.js';
import path from 'path';
import AdmZip from 'adm-zip';
import { ipKeyGenerator } from 'express-rate-limit';
import rateLimit from './rateStore.js';
import { LOCAL_DEV } from './mode.js';
import { FairQueue, QueueFull } from './fairQueue.js';
import { Budget, takeBudgets } from './budget.js';
import { provenEmail } from './emailProof.js';

const router = Router();

export const localUploadDir = isLocalDevelopmentStorage();
function isLocalDevelopmentStorage() {
  return LOCAL_DEV && process.env.VOIDBOX_LOCAL_UPLOAD_DIR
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

/**
 * Read-only file traffic: previews, thumbnails, video range requests, file info. One library page
 * or one video seek makes dozens of these, so they get their own generous per-IP budget instead of
 * sharing the general one (which used to 429 previews and thumbnails during normal browsing).
 */
const MEDIA_READ = /^\/(download|thumb|file|note-content|zip-list|video-preview)\/|^\/s\/[0-9a-f]{32}\/thumb$/i;
export function isMediaRead(method: string, path: string): boolean {
  return (method === 'GET' || method === 'HEAD') && MEDIA_READ.test(path);
}
const mediaLimiter = rateLimit('routes.mediaLimiter', {
  windowMs: 60 * 1000,
  max: LOCAL_DEV ? 50_000 : 1500,
  keyGenerator: callerKey,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !isMediaRead(req.method, req.path) || isInternalRead(req),
});

// Global: 200 req/min — generous enough for library pages, tight enough to block abuse
const limiter = rateLimit('routes.limiter', { windowMs: 60 * 1000, max: LOCAL_DEV ? 5_000 : 200, keyGenerator: callerKey, skip: (req) => isMediaRead(req.method, req.path) });

// Progress polling: dedicated 500 req/min limiter (registered BEFORE global limiter)
const progressLimiter = rateLimit('routes.progressLimiter', {
  windowMs: 60 * 1000,
  max: LOCAL_DEV ? 50_000 : 500,
  keyGenerator: callerKey,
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
const mydropsLimiter = rateLimit('routes.mydropsLimiter', {
  windowMs: 60 * 1000,
  max: LOCAL_DEV ? 50_000 : 600,
  keyGenerator: callerKey,
  standardHeaders: true,
  legacyHeaders: false,
});

router.use(mediaLimiter);
router.use(limiter);

/** Thumbnails come from the browser as small JPEG data URLs. Anything else, or anything big, is dropped. */
function cleanThumbnail(v: unknown): string | undefined {
  return typeof v === 'string' && thumbnailBytes(v) ? v : undefined;
}

/** In lite mode (?lite=1) lists carry has_thumbnail instead of the image itself; the app loads
 *  each one from /thumb/:slug, so the list stays a few KB instead of tens of KB per drop. */
export function liteRows<T extends { thumbnail?: string | null; enc_thumb?: string; enc_slot?: unknown }>(rows: T[]) {
  return rows.map(({ thumbnail, enc_thumb: _t, enc_slot: _s, ...rest }) => ({ ...rest, has_thumbnail: Boolean(thumbnail) }));
}

function isValidDate(d: any) {
  return !isNaN(new Date(d).getTime());
}

/** Phones often send an empty or generic type. Serve a real one by extension so iOS plays video and shows images. */
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  heic: 'image/heic', heif: 'image/heif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', ogv: 'video/ogg',
  avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg', mts: 'video/mp2t', m2ts: 'video/mp2t',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip',
};
/** Metadata chooses a candidate only. The stream must match it before we allow an inline response. */
function serveType(file: { name?: string; mimetype?: string | null }): string {
  const own = String(file.mimetype ?? '').split(';')[0].trim().toLowerCase();
  if (own && own !== 'application/octet-stream') return own === 'image/jpg' ? 'image/jpeg' : own;
  return MIME_BY_EXT[(file.name || '').split('.').pop()?.toLowerCase() || ''] || 'application/octet-stream';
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
  // The saved link wins: a token keeps the session and channel of the day it was issued (30 days), and
  // the user may have relinked, or had a lost channel replaced (channelRecovery.ts), since.
  const effectiveSession: string | undefined = user.telegram_session || auth.session || undefined;
  const effectiveChannelId: number | undefined = user.channel_id || auth.channel_id || undefined;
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

/** Answer for an upload that can't even wait: Secure pushes are paused and enough bytes are parked already. */
export const TELEGRAM_RECONNECT = {
  error: 'Your Telegram storage needs attention. Reconnect Telegram to keep uploading.', code: 'telegram_reconnect',
};

// Failed pushes: discardFailedUpload lives in telegramPush.ts (it also deletes parts already sent).
export { discardFailedUpload } from './telegramPush.js';

/** Telegram can't hold a file with no bytes: it would wait in storage forever. */
export const EMPTY_FILE = { error: 'File is empty (0 bytes)', code: 'empty_file' };

/** Largest upload this account may send now (also checked when a resumable session starts). */
export function uploadMaxBytes(secure: boolean): number {
  return secure || isBotMtprotoConfigured() ? MAX_UPLOAD_BYTES : STANDARD_MAX_BYTES;
}

/**
 * Everything after the bytes are on disk. POST /upload (one multipart request) and the resumable
 * upload's complete step (resumableUpload.ts, which puts the assembled temp file in req.files) both
 * end here, so storage, progress and failure handling are one code path.
 */
/** Express resolves the caller, and internal uploads set ip directly. */
const callerIp = (req: Request): string => String(req.ip ?? '').slice(0, 64);

/** A new note's title and text for My Drops and its search. Without them the note is saved all the same, and read later (queueNoteTexts). */
async function keepNoteText(slug: string, userId: string, name: string, source: string | Buffer) {
  try {
    await saveNoteText(slug, userId, name, typeof source === 'string' ? await fs.readFile(source) : source, 0);
  } catch (err: any) { console.warn(`[notes] ${slug}: search text:`, err?.message || err); }
}

export async function handleUpload(req: Request, res: Response) {
  const caller = extractAuth(req);
  const [resolved, target] = await Promise.all([resolveSecureMode(req), caller ? resolveFolderTarget(String(caller.id), req.body) : { ok: false as const }]);
  if (!resolved) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const { auth, user, effectiveSession, effectiveChannelId } = resolved;
  const isNote = req.body.is_note === 'true';
  // Who can open it (sharing.ts). New drops are private unless the uploader picks "Anyone with the link".
  if (!target.ok) {
    return res.status(400).json({ error: 'The selected folder no longer exists.', code: 'folder_gone' });
  }
  const folder_id = target.id;
  // Encrypted in the browser (vault.ts): the server sees only a neutral name and sealed details.
  const enc = !isNote && req.body.enc ? cleanEnc(req.body.enc) : null;
  if (req.body.enc && !enc) return res.status(400).json({ error: 'Bad encrypted data.' });
  if (target.encrypted && !enc) return res.status(400).json(PLAIN_IN_VAULT);
  // "links": for a shared folder, whose link opens it (setLinks.ts). Encrypted files are in no such link.
  const access: Access = req.body.access === 'link' ? 'link' : req.body.access === 'links' && !enc ? 'links' : 'restricted';
  const sealed = enc ? { enc, enc_thumb: cleanEncThumb(req.body.enc_thumb) } : {};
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
  const { size, data, tempFilePath } = file;
  const name = shownText(file.name).slice(0, 255) || 'file';
  const mimetype = enc ? ENC_MIME : file.mimetype === ENC_MIME ? 'application/octet-stream' : file.mimetype;
  const tempPath = tempFilePath;

  // Files larger than Telegram's per-file limit are stored as several parts, so the only cap is
  // the server's temp disk (MAX_UPLOAD_BYTES). Standard over the legacy Bot API keeps its 2 GB cap.
  if (size === 0) {
    if (tempPath) fs.unlink(tempPath).catch(() => {});
    return res.status(400).json(EMPTY_FILE);
  }
  const maxSize = uploadMaxBytes(secure);
  if (size > maxSize) {
    if (tempPath) fs.unlink(tempPath).catch(() => {});
    return res.status(413).json({ error: `File too large (max ${Math.round(maxSize / 1024 ** 3)} GB per upload).` });
  }

  if (secure && !(await hasRoomToPark(user, size))) return res.status(409).json(TELEGRAM_RECONNECT);

  const slug = crypto.randomBytes(12).toString('base64url');
  const ext = path.extname(name);
  const uniqueName = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  const storage_mode: StorageMode = secure ? 'secure' : 'standard';

  const uploader_ip = callerIp(req);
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
  const uploadId = claimUploadId(req.body.upload_id, String(auth.id));

  // The isolated localhost launcher provides a dedicated filesystem store for demo uploads.
  if (localUploadDir && !secure) {
    const storedPath = path.join(localUploadDir, slug);
    try {
      await fs.mkdir(localUploadDir, { recursive: true });
      if (isNote) await keepNoteText(slug, auth.id, name, tempPath || data);
      if (tempPath) {
        await fs.copyFile(tempPath, storedPath, fsSync.constants.COPYFILE_EXCL);
        await fs.unlink(tempPath).catch(() => {});
      } else {
        await fs.writeFile(storedPath, data, { flag: 'wx' });
      }
      await File.create({ access, name, size, mimetype, slug, uploader_ip, storage_mode, expiry_at,
        telegram_file_id: '', telegram_message_id: '', tg_upload_status: 'done', temp_file_path: storedPath });
      await UserFile.create({ user_id: auth.id, name, size, mimetype, slug, storage_mode, expiry_at,
        notes: req.body.notes || undefined, folder_id, thumbnail: cleanThumbnail(req.body.thumbnail), type: isNote ? 'note' : 'file', ...sealed });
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
    // Claim the temp file first: if the client disconnects now, the request sweeper must leave it.
    registerBgUpload(slug, tempPath, uploadId);
    try {
      // 1. Create DB records immediately with status='pending'
      const rows = await Promise.allSettled([File.create({ access,
        name, size, mimetype, slug, uploader_ip,
        telegram_file_id: '',
        telegram_message_id: '',
        storage_mode,
        tg_upload_status: 'pending',
        temp_file_path: tempPath,
        bg_upload_id: uploadId, push_worker: WORKER_ID,
        download_count: 0,
        channel_id: effectiveChannelId,
        tg_filename: uniqueName,
        ...(expiry_at && { expiry_at }),
      }), UserFile.create({
        user_id: auth.id,
        name,
        slug,
        mimetype,
        size,
        storage_mode,
        notes: req.body.notes || null,
        folder_id,
        type: isNote ? 'note' : 'file',
        ...sealed,
        thumbnail: cleanThumbnail(req.body.thumbnail),
        ...(expiry_at && { expiry_at }),
      })]);
      const lost = rows.find((r) => r.status === 'rejected');
      if (lost) throw (lost as PromiseRejectedResult).reason;
    } catch (err) {
      console.error('[upload] DB create error:', err);
      failBgUpload(slug);
      await Promise.allSettled([File.deleteOne({ slug }), UserFile.deleteOne({ slug }), fs.unlink(tempPath)]);
      return res.status(500).json({ error: 'Failed to save upload metadata.' });
    }

    initUploadProgress(uploadId, size, 1);

    // 3. Respond immediately — user is done!
    res.status(201).json({
      slug,
      storage_mode,
      bg_upload: true,
      file: { name, size, mimetype, created_at: new Date().toISOString(), download_count: 0, expiry_at: expiry_at ?? null },
    });

    // 4. Background push to Telegram (telegramPush.ts: hashes, resumable parts, retries).
    console.log(`[bg-upload] starting secure upload | slug=${slug} | size=${(size/1024/1024).toFixed(1)}MB`);
    startPush(slug, { session: effectiveSession! });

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
          notes: req.body.notes || null, folder_id, type: 'note',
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
        notes: req.body.notes || null, folder_id, type: 'note',
        thumbnail: cleanThumbnail(req.body.thumbnail),
        ...(expiry_at && { expiry_at }),
      });
      await keepNoteText(slug, auth.id, name, uploadSource);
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
  // telegramPush.ts makes the part plan; the counts here are only for the first progress numbers.
  const viaMtproto = isBotMtprotoConfigured();
  const totalChunks = viaMtproto ? splitParts(size, TELEGRAM_FILE_MAX).length : size > STANDARD_CHUNK_SIZE ? Math.ceil(size / STANDARD_CHUNK_SIZE) : 1;

  registerBgUpload(slug, tempPath, uploadId); // claim before any await (see the Secure path)
  try {
    // Create DB records immediately
    const rows = await Promise.allSettled([File.create({ access,
      name, size, mimetype, slug, uploader_ip,
      telegram_file_id: '',
      telegram_message_id: '',
      storage_mode,
      tg_upload_status: 'pending',
      tg_filename: uniqueName,
      ...(viaMtproto && { part_transport: 'mtproto' }),
      temp_file_path: tempPath,
      bg_upload_id: uploadId, push_worker: WORKER_ID,
      download_count: 0,
      ...(expiry_at && { expiry_at }),
    }), UserFile.create({
      user_id: auth.id,
      name,
      slug,
      mimetype,
      size,
      storage_mode,
      notes: req.body.notes || null,
      folder_id,
      type: 'file',
      ...sealed,
      thumbnail: cleanThumbnail(req.body.thumbnail),
      ...(expiry_at && { expiry_at }),
    })]);
    const lost = rows.find((r) => r.status === 'rejected');
    if (lost) throw (lost as PromiseRejectedResult).reason;
  } catch (err) {
    console.error('[upload] DB create error:', err);
    failBgUpload(slug);
    await Promise.allSettled([File.deleteOne({ slug }), UserFile.deleteOne({ slug }), fs.unlink(tempPath)]);
    return res.status(500).json({ error: 'Failed to save upload metadata.' });
  }

  initUploadProgress(uploadId, size, totalChunks);

  // Respond immediately
  res.status(201).json({
    slug,
    storage_mode,
    bg_upload: true,
    file: { name, size, mimetype, created_at: new Date().toISOString(), download_count: 0, expiry_at: expiry_at ?? null },
  });

  // Background push to Telegram (telegramPush.ts: hashes, resumable parts, retries).
  console.log(`[bg-upload] starting standard upload | slug=${slug} | size=${(size/1024/1024).toFixed(1)}MB`);
  startPush(slug);
}
router.post('/upload', handleUpload);

// Secure uploads waiting for the user's Telegram storage channel (telegramPush.ts).
router.get('/secure-pushes', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try {
    res.json(await securePushState(auth.id));
  } catch {
    res.status(500).json({ error: 'Could not check your waiting uploads.' });
  }
});
router.post('/secure-pushes/resume', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try {
    if ((await securePushState(auth.id)).paused) await resumeSecurePushes(auth.id);
    res.json(await securePushState(auth.id));
  } catch {
    res.status(500).json({ error: 'Could not try again. Try once more in a moment.' });
  }
});

router.get('/file/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const [file, rows] = await Promise.all([File.findOne({ slug }), libraryRows(slug)]);
    if (!file) {
      return res.status(404).json({ error: 'File not found.' });
    }
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) {
      return res.status(410).json({ error: 'File expired.' });
    }
    const auth = extractAuth(req);
    const role = await roleFor(file, auth, rows);
    if (!role) return denyAccess(res, auth, req.params.slug);
    // What the browser needs to decrypt it, once it has the vault or the file's passphrase.
    const sealed = file.mimetype === ENC_MIME ? await UserFile.findOne({ slug }, { enc: 1, enc_slot: 1, enc_thumb: 1 }).lean() : null;
    // A receiver's page shows a note as a note too, not as a text file.
    const isNote = file.mimetype === 'text/plain' && !!await UserFile.exists({ slug, type: 'note' });

    res.json({
      role,
      ...(sealed && { enc: sealed.enc ?? null, enc_slot: sealed.enc_slot ?? null, has_enc_thumb: !!sealed.enc_thumb }),
      access: effectiveAccess(file),
      ...(role === 'owner' ? { shared_count: sharedPeople(file).length } : { shared_by: await sharedBy(slug) }),
      name: shownText(file.name), // also for names from before they were cleaned
      size: file.size,
      mimetype: file.mimetype,
      storage_mode: file.storage_mode,
      created_at: file.created_at,
      ...(isNote && { type: 'note' }),
      ...(file.note_rev && { edited_at: file.edited_at, note_rev: file.note_rev }),
      download_count: file.download_count,
      expiry_at: file.expiry_at,
      download_url: `/api/download/${slug}`,
      tg_upload_status: file.tg_upload_status ?? 'done',
      bg_upload_id: file.bg_upload_id,
      channel_id: file.channel_id,
      sha256: file.sha256 ?? null,
      ...(file.upload_error_kind && { upload_error_kind: file.upload_error_kind }),
    });
  } catch (err) {
    console.error('File info error:', err);
    res.status(500).json({ error: 'Failed to fetch file info.' });
  }
});

/** Notes can be edited, and nobody but the browser knows whether an encrypted file is one. Other bytes never change for their slug. */
const mayChange = (file: { mimetype?: string; size?: number; note_rev?: number }) =>
  !!file.note_rev || file.mimetype === 'text/plain' || (file.mimetype === ENC_MIME && (file.size ?? 0) <= NOTES.bytes);
/**
 * In-app previews may stay in the browser's cache: reopening a video, image or PDF then plays from disk
 * instead of Telegram. A note is kept like that only under the address of its version (`v`), else the
 * browser asks each time whether it changed. True: it didn't, and the answer (304) is out.
 */
function cacheOrAsk(req: Request, res: Response, file: any): boolean {
  if (!mayChange(file) || req.query.v === String(file.note_rev ?? 0)) { res.setHeader('Cache-Control', 'private, max-age=604800, immutable'); return false; }
  const tag = `"${file.slug}-${file.note_rev ?? 0}"`;
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('ETag', tag);
  if (req.headers['if-none-match'] !== tag || req.headers.range) return false;
  res.status(304).end();
  return true;
}
/** Private (per browser), and error answers (always JSON) are never cached. True: already answered. */
function cachePreview(req: Request, res: Response, file: any): boolean {
  if (req.query.preview !== '1') return false;
  if (cacheOrAsk(req, res, file)) return true;
  const json = res.json.bind(res);
  res.json = (body: any) => { res.removeHeader('Cache-Control'); res.removeHeader('ETag'); return json(body); };
  return false;
}

/** The link in the address, and for a link to several files the one asked for (`?file=`; an id it didn't give out is ignored). */
const linkKey = (req: Request) => { const t = req.params.token.toLowerCase(), f = req.query.file && openId(t, req.query.file); return f ? `${t}:${f}` : t; };
/** One file for one reader; a share link is a file of its own. */
export const openingKey = (req: Request) => req.params.token ? `link:${linkKey(req)}` : `drop:${req.params.slug}`;
/** Someone opening a download address in a browser tab: a refusal shows them the website's page, not a page of code.
 *  Apps, the command line and the app's own requests (fetch, hidden frames, players) still get the JSON. */
export const refusedToPage = (page: (req: Request) => string) => (req: Request, res: Response, next: NextFunction) => {
  if (req.headers['sec-fetch-mode'] !== 'navigate' || req.headers['sec-fetch-dest'] !== 'document') return next();
  const json = res.json.bind(res);
  res.json = (body: any) => {
    if (res.statusCode < 400) return json(body);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, siteUrl(page(req)));
    return res;
  };
  next();
};
export const downloadLimiter = rateLimit('routes.downloadLimiter', {
  windowMs: 60 * 1000,
  max: LOCAL_DEV ? 5_000 : 20,
  // req.ip honours 'trust proxy' (Caddy); the raw X-Forwarded-For header can be set by anyone.
  keyGenerator: (req) => `${req.params.slug ?? linkKey(req)}:${callerKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many download requests for this file. Try again in a minute.' },
  // Video players send many Range requests while buffering and seeking: they are one opening (openings.ts).
  skip: async (req) => isInternalRead(req) || (typeof req.headers.range === 'string' && await isReading(req, openingKey(req))),
});

router.get('/download/:slug', refusedToPage((req) => `/file/${encodeURIComponent(req.params.slug)}`), downloadLimiter, async (req: Request, res: Response) => {
  const auth = extractAuth(req);
  const { slug } = req.params;

  try {
    // Asked for together: the database is about 60 ms away, and a player asks again for every seek.
    const [file, rows, parts] = await Promise.all([File.findOne({ slug }), libraryRows(slug), partsOf(slug)]);
    if (!file) {
      return res.status(404).json({ error: 'File not found.' });
    }
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) {
      return res.status(410).json({ error: 'File expired.' });
    }
    const role = await roleFor(file, auth, rows);
    if (!role) return denyAccess(res, auth, req.params.slug);
    if (!isInternalRead(req)) {
      const opening = await recordOpening(req, res, openingKey(req), file.size);
      if (opening?.download) countDownload(slug);
    }
    await streamDrop(req, res, file, role, auth, parts);
  } catch (err: any) {
    console.error('Download error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to download file.' });
    } else {
      res.destroy(); // a half-sent file: end it, or the browser waits forever
    }
  }
});

/** The counter only informs, so the reader doesn't wait for it. */
export const countDownload = (slug: string) => { File.updateOne({ slug }, { $inc: { download_count: 1 } }).catch((err) => console.warn('[download] not counted:', err?.message)); };
/** Where a drop's bytes are when Telegram holds it in several messages. */
export const partsOf = (slug: string): Promise<any[]> => FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 }).lean();

const streams = new FairQueue({ running: STREAMS.running, perUser: STREAMS.perViewer, waiting: STREAMS.waiting });

/**
 * Send a drop's bytes (Range-aware) to someone already allowed to read it. Throws on failure. Each viewer
 * gets a share of the places; a page with more pictures than that waits a moment for the rest.
 */
export async function streamDrop(req: Request, res: Response, file: any, role: Role, auth: ReturnType<typeof extractAuth>, parts?: any[]): Promise<void> {
  const leave = new AbortController();
  const late = setTimeout(() => leave.abort(), STREAMS.waitMs);
  const closed = new Promise<void>((r) => res.once('close', () => { leave.abort(); r(); }));
  try {
    await streams.run(viewer(req, auth), async () => {
      clearTimeout(late);
      if (res.destroyed) return;
      const stopWatching = dropIdle(res);
      try {
        await sendDrop(req, res, file, role, auth, parts);
        if (!res.writableFinished) await closed; // the place is taken until the last byte is out
      } finally { stopWatching(); }
    }, leave.signal);
  } catch (err) {
    if (!(err instanceof QueueFull)) throw err;
    if (res.headersSent || res.destroyed) return;
    res.setHeader('Retry-After', '5');
    res.status(503).json({ error: 'Many files are being opened right now. Try again in a moment.', code: 'busy' });
  } finally { clearTimeout(late); }
}

/** End a stream whose reader took nothing for a long time (a sleeping phone, a paused player: it asks again for the rest). */
function dropIdle(res: Response): () => void {
  let seen = -1, since = Date.now();
  const timer = setInterval(() => {
    const now = res.socket?.bytesWritten ?? 0;
    if (now !== seen) { seen = now; since = Date.now(); } else if (Date.now() - since > STREAMS.idleMs) res.destroy();
  }, 30_000);
  timer.unref();
  return () => clearInterval(timer);
}

async function sendDrop(req: Request, res: Response, file: any, role: Role, auth: ReturnType<typeof extractAuth>, known?: any[]) {
    const slug: string = file.slug;
    if (cachePreview(req, res, file)) return;

    const safeName = safeFilename(file.name);
    const mimetype = serveType(file);
    const inline = req.query.preview === '1';
    const tgStatus = (file as any).tg_upload_status ?? 'done';

    // ── Temp-file fallback: serve from ephemeral disk while bg upload is in-flight ──
    if (tgStatus !== 'done' || (file as any).temp_file_path) {
      // pending, uploading or failed: the temp file (kept on failure) is the copy to serve
      const tempPath = (file as any).temp_file_path as string | undefined;
      if (tempPath) {
        try {
          // Keep one handle open from validation through streaming, even if the worker moves the file.
          const source = await fs.open(tempPath, 'r');
          try {
            const { size } = await source.stat();
            const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, size);
            let prefix: Buffer | undefined;
            if (inline && !range?.start) {
              const buf = Buffer.alloc(PREFIX_BYTES);
              const { bytesRead } = await source.read(buf, 0, buf.length, 0);
              prefix = buf.subarray(0, bytesRead);
            }
            fileHeaders(res, { mimetype, inline, filename: safeName, fileSize: size }, prefix);
            res.setHeader('Accept-Ranges', 'bytes');
            if (range) {
              res.status(206);
              res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
              res.setHeader('Content-Length', String(range.end - range.start + 1));
            } else {
              res.setHeader('Content-Length', String(size));
            }

            // Not stream.pipe(res): that leaves the file open when the viewer leaves early, and a deleted
            // file that is still open keeps its disk space until the process ends.
            const stream = source.createReadStream(range || { start: 0 }); // auto-closes source
            pipeline(stream, res, (err) => {
              if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('[download-tempfile] stream error:', err);
            });
          } catch (err) {
            await source.close();
            throw err;
          }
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
          const parts = known ?? await partsOf(slug);
          if (parts.length !== file.total_chunks) return res.status(500).json({ error: 'File parts missing.' });
          await streamPartsToResponse(client, file.channel_id || candidateChannels[0],
            parts.map((p) => ({ messageId: parseInt(p.telegram_message_id, 10), size: p.size })), res,
            { fileSize: file.size, mimetype, filename: safeName, inline, range, cache: CACHE.secure });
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
                mimetype,
                filename: safeName,
                inline,
                range,
                cache: CACHE.secure,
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
      const parts = known ?? await partsOf(slug);
      if (parts.length !== file.total_chunks) return res.status(500).json({ error: 'File parts missing.' });
      const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, file.size);
      await streamPartsToResponse(await getBotClient(), botChannelId(),
        parts.map((p) => ({ messageId: parseInt(p.telegram_message_id, 10), size: p.size })), res,
        { fileSize: file.size, mimetype, filename: safeName, inline, range, cache: true });
      return;
    }

    if (file.is_chunked) {
      const chunks = known ?? await partsOf(slug);
      if (chunks.length === 0) {
        return res.status(500).json({ error: 'File chunks not found.' });
      }
      const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, file.size);
      await streamChunkedBotFileToResponse(chunks, res, {
        mimetype, filename: safeName, inline, fileSize: file.size, range, chunkSize: STANDARD_CHUNK_SIZE,
      });
    } else {
      const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, file.size);
      await streamBotFileToResponse(file.telegram_file_id, res, {
        mimetype, filename: safeName, inline, fileSize: file.size, range,
      });
    }
}

router.post('/flag', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const { file_id, slug, reason } = req.body;
    if (typeof reason !== 'string' || !reason || [file_id, slug].some((v) => v != null && typeof v !== 'string') || (!file_id && !slug)) {
      return res.status(400).json({ error: 'Missing file_id/slug or reason.' });
    }
    let fid = file_id;
    if (!fid && slug) {
      const file = await File.findOne({ slug });
      if (!file) return res.status(404).json({ error: 'File not found.' });
      fid = file._id;
    }
    const ip = callerIp(req);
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
async function denyAccess(res: Response, auth: ReturnType<typeof extractAuth>, slug: string) {
  if (await inTrash(slug)) return res.status(410).json({ error: 'The owner removed this drop.', code: 'removed' });
  return res.status(auth ? 403 : 401).json({ error: auth ? 'You need access to open this drop.' : 'Sign in to open this drop.', code: 'no_access', signed_in: !!auth });
}

/** These routes hold a whole file in memory, so only a few run at a time and each reader gets some of the places. */
const wholeReads = new FairQueue(STREAMS.whole);
export function readWhole(req: Request, res: Response, next: NextFunction) {
  const leave = new AbortController();
  const over = new Promise<void>((done) => res.once('close', () => { leave.abort(); done(); }));
  wholeReads.run(viewer(req, extractAuth(req)), async () => { if (!res.destroyed) { next(); await over; } }, leave.signal).catch((err) => {
    if (res.headersSent || res.destroyed) return;
    if (!(err instanceof QueueFull)) return next(err);
    res.setHeader('Retry-After', '5');
    res.status(503).json({ error: 'Many files are being opened right now. Try again in a moment.', code: 'busy' });
  });
}

/** Notes and code previews read the whole file into memory: refuse anything bigger. */
const MAX_TEXT_READ_BYTES = 10 * 1024 * 1024;

async function readTempCopy(file: any): Promise<Buffer | null> {
  if (!file.temp_file_path) return null;
  try { return await fs.readFile(file.temp_file_path); } catch { return null; }
}

/** Why a drop's bytes can't be read now, as the answer to send. */
export class Unreadable extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** A whole drop in memory, wherever it is stored. The caller has checked its size and who asks. */
export async function readDrop(file: any, role: Role, auth: ReturnType<typeof extractAuth>): Promise<Buffer> {
  const tempCopy = await readTempCopy(file);
  if (tempCopy) return tempCopy;
  if ((file.tg_upload_status ?? 'done') !== 'done') throw new Unreadable(503, 'File is still being processed. Please try again in a moment.');
  if (file.storage_mode === 'secure') {
    const { session, channels } = await secureSource(file, role, auth);
    if (!session || channels.length === 0) throw new Unreadable(401, 'Telegram session / channel required');
    const client = await acquireClient(session);
    try {
      let lastErr: any = null;
      for (const channelId of channels) {
        try {
          return await downloadFile(client, channelId, parseInt(file.telegram_message_id, 10));
        } catch (err: any) {
          lastErr = err;
          console.warn(`[read] ${file.slug} failed attempting channel ${channelId}:`, err?.message || err);
        }
      }
      throw lastErr || new Error('All download channel attempts failed');
    } finally {
      releaseClient(session);
    }
  }
  if (!file.is_chunked) return downloadBotFileBuffer(file.telegram_file_id);
  const chunks = await FileChunk.find({ file_slug: file.slug }).sort({ chunk_index: 1 });
  if (file.part_transport !== 'mtproto') return downloadChunkedBotFileBuffer(chunks);
  return downloadParts(await getBotClient(), botChannelId(), chunks.map((p) => ({ messageId: parseInt(p.telegram_message_id, 10), size: p.size })));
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
    if (current.status !== 'none') return res.json({ status: current.status, progress: current.progress });
    if ((access.file.size || 0) > VIDEO_PREVIEW_MAX_SOURCE) return res.json({ status: 'too-big', progress: 0 });
    const { status, progress } = await startPreview(access.file.slug, mediaToken(access.auth), viewer(req, access.auth));
    res.json({ status, progress });
  } catch (err: any) {
    if (err instanceof QueueFull) return res.status(err.status).json({ error: err.message, code: err.code });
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
    res.setHeader('Cache-Control', 'private, max-age=3600'); // who may open it can change
    res.sendFile(file, { headers: { 'Content-Type': 'video/mp4' } });
  } catch (err: any) {
    console.error('[video-preview] serve error:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not send the video.' });
  }
});

// ── Player: track list, embedded subtitles as WebVTT, converted audio/picture (media.ts) ──
/** Who takes turns: the account, or the address of somebody without one. */
const viewer = (req: Request, auth: { id?: string } | null) => auth?.id ?? `ip:${ipKeyGenerator(req.ip || 'anon')}`;
const mediaToken = (auth: any) => (auth ? signDownloadToken(String(auth.id), sameLogin(auth)) : undefined);

router.get('/media/:slug/tracks', async (req, res) => {
  try {
    const access = await videoPreviewAccess(req);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    res.json(await getTracks(access.file.slug, mediaToken(access.auth), viewer(req, access.auth)));
  } catch (err: any) {
    if (err instanceof QueueFull) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error('[media] tracks error:', err?.message || err);
    res.status(500).json({ error: 'Could not read this video’s tracks.' });
  }
});

router.get('/media/:slug/subtitles/:n', async (req, res) => {
  try {
    const access = await videoPreviewAccess(req);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    const n = parseInt(req.params.n, 10);
    const tracks = await getTracks(access.file.slug, mediaToken(access.auth), viewer(req, access.auth));
    const track = tracks.subtitles.find((t) => t.n === n);
    if (!track) return res.status(404).json({ error: 'No such subtitle track.' });
    if (!track.text) return res.status(415).json({ error: 'Picture subtitles can’t be shown.' });
    const ready = subtitleFile(access.file.slug, n);
    if (ready) {
      res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
      return res.sendFile(ready, { headers: { 'Content-Type': 'text/vtt; charset=utf-8' } });
    }
    const { status, progress } = await subtitleStatus(access.file.slug, n, mediaToken(access.auth), tracks.duration, viewer(req, access.auth));
    res.status(202).json({ status, progress });
  } catch (err: any) {
    if (err instanceof QueueFull) return res.status(err.status).json({ error: err.message, code: err.code });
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
    streamConverted(access.file.slug, mediaToken(access.auth), { audio, start, video: req.query.video === 'h264' ? 'h264' : 'copy' }, viewer(req, access.auth), res);
  } catch (err: any) {
    console.error('[media] stream error:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not start the video.' });
  }
});

router.get('/note-content/:slug', readWhole, async (req, res) => {
  const auth = extractAuth(req);
  const { slug } = req.params;

  try {
    const file = await File.findOne({ slug });
    if (!file) return res.status(404).json({ error: 'File not found.' });
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) return res.status(410).json({ error: 'File expired.' });
    const role = await roleFor(file, auth);
    if (!role) return denyAccess(res, auth, req.params.slug);
    // Sealed bytes are no text: only the app can open them, from /download.
    if (file.mimetype === ENC_MIME) return res.status(409).json({ error: 'This file is encrypted. Open it in the VoidBox app.', code: 'encrypted' });
    if ((file.size || 0) > MAX_TEXT_READ_BYTES) return res.status(413).json({ error: 'File too large to show as text. Download it instead.' });

    if (req.headers['if-none-match'] === `"${slug}-${file.note_rev ?? 0}"` && cacheOrAsk(req, res, file)) return;
    const buffer = await readDrop(file, role, auth);
    res.set('Content-Type', 'text/plain; charset=utf-8');
    protectBytes(res);
    cacheOrAsk(req, res, file);
    res.send(buffer.toString('utf-8'));
  } catch (err) {
    if (err instanceof Unreadable) return res.status(err.status).json({ error: err.message });
    console.error('Note content error:', err);
    res.status(500).json({ error: 'Failed to fetch note content.' });
  }
});

router.get('/zip-list/:slug', readWhole, async (req, res) => {
  const auth = extractAuth(req);
  const { slug } = req.params;

  try {
    const file = await File.findOne({ slug });
    if (!file) return res.status(404).json({ error: 'File not found.' });
    if (file.expiry_at && new Date(file.expiry_at) < new Date()) return res.status(410).json({ error: 'File expired.' });
    const role = await roleFor(file, auth);
    if (!role) return denyAccess(res, auth, req.params.slug);
    if (file.mimetype !== 'application/zip' && file.mimetype !== 'application/x-zip-compressed') {
      return res.status(400).json({ error: 'Not a ZIP file.' });
    }
    if (file.size > 20 * 1024 * 1024) {
      return res.status(400).json({ error: 'ZIP file too large for preview.' });
    }

    const buffer = await readDrop(file, role, auth);
    const zip = new AdmZip(buffer);
    const files = zip.getEntries().map((e: AdmZip.IZipEntry) => e.entryName);
    res.json({ files });
  } catch (err) {
    if (err instanceof Unreadable) return res.status(err.status).json({ error: err.message });
    console.error('ZIP list error:', err);
    res.status(500).json({ error: 'Failed to extract ZIP file list.' });
  }
});

// GET /thumb/:slug — one drop's thumbnail as an image, cached by the browser.
// Same access rule as the file: Standard drops are public by link, Secure drops need the owner.
router.get('/thumb/:slug', mydropsLimiter, async (req, res) => {
  try {
    const row = await UserFile.findOne({ slug: req.params.slug }, { thumbnail: 1, user_id: 1, storage_mode: 1 }).lean();
    if (!row?.thumbnail) return res.status(404).end();
    const file = await File.findOne({ slug: req.params.slug }, { slug: 1, access: 1, storage_mode: 1, shared_with: 1, shared_until: 1 }).lean();
    const isPublic = !!file && effectiveAccess(file as any) === 'link';
    if (!file || !await roleFor(file as any, extractAuth(req))) return res.status(404).end();
    const image = thumbnailBytes(row.thumbnail);
    if (!image) return res.status(404).end();
    res.setHeader('Content-Type', image.type);
    // A slug's thumbnail never changes; who may see it can, so only public drops are cached publicly.
    res.setHeader('Cache-Control', `${isPublic ? 'public' : 'private'}, max-age=${isPublic ? 604800 : 300}`);
    protectBytes(res);
    res.end(image.bytes);
  } catch {
    res.status(500).end();
  }
});

/** Notes show their title and first lines in My Drops. Encrypted ones have nothing readable here, so nothing is added to them. */
async function addNoteCards(userId: string, files: any[]) {
  const cards = await noteCards(userId);
  const have = new Set<string>();
  for (const f of files) {
    const c = f.type === 'note' && f.mimetype !== ENC_MIME && cards.get(f.slug);
    if (!c) continue;
    f.note = { title: c.title, snippet: c.snippet, words: c.words };
    if (c.rev === (f.note_rev ?? 0)) have.add(f.slug);
  }
  queueNoteTexts(files, have, async (slug) => {
    const file = await File.findOne({ slug }).lean();
    if (!file || (file.expiry_at && new Date(file.expiry_at) < new Date())) return null;
    const bytes = file.size > MAX_TEXT_READ_BYTES ? null : await readDrop(file, 'owner', { id: userId } as any);
    return { bytes, rev: file.note_rev ?? 0 };
  });
}

router.get('/mydrops', mydropsLimiter, async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const lite = req.query.lite === '1';
    const files = await UserFile.aggregate([
      { $match: { user_id: auth.id, trashed_at: null } },
      ...(lite ? [
        { $set: { has_thumbnail: { $gt: [{ $strLenBytes: { $ifNull: ['$thumbnail', ''] } }, 0] }, has_enc_thumb: { $gt: ['$enc_thumb', null] }, has_passphrase: { $gt: ['$enc_slot', null] } } },
        { $unset: ['thumbnail', 'enc_thumb', 'enc_slot'] },
      ] : []),
      ...liveDropStages(),
      { $set: {
        access: { $ifNull: [{ $arrayElemAt: ['$fileMeta.access', 0] }, { $cond: [{ $eq: ['$storage_mode', 'standard'] }, 'link', 'restricted'] }] },
        shared_count: { $size: { $ifNull: [{ $arrayElemAt: ['$fileMeta.shared_with', 0] }, []] } },
      } },
      { $project: { fileMeta: 0 } },
      { $sort: { created_at: -1 } },
    ]);
    queueProbes(files);
    if (files.some((f) => f.type === 'note')) await addNoteCards(auth.id, files);
    res.json({ files });
  } catch (err) {
    console.error('mydrops fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch user files.' });
  }
});

// Trash itself (list, restore, delete forever, the 30-day clean-up) is in trash.ts.
/** After this long, rows go even if Telegram still refuses to delete the message (channel gone, no rights). */
const PURGE_GIVE_UP_MS = 24 * 60 * 60 * 1000;

export async function deleteUserDrop(slug: string, auth: any, fromTrash = false): Promise<{ ok: boolean; reason?: string }> {
  // A note being saved right now finishes first, or its new bytes would stay behind.
  return oneSave(slug, () => removeDropNow(slug, auth, fromTrash));
}
async function removeDropNow(slug: string, auth: any, fromTrash: boolean): Promise<{ ok: boolean; reason?: string }> {
  dropPreview(slug); void dropMedia(slug);
  const userFile = await UserFile.findOne({ slug, user_id: auth.id, ...(fromTrash ? { trash_purging: true } : { trash_purging: { $ne: true } }) });
  if (!userFile) return { ok: false, reason: 'not_found' };

  const fileMeta = await File.findOne({ slug });
  // An instant copy shares its bytes: only the rows go while another drop still uses them.
  const shared = fileMeta ? await bytesSharedElsewhere(fileMeta) : false;
  if (fileMeta?.push_paused_at) await forgetParkedPush(fileMeta);
  if (fileMeta && shared) await FileChunk.deleteMany({ file_slug: slug });
  if (!fileMeta) await removeNoteData(slug, true);
  let telegramLeft = false; // Telegram still holds the bytes
  if (fileMeta && !shared) {
    try {
      const dbUser = await User.findById(auth.id);
      const candidateChannels = buildCandidateChannels(fileMeta.channel_id, auth, dbUser);

      const delSession: string | undefined = auth.session || (dbUser as any)?.telegram_session || undefined;
      if (fileMeta.storage_mode === 'secure' && delSession && candidateChannels.length > 0) {
        telegramLeft = true;
        const client = await acquireClient(delSession);
        try {
          await deleteStored(client, candidateChannels, fileMeta);
          await FileChunk.deleteMany({ file_slug: slug });
          telegramLeft = false;
        } finally {
          releaseClient(delSession);
        }
      } else if (fileMeta.storage_mode === 'standard') {
        if (fileMeta.is_chunked) {
          const chunks = await FileChunk.find({ file_slug: slug });
          for (const chunk of chunks) {
            await deleteBotMessage(chunk.telegram_message_id).catch(() => { telegramLeft = true; });
          }
          if (!telegramLeft || !fromTrash) await FileChunk.deleteMany({ file_slug: slug });
        } else if (fileMeta.telegram_message_id) {
          await deleteBotMessage(fileMeta.telegram_message_id).catch(() => { telegramLeft = true; });
        }
      }
    } catch (tgErr: any) {
      telegramLeft = true;
      console.error('Telegram delete error (non-fatal):', tgErr?.message);
    }
  }
  if (fileMeta) {
    // From Trash the rows stay until Telegram is clean too; trash.ts tries again.
    const again = fromTrash && Date.now() - new Date(userFile.trash_purge_at ?? Date.now()).getTime() < PURGE_GIVE_UP_MS;
    if (!await removeNoteData(slug, !again)) telegramLeft = true;
    if (again && telegramLeft) return { ok: false, reason: 'telegram' };
    if (!shared && localUploadDir && fileMeta.temp_file_path && path.dirname(path.resolve(fileMeta.temp_file_path)) === localUploadDir) {
      await fs.unlink(fileMeta.temp_file_path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  if (fileMeta) await File.deleteOne({ slug });
  await ShareLink.deleteMany({ slug });
  await UserFile.deleteOne({ slug, user_id: auth.id });
  return { ok: true };
}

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
  const emails = sharedPeople(file);
  const users = emails.length ? await User.find({ email: { $in: emails } }, { email: 1, first_name: 1, last_name: 1 }).lean() : [];
  const byEmail = new Map(users.map((u: any) => [u.email, u]));
  return {
    access: effectiveAccess(file),
    people: emails.map((email) => {
      const u: any = byEmail.get(email);
      return { email, name: u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() || null : null, has_account: !!u, until: accessEnds(file, email) };
    }),
    ...(file.mimetype === ENC_MIME && { encrypted: true, has_passphrase: !!await UserFile.exists({ slug: file.slug, enc_slot: { $ne: null } }) }),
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

/** Invite emails: a few per owner and per address each day. Sharing must not become a way to send mail to anyone. */
const invitesFrom = new Budget('invite-owner', INVITES.perOwner, 86_400_000), invitesTo = new Budget('invite-recipient', INVITES.perRecipient, 86_400_000);
/** The addresses this owner may still mail now (and counts them). */
async function takeInvites(owner: string, emails: string[]) {
  const allowed: string[] = [];
  for (const to of emails) {
    if (!await takeBudgets([[invitesFrom, owner], [invitesTo, to]])) allowed.push(to);
  }
  return allowed;
}
async function mailInvites(userId: string, file: any, emails: string[], message: string, until: Date | null) {
  try {
    const [members, owner] = await Promise.all([
      User.find({ email: { $in: emails } }, { email: 1 }).lean(),
      User.findById(userId, { email: 1, first_name: 1, last_name: 1 }).lean() as any,
    ]);
    if (!owner?.email) return;
    const existing = new Set(members.map((u: any) => u.email));
    for (const to of emails) {
      await sendShareInvite(to, {
        fromName: `${owner.first_name || ''} ${owner.last_name || ''}`.trim(), fromEmail: owner.email,
        fileName: file.mimetype === ENC_MIME ? 'an encrypted file' : file.name, slug: file.slug, hasAccount: existing.has(to), message, until,
      }).catch((err) => console.error('[share] invite email failed:', err?.message || err));
    }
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
      if (!['restricted', 'links', 'link'].includes(req.body.access)) return res.status(400).json({ error: 'Unknown access setting.' });
      if (req.body.access === 'links' && await UserFile.exists({ slug: req.params.slug, user_id: auth.id, mimetype: ENC_MIME })) {
        return res.status(400).json({ error: 'Encrypted files are shared with their own link and a passphrase.', code: 'encrypted' });
      }
      set.access = req.body.access;
    }
    if (req.body?.people !== undefined) {
      const people = cleanEmails(req.body.people);
      if (!people) return res.status(400).json({ error: 'Enter full email addresses (up to 50 people).' });
      const own = auth.email?.toLowerCase();
      set.shared_with = people.filter((email) => email !== own);
    }
    // invite {emails, message, days}: adds people to those already there, and emails them.
    let invited: string[] = [], until: Date | null = null, message = '';
    const inv = req.body?.invite;
    if (inv !== undefined) {
      const emails = cleanEmails(inv?.emails), days = inv?.days ?? 0;
      if (!emails?.length) return res.status(400).json({ error: 'Enter full email addresses (up to 50 people).' });
      if (days !== 0 && days !== 7 && days !== 30) return res.status(400).json({ error: 'Access can end after 7 or 30 days, or never.' });
      if (set.shared_with) return res.status(400).json({ error: 'Send people or invite, not both.' });
      invited = emails.filter((email) => email !== auth.email?.toLowerCase());
      message = typeof inv.message === 'string' ? inv.message.trim().slice(0, 500) : '';
      until = days ? new Date(Date.now() + days * 86_400_000) : null;
    }
    const before = await File.findOne({ slug: req.params.slug }).lean() as any;
    if (!before) return res.status(404).json({ error: 'Drop not found.' });
    const now = sharedPeople(before);
    const people = invited.length ? [...new Set([...now, ...invited])] : (set.shared_with as string[] | undefined) ?? now;
    if (people.length > MAX_SHARED_PEOPLE) return res.status(400).json({ error: `Up to ${MAX_SHARED_PEOPLE} people can have access.` });
    if (invited.length || set.shared_with) {
      set.shared_with = people;
      set.shared_until = [
        ...(before.shared_until ?? []).filter((x: any) => people.includes(x.email) && !invited.includes(x.email)),
        ...(until ? invited.map((email) => ({ email, until })) : []),
      ];
    }
    await File.updateOne({ slug: req.params.slug }, { $set: set });
    const file = { ...before, ...set } as any;
    // Older app versions add people without `invite`: those without an account still get the email.
    const added = invited.length ? invited : people.filter((email) => !now.includes(email));
    const allowed = await takeInvites(String(auth.id), added);
    res.json({ ...await sharePayload(file), ...(invited.length && { emailed: allowed.length }) });
    if (allowed.length) void mailInvites(auth.id, file, allowed, message, until);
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
    const email = await provenEmail(auth.id);
    // Unproven: say so, but not whether anything waits for that address.
    if (!email) return res.json({ files: [], confirm_email: true });
    const files = await File.find({
      shared_with: email,
      $or: [{ expiry_at: null }, { expiry_at: { $exists: false } }, { expiry_at: { $gt: new Date() } }],
    }, { slug: 1, name: 1, size: 1, mimetype: 1, storage_mode: 1, created_at: 1, expiry_at: 1, access: 1, shared_with: 1, shared_until: 1, edited_at: 1, note_rev: 1 }).sort({ created_at: -1 }).limit(500).lean();
    const rows = await UserFile.find({ slug: { $in: files.map((f) => f.slug) } }, { slug: 1, user_id: 1, type: 1, thumbnail: 1, trashed_at: 1 }).lean();
    const rowBySlug = new Map(rows.map((r: any) => [r.slug, r]));
    const owners = await User.find({ _id: { $in: [...new Set(rows.map((r: any) => r.user_id))] } }, { first_name: 1, last_name: 1, email: 1 }).lean();
    const ownerById = new Map(owners.map((u: any) => [String(u._id), u]));
    // What the owner put in Trash waits there: nobody else can open it meanwhile.
    res.json({ files: files.filter((f: any) => !(rowBySlug.get(f.slug) as any)?.trashed_at && sharedPeople(f).includes(email)).map((f: any) => {
      const row: any = rowBySlug.get(f.slug);
      const owner: any = row && ownerById.get(String(row.user_id));
      return {
        id: f.slug, slug: f.slug, name: shownText(f.name), size: f.size, mimetype: f.mimetype, storage_mode: f.storage_mode,
        created_at: f.created_at, expiry_at: f.expiry_at ?? null, type: row?.type || 'file', ...(f.note_rev && { edited_at: f.edited_at, note_rev: f.note_rev }),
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
// PUT /mydrops/:slug/thumb { thumbnail }: a picture the owner's browser drew for a file that has none, from before pictures
// were made at upload or from Telegram. Set once, never replaced, and never for an encrypted file.
router.put('/mydrops/:slug/thumb', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const thumbnail = cleanThumbnail(req.body?.thumbnail);
    if (!thumbnail) return res.status(400).json({ error: 'Not a picture this can store.' });
    const r = await UserFile.updateOne({ slug: req.params.slug, user_id: auth.id, trashed_at: null, mimetype: { $ne: ENC_MIME }, thumbnail: { $in: [null, ''] } }, { $set: { thumbnail } });
    res.json({ stored: r.modifiedCount > 0 });
  } catch (err) {
    console.error('mydrops thumb error:', err);
    res.status(500).json({ error: 'Could not store the picture.' });
  }
});

// PATCH /mydrops/:slug  { folder_id?, name?, starred?, tags? }  (folder_id null = top level)
router.patch('/mydrops/:slug', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const set: Record<string, unknown> = {};
    if ('folder_id' in req.body || 'folder' in req.body) {
      const t = await resolveFolderTarget(auth.id, req.body);
      if (!t.ok) return res.status(400).json({ error: 'The selected folder no longer exists.', code: 'folder_gone' });
      if (t.encrypted && !await UserFile.exists({ slug: req.params.slug, user_id: auth.id, mimetype: ENC_MIME })) {
        return res.status(400).json({ error: "This file isn't encrypted, so it can't move into an encrypted folder. Upload it there instead.", code: 'vault_folder' });
      }
      set.folder_id = t.id;
    }
    if ('starred' in req.body) set.starred = req.body.starred === true;
    if ('name' in req.body) {
      // Rename: keep it a plain single-line name; the extension is the user's call.
      const name = shownName(req.body.name);
      if (!name) return res.status(400).json({ error: 'Name required' });
      // The app seals an encrypted drop's new name itself (PUT …/enc): never store it in clear here.
      if (await UserFile.exists({ slug: req.params.slug, user_id: auth.id, mimetype: ENC_MIME })) return res.status(400).json({ error: 'Rename encrypted files in the VoidBox app.', code: 'encrypted' });
      // Two files with one name in one folder can't be told apart. Files that already share a name keep it.
      const now = await UserFile.findOne({ slug: req.params.slug, user_id: auth.id }).select('name folder_id').lean();
      if (now && nameKey(now.name) !== nameKey(name)) {
        const folder_id = 'folder_id' in set ? set.folder_id as string | null : now.folder_id ?? null;
        const there = await UserFile.find({ user_id: auth.id, folder_id, trashed_at: null, slug: { $ne: req.params.slug }, mimetype: { $ne: ENC_MIME } }).select('name type').lean();
        const same = there.find((f) => nameKey(f.name) === nameKey(name));
        if (same) return res.status(409).json({ error: `There’s already a ${same.type === 'note' ? 'note' : 'file'} named “${same.type === 'note' ? baseOf(same.name) : same.name}” here. Choose another name.`, code: 'exists' });
      }
      set.name = name;
    }
    if ('tags' in req.body) {
      if (!Array.isArray(req.body.tags)) return res.status(400).json({ error: 'tags must be an array' });
      set.tags = [...new Set(req.body.tags.map(cleanName).filter(Boolean))].slice(0, 12);
    }
    if (Object.keys(set).length === 0) return res.status(400).json({ error: 'Nothing to update' });
    // Only a real move counts as a change of the folder.
    if ('folder_id' in set) await UserFile.updateOne({ slug: req.params.slug, user_id: auth.id, folder_id: { $ne: set.folder_id as string | null } }, { $set: { folder_id: set.folder_id, folder_at: new Date() } });
    const file = await UserFile.findOneAndUpdate({ slug: req.params.slug, user_id: auth.id }, { $set: set }, { new: true });
    if (!file) return res.status(404).json({ error: 'File not found' });
    // Preview pages and downloads read the name from the File record: keep it in step.
    if (typeof set.name === 'string') {
      await File.updateOne({ slug: req.params.slug }, { $set: { name: set.name } });
      if (file.type === 'note') await NoteText.updateOne({ _id: req.params.slug }, { $set: { title: baseOf(set.name) } });
    }
    res.json({ file });
  } catch (err) {
    console.error('mydrops patch error:', err);
    res.status(500).json({ error: 'Failed to update file.' });
  }
});

/** Files one request may star or move; the same as one ZIP or one link takes. */
const MAX_UPDATE = 2000;
// POST /mydrops/update { slugs, folder_id?, starred? }: the same change for many files at once.
router.post('/mydrops/update', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const body = req.body ?? {}, slugs: unknown = body.slugs;
    if (!Array.isArray(slugs) || !slugs.length || slugs.length > MAX_UPDATE || slugs.some((s) => typeof s !== 'string' || !s || s.length > 128)) return res.status(400).json({ error: `Pick 1 to ${MAX_UPDATE} files.` });
    if (!('folder_id' in body) && typeof body.starred !== 'boolean') return res.status(400).json({ error: 'Nothing to update' });
    const mine = { user_id: auth.id, slug: { $in: slugs as string[] }, trashed_at: null };
    if ('folder_id' in body) {
      if (body.folder_id !== null && typeof body.folder_id !== 'string') return res.status(400).json({ error: 'The selected folder no longer exists.', code: 'folder_gone' });
      const t = await resolveFolderTarget(auth.id, { folder_id: body.folder_id });
      if (!t.ok) return res.status(400).json({ error: 'The selected folder no longer exists.', code: 'folder_gone' });
      if (t.encrypted && await UserFile.exists({ ...mine, mimetype: { $ne: ENC_MIME } })) {
        return res.status(400).json({ error: "Some of these files aren't encrypted, so they can't move into an encrypted folder. Upload them there instead.", code: 'vault_folder' });
      }
      await UserFile.updateMany({ ...mine, folder_id: { $ne: t.id } }, { $set: { folder_id: t.id, folder_at: new Date() } });
    }
    if (typeof body.starred === 'boolean') await UserFile.updateMany(mine, { $set: { starred: body.starred } });
    res.json({ updated: (await UserFile.find(mine).select('slug -_id').lean()).map((f) => f.slug) });
  } catch (err) {
    console.error('mydrops update error:', err);
    res.status(500).json({ error: 'Failed to update these files.' });
  }
});

// Folder routes (nested tree, upload trees, ZIP): folders.ts.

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
  // 204 tells the browser's EventSource not to come back; the page asks again when it is reloaded.
  if (!registerSseClient(res, ipKeyGenerator(req.ip || 'anon'))) return res.status(204).end();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setTimeout(0);

  // An initial comment establishes the connection.
  sendSse(res, ': sse-keep-alive\n\n');
  const interval = setInterval(() => sendSse(res, ': sse-keep-alive\n\n'), 30_000);
  res.on('close', () => {
    clearInterval(interval);
    unregisterSseClient(res);
  });
});

export default router;
