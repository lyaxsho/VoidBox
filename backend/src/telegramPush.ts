/**
 * telegramPush.ts — the background step that moves an uploaded temp file into Telegram.
 *
 * Everything the push needs lives in MongoDB (File + FileChunk), not in memory, so it can be resumed:
 *  1. Plan: split the file into Telegram parts, hash the whole file and every part (one read), and
 *     save the plan on the File. A drop gets its SHA-256 here.
 *  2. Send the parts that have no FileChunk row yet. Each part is recorded the moment Telegram
 *     confirms it, and carries a self-describing `vb1|…` caption.
 *  3. Network or rate-limit failure: wait and try again from the last confirmed part (up to
 *     MAX_PUSH_ATTEMPTS). A server restart does the same at boot (resumeInterruptedPushes).
 *  4. Anything else, or out of attempts: delete the parts already sent (no orphaned messages) and
 *     drop the upload, like before.
 *
 * Methods ported from TDrive (MIT): durable part journal + resume from confirmed parts, plan hashes,
 * deterministic random_id (uploadWorker.ts), re-verify the source before resuming.
 */
import fs from 'fs/promises';
import path from 'path';
import { File, FileChunk, UserFile, User } from './models.js';
import { uploadPartsInWorker, splitParts } from './secureUpload.js';
import { secureMaxBytes, TELEGRAM_FILE_MAX, acquireClient, releaseClient } from './telegramPool.js';
import { isBotMtprotoConfigured, botChannelId, botSessionString } from './botMtproto.js';
import { uploadViaStandardQueue, uploadChunkedViaQueue, STANDARD_CHUNK_SIZE } from './standardStorage.js';
import { deleteBotMessage } from './telegramBot.js';
import { deleteMessage } from './telegram.js';
import { registerBgUpload, completeBgUpload, failBgUpload } from './bgUploadStore.js';
import {
  initUploadProgress, markUploadDone, markUploadFailed, setUploadProgressBytes, setUploadRetrying,
} from './uploadProgressStore.js';
import {
  hashUploadPlan, buildCaption, classifyUploadError, IntegrityError, type PlannedPart, type UploadErrorKind,
} from './uploadIntegrity.js';
import crypto from 'crypto';

/** Total tries per upload, counting restarts. */
export const MAX_PUSH_ATTEMPTS = 5;
/** Wait before try 2, 3, 4, 5. */
const RETRY_DELAYS_MS = [15_000, 60_000, 180_000, 600_000];
/** A failed drop stays visible (status 'failed') this long so the app's poll can see what happened. */
const FAILED_UPLOAD_KEEP_MS = 10 * 60 * 1000;

const running = new Set<string>();
/** Temp files already re-hashed against their plan in this process (in-process retries skip it). */
const verified = new Set<string>();
/** Session given at upload time (may come from the JWT, not the DB). Used for the first run only. */
const firstRunSession = new Map<string, string>();

type Transport = 'secure' | 'bot_mtproto' | 'bot_api';

/** Start (or resume) the push for a drop. Safe to call twice: one run per slug at a time. */
export function startPush(slug: string, opts: { session?: string } = {}): void {
  if (running.has(slug)) return;
  running.add(slug);
  if (opts.session) firstRunSession.set(slug, opts.session);
  setImmediate(() => {
    runPush(slug)
      .catch((err) => console.error(`[push] unexpected error | slug=${slug} |`, err?.message || err))
      .finally(() => { running.delete(slug); firstRunSession.delete(slug); });
  });
}

/**
 * At most PUSH_CONCURRENCY pushes run at once (default 3); the rest wait as 'pending'. A folder of
 * 500 files or an extracted archive would otherwise start 500 Telegram uploads (and worker threads)
 * together on a 1 GB server.
 */
