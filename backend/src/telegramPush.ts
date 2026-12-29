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
 *  4. The user's storage channel is gone, or Telegram ended their login (Secure): recover
 *     (channelRecovery.ts) and go on. When that isn't possible the push is parked: it stays 'pending' with its bytes on disk for PAUSE_KEEP_MS
 *     and starts again once the channel works.
 *  5. Anything else, or out of attempts: delete the parts already sent (no orphaned messages) and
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
import { CACHE, MAX_UPLOAD_BYTES, UPLOADS } from './limits.js';
import { keepStored, storedKey } from './blockCache.js';
import { FairQueue } from './fairQueue.js';
import { isBotMtprotoConfigured, botChannelId, botSessionString, getBotClient } from './botMtproto.js';
import { uploadViaStandardQueue, uploadChunkedViaQueue, STANDARD_CHUNK_SIZE } from './standardStorage.js';
import { deleteBotMessage } from './telegramBot.js';
import { proofFor } from './captionProof.js';
import { deleteStored } from './telegramDelete.js';
import { knownAccessHash, pauseSecurePushes, recoverChannel, type PushPause } from './channelRecovery.js';
import { WORKER_ID } from './workers.js';
import { registerBgUpload, completeBgUpload, failBgUpload } from './bgUploadStore.js';
import {
  getUploadProgress, initUploadProgress, markUploadDone, markUploadFailed, setUploadPaused, setUploadProgressBytes, setUploadRetrying,
} from './uploadProgressStore.js';
import {
  hashUploadPlan, buildCaption, classifyUploadError, isLoginDead, IntegrityError, type PlannedPart, type UploadErrorKind,
} from './uploadIntegrity.js';
import crypto from 'crypto';

/** Total tries per upload, counting restarts. */
export const MAX_PUSH_ATTEMPTS = 5;
/** Wait before try 2, 3, 4, 5. */
const RETRY_DELAYS_MS = [15_000, 60_000, 180_000, 600_000];
/** A failed drop stays visible (status 'failed') this long so the app's poll can see what happened. */
const FAILED_UPLOAD_KEEP_MS = 10 * 60 * 1000;

/** Parked pushes keep their bytes this long, like an unfinished resumable upload. */
export const PAUSE_KEEP_MS = 24 * 60 * 60 * 1000;
/** Channel recoveries one push may ask for before its user is paused. */
const MAX_CHANNEL_MOVES = 2;

const running = new Set<string>();
/** Asked to start while still running (a resume while the push is parking): run once more after. */
const again = new Set<string>();
/** Temp files already re-hashed against their plan in this process (in-process retries skip it). */
const verified = new Set<string>();
/** Session given at upload time (may come from the JWT, not the DB). Used for the first run only. */
const firstRunSession = new Map<string, string>();

type Transport = 'secure' | 'bot_mtproto' | 'bot_api';

/** Start (or resume) the push for a drop. Safe to call twice: one run per slug at a time. */
export function startPush(slug: string, opts: { session?: string } = {}): void {
  if (running.has(slug)) { again.add(slug); return; }
  running.add(slug);
  if (opts.session) firstRunSession.set(slug, opts.session);
  setImmediate(() => {
    // Noted before waiting: if the drop is deleted meanwhile, its temp file still has to go.
    snapshotOf(slug)
      .then((snap) => alive.run(snap?.owner ?? '', () => runPush(slug, snap)))
      .catch((err) => console.error(`[push] unexpected error | slug=${slug} |`, err?.message || err))
      .finally(() => { running.delete(slug); firstRunSession.delete(slug); if (again.delete(slug)) startPush(slug); });
  });
}

/**
 * At most PUSH_CONCURRENCY pushes send at once (default 3), taking turns between accounts; the rest wait
 * as 'pending'. A folder of 500 files or an extracted archive would otherwise start 500 Telegram
 * uploads (and worker threads) together on a 1 GB server. Only a few dozen are even loaded: the rest
 * are a slug in line.
 */
