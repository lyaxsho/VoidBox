/**
 * Resumable uploads. The app sends a file as a series of PUTs into one session; each PUT appends at
 * the byte offset the server already holds, so a dropped connection, a pause or a page reload only
 * costs the bytes in flight. When every byte is on disk, the complete step hands the temp file to
 * handleUpload (routes.ts): the same storage pipeline, progress store and failure handling as the
 * single-request POST /upload, which stays for older clients.
 *
 *   POST   /upload/resumable                 JSON {name,size,mimetype,lastModified,session_id?} -> {id,offset,size,chunkBytes}
 *   GET    /upload/resumable/:id             -> {id,offset,size,state}
 *   PUT    /upload/resumable/:id?offset=N    raw bytes (application/octet-stream) -> {offset}; 409 {offset} when N is not the server's offset
 *                                            The next chunk may be sent while the last bytes of the one before are still being
 *                                            written (`overlap: true` in the first answer): it waits for that one, then goes on.
 *   POST   /upload/resumable/:id/complete    the same form fields as POST /upload, no file -> POST /upload's answer
 *   DELETE /upload/resumable/:id             drop the session and its bytes
 *
 * Sessions live on disk next to the other temp uploads (<UPLOAD_TEMP_DIR>/resumable/<id>.part + <id>.json),
 * so they survive a server restart. Abandoned ones expire after SESSION_TTL_MS (cleanupResumableSessions).
 */
import { Router, type Request, type Response } from 'express';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import rateLimit from './rateStore.js';
import { callerKey, extractAuth } from './jwtAuth.js';
import { resolveSecureMode, uploadMaxBytes, handleUpload, EMPTY_FILE, TELEGRAM_RECONNECT } from './routes.js';
import { discardFailedUpload, hasRoomToPark, pausedShare, resumeInterruptedPushes } from './telegramPush.js';
import { claimIsFile, claimSpace, NO_ROOM, releaseSpace, restoreClaims, TEMP_DIR } from './diskSpace.js';
import { UPLOADS } from './limits.js';
import { File, UserFile, FileChunk } from './models.js';
import { getActiveTempPaths } from './bgUploadStore.js';
import { LOCAL_DEV } from './mode.js';
import { leftBehind, WORKER_ID } from './workers.js';