const MAX_PUSHES = Math.max(1, parseInt(process.env.PUSH_CONCURRENCY || '3', 10) || 3);
let activePushes = 0;
const pushWaiters: (() => void)[] = [];
async function withPushSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activePushes >= MAX_PUSHES) await new Promise<void>((r) => pushWaiters.push(r));
  activePushes++;
  try { return await fn(); } finally { activePushes--; pushWaiters.shift()?.(); }
}
export function pushQueueStats() { return { active: activePushes, waiting: pushWaiters.length, max: MAX_PUSHES }; }

export function isPushRunning(slug: string): boolean {
  return running.has(slug);
}

async function ownerSession(slug: string, userId?: string): Promise<string | undefined> {
  const given = firstRunSession.get(slug);
  if (given) return given;
  const owner = userId ?? (await UserFile.findOne({ slug }).select('user_id').lean() as any)?.user_id;
  if (!owner) return undefined;
  const u = await User.findById(owner).select('telegram_session').lean();
  return (u as any)?.telegram_session || undefined;
}

/** What a push needs to clean up after itself even when the drop's rows are already gone. */
interface PushSnapshot { slug: string; storage_mode: string; channel_id?: number; temp_file_path?: string; bg_upload_id?: string; owner?: string }

/** The owner deleted the drop while it was being pushed: remove whatever the push already put in Telegram. */
class DropRemoved extends Error {}

function transportFor(file: any): Transport {
  if (file.storage_mode === 'secure') return 'secure';
  // A plan made over one transport stays on it (part sizes differ).
  if (file.part_transport === 'mtproto') return 'bot_mtproto';
  if (file.part_plan?.length) return 'bot_api';
  return isBotMtprotoConfigured() ? 'bot_mtproto' : 'bot_api';
}

async function abandonPush(snap: PushSnapshot): Promise<void> {
  console.warn(`[push] drop removed during its push: cleaning up | slug=${snap.slug}`);
  await deleteSentParts(snap.slug, snap).catch(() => {});
  await FileChunk.deleteMany({ file_slug: snap.slug }).catch(() => {});
  await File.deleteOne({ slug: snap.slug, tg_upload_status: { $in: ['pending', 'uploading'] } }).catch(() => {});
  if (snap.temp_file_path) await fs.unlink(snap.temp_file_path).catch(() => {});
  if (snap.bg_upload_id) markUploadFailed(snap.bg_upload_id, 'The drop was deleted.', 'unknown');
  failBgUpload(snap.slug);
  verified.delete(snap.slug);
}

async function runPush(slug: string): Promise<void> {
  let snap: PushSnapshot | null = null;
  for (;;) {
    const file: any = await File.findOne({ slug }).lean();
    const owner = file ? (await UserFile.findOne({ slug }).select('user_id').lean() as any)?.user_id : undefined;
    if (file && !snap) {
      snap = { slug, storage_mode: file.storage_mode, channel_id: file.channel_id, temp_file_path: file.temp_file_path, bg_upload_id: file.bg_upload_id, owner };
    }
    if (snap && (!file || !owner)) return abandonPush(snap);
    if (!file || !['pending', 'uploading'].includes(file.tg_upload_status)) return;
    const tempPath: string | undefined = file.temp_file_path;
    const uploadId: string = file.bg_upload_id || '';
    const attempt = (file.push_attempts ?? 0) + 1;
    await File.updateOne({ slug }, { push_attempts: attempt });

    try {
      if (!tempPath) throw Object.assign(new Error('The uploaded bytes are gone from the server.'), { code: 'ENOENT' });
      // The slot is held per attempt: a push sleeping in retry backoff doesn't block the queue.
      await withPushSlot(async () => {
        // 'uploading' only once it really starts; queued pushes stay 'pending'.
        await File.updateOne({ slug, tg_upload_status: { $in: ['pending', 'uploading'] } }, { tg_upload_status: 'uploading' });
        return pushOnce(file, tempPath, uploadId, attempt);
      });
      return;
    } catch (err: any) {
      if (err instanceof DropRemoved) return abandonPush(snap!);
      const { kind, retryable } = classifyUploadError(err);
      const msg = String(err?.message || err).slice(0, 300);
      if (retryable && attempt < MAX_PUSH_ATTEMPTS) {
        const wait = RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)];
        console.warn(`[push] attempt ${attempt}/${MAX_PUSH_ATTEMPTS} failed (${kind}), retrying in ${wait / 1000}s | slug=${slug} | ${msg}`);
        await File.updateOne({ slug }, { upload_error: msg, upload_error_kind: kind });
        if (uploadId) setUploadRetrying(uploadId, kind, attempt, Date.now() + wait);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      console.error(`[push] FAILED (${kind}) after ${attempt} attempt(s) | slug=${slug} | ${msg}`);
      failBgUpload(slug);
      verified.delete(slug);
      await discardFailedUpload(slug, tempPath, uploadId, msg, kind);
      return;
    }
  }
}