const sending = new FairQueue(UPLOADS.pushes);
const alive = new FairQueue(UPLOADS.alive);
export function pushQueueStats() { const s = sending.stats(); return { active: s.running, waiting: s.waiting + alive.stats().waiting, max: s.max }; }

export function isPushRunning(slug: string): boolean {
  return running.has(slug);
}

async function ownerSession(slug: string, userId?: string): Promise<string | undefined> {
  // The saved session first: the one given at upload time may be from before a relink.
  const owner = userId ?? (await UserFile.findOne({ slug }).select('user_id').lean() as any)?.user_id;
  const u = owner ? await User.findById(owner).select('telegram_session').lean() : null;
  return (u as any)?.telegram_session || firstRunSession.get(slug);
}

/** What a push needs to clean up after itself even when the drop's rows are already gone. */
interface PushSnapshot { slug: string; storage_mode: string; channel_id?: number; temp_file_path?: string; bg_upload_id?: string; owner?: string }

async function snapshotOf(slug: string): Promise<PushSnapshot | null> {
  const file = await File.findOne({ slug }).select('storage_mode channel_id temp_file_path bg_upload_id').lean() as any;
  if (!file) return null;
  const owner = (await UserFile.findOne({ slug }).select('user_id').lean() as any)?.user_id;
  return { slug, storage_mode: file.storage_mode, channel_id: file.channel_id, temp_file_path: file.temp_file_path, bg_upload_id: file.bg_upload_id, owner };
}

/** The owner deleted the drop while it was being pushed: remove whatever the push already put in Telegram. */
class DropRemoved extends Error {}
/** The owner's Secure pushes are paused (User.secure_push_pause). */
class PushPaused extends Error {}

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

/**
 * Point the file at the channel its owner uses now (it may have changed since the drop was made).
 * Parts already sent stay where they are, unless this push just found that channel gone (`lost`): then
 * they are forgotten and sent again, because reads look for every part in file.channel_id.
 */
async function useCurrentChannel(file: any, owner: string, lost: boolean): Promise<void> {
  const u: any = await User.findById(owner).select('channel_id secure_push_pause').lean();
  if (u?.secure_push_pause) throw new PushPaused();
  if (!u?.channel_id || u.channel_id === file.channel_id) return;
  if (!lost && await FileChunk.exists({ file_slug: file.slug })) return;
  await FileChunk.deleteMany({ file_slug: file.slug }); // before the id: never old message ids in the new channel
  await File.updateOne({ slug: file.slug }, { channel_id: u.channel_id });
  file.channel_id = u.channel_id;
}

/** Leave the push waiting with its bytes kept. False when the pause ended meanwhile (carry on). */
async function parkPush(slug: string, owner: string, uploadId: string, size: number): Promise<boolean> {
  await File.updateOne({ slug, push_paused_at: null }, { push_paused_at: new Date() });
  // Read after the mark above, so a resume either sees this push or is seen here.
  const pause: PushPause | undefined = (await User.findById(owner).select('secure_push_pause').lean() as any)?.secure_push_pause;
  if (!pause) return false;
  await File.updateOne({ slug }, { tg_upload_status: 'pending', upload_error_kind: pause.kind });
  if (uploadId) {
    if (!getUploadProgress(uploadId)) initUploadProgress(uploadId, size, 1);
    setUploadPaused(uploadId, pause.kind);
  }
  console.warn(`[push] parked (${pause.kind}) | slug=${slug}`);
  return true;
}

const resumeTimers = new Map<string, NodeJS.Timeout>();
function scheduleResume(userId: string, pause: PushPause | null): void {
  clearTimeout(resumeTimers.get(userId));
  resumeTimers.delete(userId);
  if (!pause?.retry_at) return;
  const wait = Math.max(1000, new Date(pause.retry_at).getTime() - Date.now());
  resumeTimers.set(userId, setTimeout(() => {
    resumeSecurePushes(userId).catch((err) => console.error(`[push] could not resume | user=${userId} |`, err?.message));
  }, wait).unref());
}