export const UPLOAD_TEMP_DIR = TEMP_DIR;
export const RESUMABLE_DIR = path.join(UPLOAD_TEMP_DIR, 'resumable');
/** What the app sends per PUT. Small enough for phones to finish a request between network hiccups. */
export const RESUMABLE_CHUNK_BYTES = 8 * 1024 * 1024;
/** Hard cap for one PUT body. */
const MAX_PUT_BYTES = 64 * 1024 * 1024;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface Session {
  id: string;
  userId: string;
  name: string;
  size: number;
  mimetype: string;
  lastModified: number;
  createdAt: number;
  updatedAt: number;
  /** open: receiving bytes. stored: handed to the storage pipeline (result = its answer). */
  state: 'open' | 'stored';
  slug?: string;
  result?: unknown;
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const partPath = (id: string) => path.join(RESUMABLE_DIR, `${id}.part`);
const metaPath = (id: string) => path.join(RESUMABLE_DIR, `${id}.json`);

async function readSession(id: string): Promise<Session | null> {
  if (!ID_RE.test(id)) return null;
  try { return JSON.parse(await fs.readFile(metaPath(id), 'utf8')) as Session; } catch { return null; }
}

/** Unfinished sessions and whose they are. Read from the disk once: finished ones stay there for a day, and a large folder leaves thousands. */
let unfinished: Promise<Map<string, string>> | undefined;
const unfinishedSessions = () => unfinished ??= listSessions().then((all) => new Map(all.filter((s) => s.state === 'open').map((s) => [s.id, s.userId])));

async function writeSession(s: Session): Promise<void> {
  s.updatedAt = Date.now();
  const tmp = `${metaPath(s.id)}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(s));
  await fs.rename(tmp, metaPath(s.id)).catch(async (err) => { await fs.unlink(tmp).catch(() => {}); throw err; });
  const open = await unfinishedSessions();
  if (s.state === 'open') open.set(s.id, s.userId); else open.delete(s.id);
}

async function dropSession(id: string): Promise<void> {
  releaseSpace(partPath(id));
  await Promise.allSettled([fs.unlink(partPath(id)), fs.unlink(metaPath(id))]);
  (await unfinishedSessions()).delete(id);
}

async function receivedBytes(id: string): Promise<number | null> {
  const st = await fs.stat(partPath(id)).catch(() => null);
  return st ? st.size : null;
}

/** One writer per session. A new PUT ends a previous one that is still open (a dead mobile connection), unless it is the chunk right after it. */
const writers = new Map<string, { req: Request; done: Promise<void>; end: number }>();

async function ownedSession(req: Request, res: Response): Promise<Session | null> {
  const auth = extractAuth(req);
  if (!auth) { res.status(401).json({ error: 'Authentication required' }); return null; }
  const session = await readSession(String(req.params.id));
  if (!session || session.userId !== String(auth.id)) { res.status(404).json({ error: 'Upload session not found or expired.' }); return null; }
  return session;
}

/** Session still handed to storage? If the stored drop is gone or failed, the bytes (if any) can be sent again. */
async function settleStored(s: Session): Promise<'stored' | 'open' | 'gone'> {
  if (s.state !== 'stored') return 'open';
  const file = s.slug ? await File.findOne({ slug: s.slug }).select('tg_upload_status').lean() : null;
  if (file && (file as any).tg_upload_status !== 'failed') return 'stored';
  if ((await receivedBytes(s.id)) === s.size) {
    s.state = 'open'; delete s.result; delete s.slug;
    await writeSession(s);
    return 'open';
  }
  await dropSession(s.id);
  return 'gone';
}

// Two for each file. A folder of small ones goes several at a time.
const sessionLimiter = rateLimit('resumableUpload.sessionLimiter', { windowMs: 60 * 1000, max: LOCAL_DEV ? 5_000 : 2400, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Wait a minute and try again.', code: 'slow_down' } });
// 8 MB per PUT: 1200/min is ~160 MB/s per account, far above any real link, while still capping request floods.
const chunkLimiter = rateLimit('resumableUpload.chunkLimiter', { windowMs: 60 * 1000, max: LOCAL_DEV ? 50_000 : 1200, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false });

/** Sessions being opened now: not on disk yet, but they count. */
const starting = new Map<string, number>();

const router = Router();

router.post('/upload/resumable', sessionLimiter, async (req: Request, res: Response) => {
  const resolved = await resolveSecureMode(req);
  if (!resolved) return res.status(401).json({ error: 'Authentication required' });
  const { auth, user, secure } = resolved;
  if ((user as any).secure_upload_enabled && !secure) {
    return res.status(400).json({ error: 'Telegram session missing. Please re-link Telegram to use Secure Upload.', code: 'telegram_link_required' });
  }
  const body = req.body ?? {};
  const name = typeof body.name === 'string' ? body.name.slice(0, 255) : '';
  const size = Number(body.size);
  const lastModified = Number(body.lastModified) || 0;
  const mimetype = typeof body.mimetype === 'string' && body.mimetype && body.mimetype.length <= 255 ? body.mimetype : 'application/octet-stream';
  if (!name || !Number.isSafeInteger(size) || size < 0) return res.status(400).json({ error: 'File name and size are required.' });
  if (size === 0) return res.status(400).json(EMPTY_FILE);
  const maxSize = uploadMaxBytes(secure);
  if (size > maxSize) return res.status(413).json({ error: `File too large (max ${Math.round(maxSize / 1024 ** 3)} GB per upload).` });
  await fs.mkdir(RESUMABLE_DIR, { recursive: true });

  // Resume: the app remembers the session id for this file (name + size + lastModified).
  if (typeof body.session_id === 'string') {
    const old = await readSession(body.session_id);
    if (old && old.userId === String(auth.id) && old.name === name && old.size === size && old.lastModified === lastModified) {
      const state = await settleStored(old);
      if (state === 'stored') return res.json({ id: old.id, offset: old.size, size, state, result: old.result, chunkBytes: RESUMABLE_CHUNK_BYTES, overlap: true });
      if (state === 'open') {
        const offset = await receivedBytes(old.id);
        if (offset !== null) return res.json({ id: old.id, offset, size, state, chunkBytes: RESUMABLE_CHUNK_BYTES, overlap: true });
        await dropSession(old.id);
      }
    }
  }

  if (secure && !(await hasRoomToPark(user, size))) return res.status(409).json(TELEGRAM_RECONNECT);
  // Cap open sessions per account and together, and claim the disk space before the first byte.
  let open = await unfinishedSessions();
  const count = () => [...open.values()].filter((u) => u === String(auth.id)).length + (starting.get(auth.id) ?? 0);
  let mine = count();
  if (mine >= UPLOADS.sessions.perUser || open.size >= UPLOADS.sessions.total) {
    // Another worker may have finished some of them: only the disk knows, so look before refusing.
    unfinished = undefined;
    open = await unfinishedSessions();
    mine = count();
  }
  if (mine >= UPLOADS.sessions.perUser) {
    return res.status(429).json({ error: 'Too many unfinished uploads. Finish or remove some first.' });
  }
  if (open.size >= UPLOADS.sessions.total) return res.status(NO_ROOM.server.status).json(NO_ROOM.server.body);

  const now = Date.now();
  const session: Session = { id: crypto.randomUUID(), userId: String(auth.id), name, size, mimetype, lastModified, createdAt: now, updatedAt: now, state: 'open' };
  const part = partPath(session.id);
  starting.set(auth.id, (starting.get(auth.id) ?? 0) + 1);
  try {
    await fs.writeFile(part, '');
    const share = secure ? pausedShare(user as any) : undefined;
    const no = await claimSpace(part, String(auth.id), size, { file: part, share });
    if (no) {
      await fs.unlink(part).catch(() => {});
      return no === 'user' && share ? res.status(409).json(TELEGRAM_RECONNECT) : res.status(NO_ROOM[no].status).json(NO_ROOM[no].body);
    }
    await writeSession(session);
  } catch (err) {
    await dropSession(session.id);
    console.error('[resumable] could not open a session:', err);
    return res.status(500).json({ error: 'Could not start the upload.' });
  } finally {
    const n = (starting.get(auth.id) ?? 1) - 1;
    if (n > 0) starting.set(auth.id, n); else starting.delete(auth.id);
  }
  res.status(201).json({ id: session.id, offset: 0, size, state: 'open', chunkBytes: RESUMABLE_CHUNK_BYTES, overlap: true });
});

router.get('/upload/resumable/:id', sessionLimiter, async (req: Request, res: Response) => {
  const s = await ownedSession(req, res);
  if (!s) return;
  const state = await settleStored(s);
  if (state === 'gone') return res.status(404).json({ error: 'Upload session not found or expired.' });
  const offset = state === 'stored' ? s.size : await receivedBytes(s.id);
  if (offset === null) { await dropSession(s.id); return res.status(404).json({ error: 'Upload session not found or expired.' }); }
  res.json({ id: s.id, offset, size: s.size, state, ...(state === 'stored' && { result: s.result }) });
});

router.put('/upload/resumable/:id', chunkLimiter, async (req: Request, res: Response) => {
  const s = await ownedSession(req, res);
  if (!s) { req.resume(); return; }
  if (s.state !== 'open') { req.resume(); return res.status(409).json({ error: 'This upload is already complete.', offset: s.size }); }
  const offset = Number(req.query.offset);
  const length = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(offset) || offset < 0) { req.resume(); return res.status(400).json({ error: 'offset is required.' }); }
  if (!Number.isSafeInteger(length) || length <= 0) { req.resume(); return res.status(411).json({ error: 'Content-Length is required.' }); }
  if (length > MAX_PUT_BYTES) { req.resume(); return res.status(413).json({ error: `Chunk too large (max ${MAX_PUT_BYTES} bytes).` }); }

  // A previous PUT for this session may still be open on a dead connection: end it, then continue.
  const previous = writers.get(s.id);
  if (previous) { if (offset !== previous.end) previous.req.destroy(); await previous.done.catch(() => {}); }
  const have = await receivedBytes(s.id);
  if (have === null) { req.resume(); return res.status(404).json({ error: 'Upload session not found or expired.' }); }
  if (writers.has(s.id)) { req.resume(); return res.status(409).json({ error: 'Another chunk is being received.', offset: have }); }
  if (offset !== have) { req.resume(); return res.status(409).json({ error: 'Offset mismatch.', offset: have }); }
  if (offset + length > s.size) { req.resume(); return res.status(400).json({ error: 'Chunk goes past the end of the file.' }); }

  // Optional end-to-end check of this chunk: the app sends the SHA-256 of the bytes it read.
  const wantHash = typeof req.headers['x-chunk-sha256'] === 'string' ? req.headers['x-chunk-sha256'].toLowerCase() : '';
  if (wantHash && !/^[0-9a-f]{64}$/.test(wantHash)) { req.resume(); return res.status(400).json({ error: 'Bad X-Chunk-SHA256.' }); }
  const hasher = wantHash ? crypto.createHash('sha256') : null;
  let written = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      written += chunk.length;
      if (written > length) return cb(new Error('Body longer than Content-Length'));
      hasher?.update(chunk);
      cb(null, chunk);
    },
  });
  // The hash check (and cutting off a bad chunk) happens inside `done`, so a PUT that replaces this one
  // (it awaits previous.done) never starts appending before the file is back at a known length.
  let badChunk = false;
  const done = pipeline(req, counter, fsSync.createWriteStream(partPath(s.id), { flags: 'a' }))
    .then(() => undefined, () => undefined) // dropped/replaced: whatever reached the disk counts (unless hashed)
    .then(async () => {
      if (!hasher) return;
      if (written === length && hasher.digest('hex') === wantHash) return;
      // Damaged (or, with a hash, a partial chunk we can't check): keep only what was confirmed before it.
      badChunk = written === length;
      await fs.truncate(partPath(s.id), offset).catch(() => {});
    });
  const entry = { req, done, end: offset + length };
  writers.set(s.id, entry);
  try {
    await done;
  } finally {
    if (writers.get(s.id) === entry) writers.delete(s.id);
  }
  if (badChunk) {
    if (!res.headersSent && !res.destroyed) res.status(422).json({ error: 'Chunk failed its integrity check.', code: 'integrity', offset });
    return;
  }
  const now = await receivedBytes(s.id);
  if (!res.headersSent && !res.destroyed) res.json({ offset: now ?? 0 });
});

router.delete('/upload/resumable/:id', sessionLimiter, async (req: Request, res: Response) => {
  const s = await ownedSession(req, res);
  if (!s) return;
  if (s.state === 'stored') return res.status(409).json({ error: 'This upload is already complete.' });
  const w = writers.get(s.id);
  if (w) { w.req.destroy(); await w.done.catch(() => {}); }
  await dropSession(s.id);
  res.status(204).end();
});

router.post('/upload/resumable/:id/complete', sessionLimiter, async (req: Request, res: Response) => {
  const s = await ownedSession(req, res);
  if (!s) return;
  const state = await settleStored(s);
  if (state === 'gone') return res.status(404).json({ error: 'Upload session not found or expired.' });
  // Asking twice (the first answer was lost on the way back) gets the first answer, never a second drop.
  if (state === 'stored') return res.status(201).json(s.result);
  if (writers.has(s.id)) return res.status(409).json({ error: 'A chunk is still being received.', offset: await receivedBytes(s.id) });
  const have = await receivedBytes(s.id);
  if (have === null) { await dropSession(s.id); return res.status(404).json({ error: 'Upload session not found or expired.' }); }
  if (have !== s.size) return res.status(409).json({ error: 'The file is not complete yet.', offset: have ?? 0 });

  s.state = 'stored';
  await writeSession(s);
  const tempFilePath = partPath(s.id);
  claimIsFile(tempFilePath, tempFilePath);
  // From here on it is exactly a POST /upload whose file express-fileupload already wrote to disk.
  req.body = { ...(req.body ?? {}), is_note: undefined };
  (req as any).files = {
    file: {
      name: s.name, size: s.size, mimetype: s.mimetype, tempFilePath, data: Buffer.alloc(0),
      encoding: '7bit', truncated: false, md5: '', mv: async () => {},
    },
  };
  let answer: { status: number; body: any } | null = null;
  const json = res.json.bind(res);
  res.json = (body: any) => { answer = { status: res.statusCode, body }; return json(body); };
  try {
    await handleUpload(req, res);
  } catch (err) {
    console.error('[resumable] complete failed:', err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not store the upload.' });
  }
  const a = answer as { status: number; body: any } | null;
  if (a && a.status >= 200 && a.status < 300) {
    s.result = a.body;
    s.slug = a.body?.slug;
    await writeSession(s).catch(() => {});
    console.log(`[resumable] session ${s.id} handed to storage | slug=${s.slug} | size=${s.size}`);
  } else if ((await receivedBytes(s.id)) === s.size) {
    // Refused before storage touched the bytes (e.g. folder deleted): keep them for another try.
    s.state = 'open';
    await writeSession(s).catch(() => {});
  } else {
    await dropSession(s.id);
  }
});

export default router;

async function listSessions(): Promise<Session[]> {
  const names = await fs.readdir(RESUMABLE_DIR).catch(() => [] as string[]);
  const out: Session[] = [];
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const s = await readSession(n.slice(0, -5));
    if (s) out.push(s);
  }
  return out;
}

/** Temp files of uploads not in Telegram yet, whichever worker sends them. */
export const waitingTempPaths = async (): Promise<string[]> =>
  (await File.find({ tg_upload_status: { $in: ['pending', 'uploading'] } }).select('temp_file_path').lean()).flatMap((f) => f.temp_file_path ?? []);

/** Remove sessions (and their bytes) untouched for SESSION_TTL_MS, and stray files with no session. */
export async function cleanupResumableSessions(now = Date.now()): Promise<number> {
  const names = await fs.readdir(RESUMABLE_DIR).catch(() => [] as string[]);
  const active = getActiveTempPaths();
  for (const p of await waitingTempPaths()) active.add(p);
  let removed = 0;
  for (const n of names) {
    const full = path.join(RESUMABLE_DIR, n);
    const id = n.split('.')[0];
    if (active.has(partPath(id)) || writers.has(id)) continue;
    const st = await fs.stat(full).catch(() => null);
    if (!st) continue;
    // A session's age is its last write: a chunk (part mtime) or a state change (json mtime).
    const partSt = n.endsWith('.json') ? await fs.stat(partPath(id)).catch(() => null) : null;
    const last = Math.max(st.mtimeMs, partSt?.mtimeMs ?? 0);
    if (now - last < SESSION_TTL_MS) continue;
    if (n.endsWith('.json')) { await dropSession(id); removed++; }
    else if (n.endsWith('.tmp') || !fsSync.existsSync(metaPath(id))) { await fs.unlink(full).catch(() => {}); removed++; }
  }
  if (removed) console.log(`[resumable] expired ${removed} abandoned upload session file(s)`);
  return removed;
}

/** What already waits on the disk counts from the start. */
async function claimWaitingFiles(files: { slug: string; temp_file_path?: string; size?: number }[]): Promise<void> {
  const waiting = files.filter((f) => f.temp_file_path);
  const owners = new Map((await UserFile.find({ slug: { $in: waiting.map((f) => f.slug) } }).select('slug user_id').lean() as any[]).map((r) => [r.slug, String(r.user_id)]));
  await restoreClaims([
    ...(await listSessions()).map((s) => ({ file: partPath(s.id), user: s.userId, bytes: s.size })),
    ...waiting.map((f) => ({ file: f.temp_file_path!, user: owners.get(f.slug) ?? '', bytes: f.size ?? 0 })),
  ]);
}

/**
 * At boot, and then regularly: a push still pending/uploading whose worker is gone was cut off. If its temp file is intact it
 * resumes from the last confirmed part (telegramPush.ts). The rest (and drops left failed) leave My
 * Drops like every other failed upload. If the
 * bytes came from a resumable session and are still on disk, the session reopens with every byte
 * received: the app's Retry only has to call complete again.
 */
export async function recoverInterruptedUploads(boot = false): Promise<{ discarded: number; resumable: number; resumed: number }> {
  const found = await File.find({ tg_upload_status: { $in: ['pending', 'uploading', 'failed'] } })
    .select('slug temp_file_path size bg_upload_id tg_upload_status push_worker').lean() as Array<{ slug: string; push_worker?: string; temp_file_path?: string; size?: number; bg_upload_id?: string; tg_upload_status?: string }>;
  // Pushes whose bytes are still on disk continue from the last part Telegram confirmed (telegramPush.ts).
  const free = await leftBehind(), stuck: typeof found = [];
  for (const f of found) {
    if (!free(f.push_worker, !!f.temp_file_path && fsSync.existsSync(f.temp_file_path))) continue;
    // Another worker may be recovering too: the one that puts its name on it goes on.
    const mine = await File.updateOne({ slug: f.slug, push_worker: f.push_worker ?? null }, { $set: { push_worker: WORKER_ID } });
    if (mine.matchedCount) stuck.push(f);
  }
  if (boot || stuck.length) await claimWaitingFiles(stuck);
  const { resumed, notResumed } = await resumeInterruptedPushes(stuck.filter((f) => f.tg_upload_status !== 'failed'));
  let discarded = 0, resumable = 0;
  for (const f of [...notResumed, ...stuck.filter((f) => f.tg_upload_status === 'failed')]) {
    const tp = f.temp_file_path;
    const inResumable = tp && path.resolve(path.dirname(tp)) === path.resolve(RESUMABLE_DIR);
    const session = inResumable ? await readSession(path.basename(tp!, '.part')) : null;
    if (session && (await receivedBytes(session.id)) === session.size) {
      session.state = 'open'; delete session.result; delete session.slug;
      await writeSession(session).catch(() => {});
      await Promise.allSettled([UserFile.deleteMany({ slug: f.slug }), FileChunk.deleteMany({ file_slug: f.slug }), File.deleteOne({ slug: f.slug })]);
      resumable++;
    } else {
      await discardFailedUpload(f.slug, tp, '', 'Interrupted by a server restart');
      discarded++;
    }
  }
  return { discarded, resumable, resumed: resumed.length };
}