/** Parts for a new plan (same sizes the upload code used before plans existed). */
async function partRanges(file: any, transport: Transport, session?: string) {
  if (transport === 'secure') return splitParts(file.size, await secureMaxBytes(session!));
  if (transport === 'bot_mtproto') return splitParts(file.size, TELEGRAM_FILE_MAX);
  return splitParts(file.size, STANDARD_CHUNK_SIZE);
}

async function pushOnce(file: any, tempPath: string, uploadId: string, attempt: number): Promise<void> {
  const slug: string = file.slug;
  const transport = transportFor(file);
  const session = transport === 'secure' ? await ownerSession(slug) : undefined;
  if (transport === 'secure' && (!session || !file.channel_id)) {
    throw Object.assign(new Error('Telegram session missing: re-link Telegram.'), { errorMessage: 'AUTH_KEY_UNREGISTERED' });
  }

  // ── 1. Plan (new) or re-verify the bytes on disk against the saved plan (resume) ─────────────────
  let plan: PlannedPart[] = file.part_plan ?? [];
  let fileSha: string = file.sha256 ?? '';
  const tgFilename: string = file.tg_filename || `${crypto.randomBytes(16).toString('hex')}${path.extname(file.name)}`;
  const storedCount = await FileChunk.countDocuments({ file_slug: slug });
  // Nothing stored yet: plan again (Secure part size can change when Telegram Premium starts or ends).
  const replan = !plan.length || !fileSha || (storedCount === 0 && !verified.has(slug));
  if (replan) {
    const ranges = await partRanges(file, transport, session);
    const hashed = await hashUploadPlan(tempPath, file.size, ranges);
    plan = hashed.parts;
    fileSha = hashed.sha256;
    const multi = plan.length > 1;
    await File.updateOne({ slug }, {
      sha256: fileSha, part_plan: plan, tg_filename: tgFilename,
      ...(transport === 'bot_mtproto'
        ? { is_chunked: true, total_chunks: plan.length, part_transport: 'mtproto' }
        : transport === 'secure'
          ? (multi ? { is_chunked: true, total_chunks: plan.length, part_transport: 'mtproto' } : { is_chunked: false })
          : (multi ? { is_chunked: true, total_chunks: plan.length } : { is_chunked: false })),
    });
    await UserFile.updateMany({ slug }, { sha256: fileSha });
    verified.add(slug);
  } else if (!verified.has(slug)) {
    // Resuming after a restart: the temp file must still be exactly what was planned (TDrive: needs_source).
    const again = await hashUploadPlan(tempPath, file.size, plan.map(({ offset, size }) => ({ offset, size })));
    if (again.sha256 !== fileSha) throw new IntegrityError('The stored bytes changed since the upload was planned.');
    verified.add(slug);
  }

  // ── 2. Send what is missing ───────────────────────────────────────────────────────────────────
  const done = await FileChunk.find({ file_slug: slug }).select('chunk_index size').lean();
  const have = new Set(done.map((c: any) => c.chunk_index));
  const baseBytes = done.reduce((n: number, c: any) => n + (c.size || 0), 0);
  if (uploadId) {
    initUploadProgress(uploadId, file.size, plan.length);
    setUploadProgressBytes(uploadId, baseBytes);
  }
  // The shared bot channel gets a one-way tag instead of the slug (a 'link' drop's slug opens the file).
  const captionSlug = transport === 'secure' ? slug : crypto.createHash('sha256').update(`vb.slug\0${slug}`).digest('base64url').slice(0, 22);
  const captionFor = (i: number) => buildCaption({
    slug: captionSlug, index: i, total: plan.length, partSize: plan[i].size, partSha256: plan[i].sha256,
    fileSize: file.size, fileSha256: fileSha,
    ...(transport === 'secure' && { name: file.name }), // the real name only goes to the user's own channel
  });
  const record = async (index: number, info: { file_id: string; message_id: string }, size: number) => {
    await FileChunk.updateOne(
      { file_slug: slug, chunk_index: index },
      { $setOnInsert: { telegram_file_id: info.file_id, telegram_message_id: info.message_id, size, sha256: plan[index]?.sha256 } },
      { upsert: true },
    );
  };
  const missing = plan.map((p, index) => ({ ...p, index })).filter((p) => !have.has(p.index));
  console.log(`[push] ${transport} | slug=${slug} | parts ${plan.length - missing.length}/${plan.length} already stored | attempt ${attempt}`);

  if (missing.length && transport !== 'bot_api') {
    await uploadPartsInWorker({
      sessionStr: transport === 'secure' ? session! : await botSessionString(),
      channelId: transport === 'secure' ? file.channel_id : botChannelId(),
      filePath: tempPath,
      filename: tgFilename,
      mimetype: file.mimetype,
      fileSize: file.size,
      uploadId,
      job: slug,
      totalParts: plan.length,
      reconcile: attempt > 1, // only a retry/resume can find parts sent but not recorded
      baseBytes,
      parts: missing.map((p) => ({ index: p.index, offset: p.offset, size: p.size, caption: captionFor(p.index) })),
      onPart: (index, info) => record(index, info, plan[index].size),
    });
  } else if (missing.length) {
    if (plan.length === 1) {
      const info = await uploadViaStandardQueue(tempPath, tgFilename, file.mimetype, captionFor(0));
      if (!info?.file_id) throw new Error('Upload did not return a file_id.');
      await record(0, info, plan[0].size);
      if (uploadId) setUploadProgressBytes(uploadId, file.size);
    } else {
      let bytes = baseBytes;
      await uploadChunkedViaQueue(tempPath, tgFilename, file.size, async (i, _n, info) => {
        await record(i, info, plan[i].size);
        bytes += plan[i].size;
        if (uploadId) setUploadProgressBytes(uploadId, bytes);
      }, have, captionFor);
    }
  }

  // ── 3. Finish ─────────────────────────────────────────────────────────────────────────────────
  if (!(await UserFile.exists({ slug })) || !(await File.exists({ slug }))) throw new DropRemoved();
  const chunks = await FileChunk.find({ file_slug: slug }).sort({ chunk_index: 1 }).lean();
  if (chunks.length !== plan.length) throw new Error(`Only ${chunks.length} of ${plan.length} parts were stored.`);
  const fresh: any = await File.findOne({ slug }).select('is_chunked').lean();
  const finalUpdate: any = {
    tg_upload_status: 'done',
    $unset: { temp_file_path: '', bg_upload_id: '', part_plan: '', upload_error: '', upload_error_kind: '' },
  };
  if (!fresh?.is_chunked) {
    // One part: the File itself points at the message (FileChunk was only the journal).
    finalUpdate.telegram_file_id = (chunks[0] as any).telegram_file_id;
    finalUpdate.telegram_message_id = (chunks[0] as any).telegram_message_id;
  }
  await File.updateOne({ slug }, finalUpdate);
  if (!fresh?.is_chunked) await FileChunk.deleteMany({ file_slug: slug });
  if (uploadId) markUploadDone(uploadId);
  completeBgUpload(slug);
  console.log(`[push] done | slug=${slug} | ${plan.length} part(s) | sha256=${fileSha.slice(0, 12)}…`);
  fs.unlink(tempPath).catch((err) => console.error(`[push] temp cleanup error: ${err?.message}`));
}