const parkedOf = async (userId: string) =>
  File.find({ slug: { $in: await UserFile.find({ user_id: userId, storage_mode: 'secure' }).distinct('slug') }, push_paused_at: { $ne: null } })
    .select('slug size push_paused_at').lean();

/** Try the storage channel again (after a relink, "Try again", or by itself) and start what was parked. */
export async function resumeSecurePushes(userId: string): Promise<void> {
  const pause = await recoverChannel(userId);
  scheduleResume(userId, pause);
  if (pause) return;
  for (const f of await parkedOf(userId)) {
    // Of several workers that try, the one that ends the pause sends it.
    const mine = await File.updateOne({ slug: f.slug, push_paused_at: { $ne: null } }, { $unset: { push_paused_at: 1, upload_error_kind: 1 }, $set: { push_attempts: 0, push_worker: WORKER_ID } });
    if (mine.matchedCount) startPush(f.slug);
  }
}

/** What the app shows while Secure uploads wait. */
export async function securePushState(userId: string) {
  const pause = (await User.findById(userId).select('secure_push_pause').lean() as any)?.secure_push_pause as PushPause | undefined;
  if (!pause) return { paused: null, count: 0, bytes: 0, keep_until: null };
  const files = await parkedOf(userId);
  return {
    paused: { kind: pause.kind, needs_reconnect: pause.kind === 'auth', since: pause.at, retry_at: pause.retry_at ?? null },
    count: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0),
    keep_until: files.length ? new Date(Math.min(...files.map((f) => new Date(f.push_paused_at!).getTime())) + PAUSE_KEEP_MS) : null,
  };
}

/** While paused, everything one person has waiting on the server, arriving uploads included, stays within one
 *  largest upload. undefined: the usual share. */
export const pausedShare = (user: { secure_upload_enabled?: boolean; secure_push_pause?: unknown }) =>
  (user.secure_upload_enabled && user.secure_push_pause ? MAX_UPLOAD_BYTES : undefined);

/** While paused, one person's waiting uploads may take at most one largest upload of temp disk. */
export async function hasRoomToPark(user: { _id: string; secure_push_pause?: unknown }, size: number): Promise<boolean> {
  if (!user.secure_push_pause) return true;
  return (await parkedOf(user._id)).reduce((n, f) => n + f.size, size) <= MAX_UPLOAD_BYTES;
}

/** Deleting a parked drop: no push is running that would clean up its temp file. */
export async function forgetParkedPush(file: { slug: string; temp_file_path?: string }): Promise<void> {
  failBgUpload(file.slug);
  verified.delete(file.slug);
  await FileChunk.deleteMany({ file_slug: file.slug });
  if (file.temp_file_path) await fs.unlink(file.temp_file_path).catch(() => {});
}

/** Janitor: parked pushes past PAUSE_KEEP_MS are dropped like any failed upload. */
export async function dropExpiredParkedPushes(now = Date.now()): Promise<void> {
  const old: any[] = await File.find({ push_paused_at: { $lt: new Date(now - PAUSE_KEEP_MS) } }).select('slug temp_file_path bg_upload_id upload_error_kind').lean();
  for (const f of old) {
    if (isPushRunning(f.slug)) continue;
    failBgUpload(f.slug);
    await discardFailedUpload(f.slug, f.temp_file_path, f.bg_upload_id || '', 'Telegram was not reconnected within 24 hours.', f.upload_error_kind);
  }
}

async function runPush(slug: string, snap: PushSnapshot | null): Promise<void> {
  let moves = 0;
  for (;;) {
    const file: any = await File.findOne({ slug }).lean();
    const owner = file ? (await UserFile.findOne({ slug }).select('user_id').lean() as any)?.user_id : undefined;
    if (snap && (!file || !owner)) return abandonPush(snap);
    if (!file || !['pending', 'uploading'].includes(file.tg_upload_status)) return;
    const tempPath: string | undefined = file.temp_file_path;
    const uploadId: string = file.bg_upload_id || '';
    const attempt = (file.push_attempts ?? 0) + 1;
    await File.updateOne({ slug }, { push_attempts: attempt });

    try {
      if (!tempPath) throw Object.assign(new Error('The uploaded bytes are gone from the server.'), { code: 'ENOENT' });
      // The slot is held per attempt: a push sleeping in retry backoff doesn't block the queue.
      await sending.run(owner, async () => {
        if (file.storage_mode === 'secure') await useCurrentChannel(file, owner, moves > 0);
        // 'uploading' only once it really starts; queued pushes stay 'pending'.
        await File.updateOne({ slug, tg_upload_status: { $in: ['pending', 'uploading'] } }, { tg_upload_status: 'uploading' });
        return pushOnce(file, owner, tempPath, uploadId, attempt);
      });
      return;
    } catch (err: any) {
      if (err instanceof DropRemoved) return abandonPush(snap!);
      const { kind: found, retryable } = classifyUploadError(err);
      const msg = String(err?.message || err).slice(0, 300);
      if (err instanceof PushPaused || (file.storage_mode === 'secure' && (found === 'channel_missing' || isLoginDead(err)))) {
        await File.updateOne({ slug }, { push_attempts: attempt - 1 }); // not the upload's fault
        if (err instanceof PushPaused) {
          if (await parkPush(slug, owner, uploadId, file.size)) return;
        } else if (moves++ < MAX_CHANNEL_MOVES) {
          console.warn(`[push] storage channel ${file.channel_id} not usable (${found}) | slug=${slug} | ${msg}`);
          scheduleResume(owner, await recoverChannel(owner, file.channel_id));
        } else {
          await pauseSecurePushes(owner, { kind: found });
        }
        continue;
      }
      // The shared bot channel is not the uploader's to fix.
      const kind = found === 'channel_missing' ? 'auth' : found;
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

async function pushOnce(file: any, owner: string, tempPath: string, uploadId: string, attempt: number): Promise<void> {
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
    ...(transport === 'secure' && { name: file.name, proof: proofFor(file.channel_id, slug) }), // the real name only goes to the user's own channel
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
      openClient: () => (transport === 'secure' ? acquireClient(session!) : getBotClient()),
      accessHash: transport === 'secure' ? knownAccessHash(owner, file.channel_id) : undefined,
      filePath: tempPath,
      filename: tgFilename,
      mimetype: file.mimetype,
      fileSize: file.size,
      uploadId,
      job: slug,
      totalParts: plan.length,
      reconcile: attempt > 1, // only a retry/resume can find parts sent but not recorded
      baseBytes,
      parts: missing.map((p) => ({ index: p.index, offset: p.offset, size: p.size, sha256: p.sha256, caption: captionFor(p.index) })),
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
    $unset: { temp_file_path: '', bg_upload_id: '', part_plan: '', upload_error: '', upload_error_kind: '', push_paused_at: '' },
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
  // Whoever opens it first is usually only moments away: keep a copy for them (blockCache.ts) before the file goes.
  if (transport === 'bot_mtproto' || (transport === 'secure' && CACHE.secure)) {
    let left = CACHE.perUpload;
    for (const [i, p] of plan.entries()) {
      if (left <= 0) break;
      const channel = transport === 'secure' ? file.channel_id : botChannelId();
      await keepStored(storedKey(channel, (chunks[i] as any).telegram_message_id), tempPath, p.offset, p.size, left)
        .catch((err) => console.warn(`[push] no quick copy kept | slug=${slug} | ${err?.message}`));
      left -= p.size;
    }
  }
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
      await deleteStored(client, [file.channel_id], { slug });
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
    $unset: { bg_upload_id: '', temp_file_path: '', part_plan: '', push_paused_at: '' },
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
  // Pauses that end by themselves lost their timer with the last process.
  for (const u of await User.find({ 'secure_push_pause.retry_at': { $ne: null } }).select('secure_push_pause').lean()) {
    scheduleResume(String(u._id), u.secure_push_pause as PushPause);
  }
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