/** Delete the Telegram messages of parts already sent for a drop that is being dropped. Best effort. */
async function deleteSentParts(slug: string, snap?: PushSnapshot): Promise<void> {
  const file: any = snap ?? await File.findOne({ slug }).select('storage_mode channel_id').lean();
  const chunks: any[] = await FileChunk.find({ file_slug: slug }).select('telegram_message_id').lean();
  const ids = chunks.map((c) => parseInt(c.telegram_message_id, 10)).filter((n) => Number.isFinite(n) && n > 0);
  if (!file || !ids.length) return;
  if (file.storage_mode === 'secure') {
    const session = await ownerSession(slug, snap?.owner);
    if (!session || !file.channel_id) return;
    const client = await acquireClient(session);
    try {
      for (const id of ids) await deleteMessage(client, file.channel_id, id).catch(() => {});
    } finally {
      releaseClient(session);
    }
  } else {
    for (const id of ids) await deleteBotMessage(String(id)).catch(() => {});
  }
}

/**
 * Drop a failed upload: the parts already in Telegram are deleted and the drop leaves My Drops. The app
 * learns why from GET /upload-progress/:id (failed + error + errorKind). The File row stays 'failed' for
 * FAILED_UPLOAD_KEEP_MS (a resumable session checks it), then it goes too. The app retries by sending
 * the file again.
 */
export async function discardFailedUpload(slug: string, tempPath: string | undefined, uploadId: string, error: string, kind: UploadErrorKind = 'unknown') {
  if (uploadId) markUploadFailed(uploadId, error.slice(0, 300), kind);
  await deleteSentParts(slug).catch((err) => console.warn(`[push] could not delete sent parts | slug=${slug} |`, err?.message));
  await File.updateOne({ slug }, {
    tg_upload_status: 'failed', upload_error: error.slice(0, 300), upload_error_kind: kind,
    $unset: { bg_upload_id: '', temp_file_path: '', part_plan: '' },
  }).catch(() => {});
  await Promise.allSettled([
    UserFile.deleteMany({ slug }),
    FileChunk.deleteMany({ file_slug: slug }),
    tempPath ? fs.unlink(tempPath) : Promise.resolve(),
  ]);
  setTimeout(() => { File.deleteOne({ slug, tg_upload_status: 'failed' }).catch(() => {}); }, FAILED_UPLOAD_KEEP_MS).unref?.();
}

/**
 * Boot: pushes that were running when the last process died. When the temp file is still on disk
 * with the right size they continue from the last confirmed part. Returns the slugs that could NOT be
 * resumed (the caller falls back to discarding them).
 */
export async function resumeInterruptedPushes(stuck: Array<{ slug: string; temp_file_path?: string; size?: number; bg_upload_id?: string }>): Promise<{ resumed: string[]; notResumed: typeof stuck }> {
  const resumed: string[] = [];
  const notResumed: typeof stuck = [];
  for (const f of stuck) {
    const st = f.temp_file_path ? await fs.stat(f.temp_file_path).catch(() => null) : null;
    if (!st || !st.isFile() || (typeof f.size === 'number' && st.size !== f.size)) { notResumed.push(f); continue; }
    const uploadId = f.bg_upload_id || crypto.randomUUID();
    if (!f.bg_upload_id) await File.updateOne({ slug: f.slug }, { bg_upload_id: uploadId });
    registerBgUpload(f.slug, f.temp_file_path!, uploadId); // keeps the janitor off the temp file
    startPush(f.slug);
    resumed.push(f.slug);
  }
  return { resumed, notResumed };
}
