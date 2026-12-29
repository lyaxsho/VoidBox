/**
 * Upload from a link. The server downloads the file (remoteFetch.ts) into the temp dir and hands it to
 * handleUpload, so storage, progress and failures are the same as for a normal upload.
 *   POST   /upload/url       {url, upload_id?, access?, expiry_at?, folder_id?, notes?} -> 202 job
 *   GET    /upload/url       this account's jobs, newest last
 *   DELETE /upload/url/:id   stop it, or forget a finished one
 * Jobs live in memory: a restart ends a running fetch and the app offers Retry.
 */
import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs/promises';
import rateLimit from './rateStore.js';
import { callerKey, extractAuth, sameLogin, signToken, type JwtPayload } from './jwtAuth.js';
import { stillAllowed } from './apiTokens.js';
import { fetchRemote, parseRemoteUrl, RemoteFetchError } from './remoteFetch.js';
import { PLAIN_IN_VAULT } from './vault.js';
import { resolveFolderTarget } from './folders.js';
import { handleUpload, resolveSecureMode, uploadMaxBytes, TELEGRAM_RECONNECT } from './routes.js';
import { hasRoomToPark, pausedShare } from './telegramPush.js';
import { transferPollLimiter } from './downloadProgress.js';
import { UPLOAD_TEMP_DIR } from './resumableUpload.js';
import { claimIsFile, claimSpace, NO_ROOM, releaseSpace } from './diskSpace.js';
import { REMOTE } from './limits.js';
import { LOCAL_DEV } from './mode.js';

interface Job {
  id: string; userId: string; url: string; host: string;
  state: 'waiting' | 'fetching' | 'stored' | 'failed';
  name: string; received: number; total: number | null;
  uploadId: string; slug?: string; error?: string; code?: string;
  createdAt: number; endedAt?: number;
  /** No room on the disk: how much it needs, and when to look again. */
  space?: { bytes: number; since: number; again: number };
  auth: JwtPayload; fields: Record<string, string>; ip: string; abort: AbortController;
}
const jobs = new Map<string, Job>();

const view = (j: Job) => ({
  id: j.id, url: j.url, host: j.host, state: j.state, name: j.name, received: j.received, total: j.total,
  upload_id: j.uploadId, slug: j.slug, error: j.error, code: j.code, created_at: new Date(j.createdAt).toISOString(),
  ...(j.state === 'waiting' && j.space && { waiting_for: 'space' }),
});

function pump(): void {
  const running = [...jobs.values()].filter((j) => j.state === 'fetching');
  let total = running.length;
  for (const j of jobs.values()) {
    if (total >= REMOTE.running) return;
    if (j.state !== 'waiting' || (j.space && j.space.again > Date.now()) || running.filter((r) => r.userId === j.userId).length >= REMOTE.perUser) continue;
    j.state = 'fetching'; running.push(j); total++;
    void run(j).finally(pump);
  }
}

const NO_SPACE = new Set([NO_ROOM.user.body.code, NO_ROOM.server.body.code]);

async function run(j: Job): Promise<void> {
  const dest = path.join(UPLOAD_TEMP_DIR, `url-${j.id}.part`);
  let claimed = 0, mode = 'unknown';
  try {
    await fs.mkdir(UPLOAD_TEMP_DIR, { recursive: true });
    // Links wait in line: what they were sent with may have ended since.
    const ended = async () => { if (!await stillAllowed(j.auth)) throw new RemoteFetchError('account', 'Sign in again to upload.'); };
    await ended();
    // A fresh token: the file may take longer than the caller's token lives. It ends with the same login.
    const { iat: _iat, exp: _exp, ...payload } = j.auth;
    const req: any = { headers: { authorization: `Bearer ${signToken({ ...payload, ...sameLogin(j.auth) })}` }, ip: j.ip, query: {}, body: { ...j.fields, upload_id: j.uploadId }, socket: {} };
    const who = await resolveSecureMode(req);
    if (!who) throw new RemoteFetchError('account', 'Sign in again to upload.');
    mode = who.secure ? 'secure' : 'standard';
    const max = uploadMaxBytes(who.secure), share = who.secure ? pausedShare(who.user as any) : undefined;
    const claim = async (bytes: number) => {
      claimed = bytes;
      const no = await claimSpace(dest, j.userId, bytes, { file: dest, share });
      if (no === 'user' && share) throw new RemoteFetchError(TELEGRAM_RECONNECT.code, TELEGRAM_RECONNECT.error);
      if (no) throw new RemoteFetchError(NO_ROOM[no].body.code, NO_ROOM[no].body.error);
    };
    await fs.writeFile(dest, '');
    // It waited for room: the site is asked again only when there is some.
    if (j.space) await claim(j.space.bytes);
    const got = await fetchRemote(j.url, dest, {
      maxBytes: max, signal: j.abort.signal,
      onStart: async ({ name, total }) => {
        j.name = name; j.total = total;
        await claim(total ?? Math.min(max, Math.max(claimed, REMOTE.firstClaim)));
        if (who.secure && !(await hasRoomToPark(who.user, total ?? 0))) throw new RemoteFetchError(TELEGRAM_RECONNECT.code, TELEGRAM_RECONNECT.error);
      },
      onBytes: (n) => { j.received = n; if (n > claimed) return claim(Math.min(max, Math.max(n, claimed * 2))); },
      minBytesPerSecond: REMOTE.minBytesPerSecond, graceMs: REMOTE.graceMs,
    });
    claimIsFile(dest, dest);
    await ended();
    j.received = j.total = got.size;
    let status = 200, body: any = null;
    const res: any = {
      headersSent: false,
      status(s: number) { status = s; return res; },
      json(b: any) { body = b; res.headersSent = true; return res; },
    };
    req.files = { file: { name: got.name, size: got.size, mimetype: got.mimetype, tempFilePath: dest, data: Buffer.alloc(0) } };
    await handleUpload(req as Request, res as Response);
    if (status >= 300 || !body?.slug) throw new RemoteFetchError(body?.code ?? 'storage', body?.error ?? 'Could not store the file.');
    j.slug = body.slug;
    j.state = 'stored';
    console.log(`[url-upload] ${j.id} handed to storage | slug=${j.slug} | size=${got.size}`);
  } catch (err: any) {
    releaseSpace(dest);
    await fs.unlink(dest).catch(() => {});
    const now = Date.now(), since = j.space?.since ?? now;
    // Room comes back as others finish. Nothing is kept meanwhile: half a file would take the room somebody else waits for.
    if (err instanceof RemoteFetchError && NO_SPACE.has(err.code) && now - since < REMOTE.spaceWaitMs && !j.abort.signal.aborted) {
      j.space = { bytes: claimed || j.total || REMOTE.firstClaim, since, again: now + REMOTE.spaceRetryMs };
      j.state = 'waiting'; j.received = 0;
      setTimeout(pump, REMOTE.spaceRetryMs + 5).unref();
      return;
    }
    j.state = 'failed';
    j.code = err instanceof RemoteFetchError ? err.code : 'unknown';
    j.error = err instanceof RemoteFetchError ? err.message : 'Could not get that file. Try again.';
    // Never the link or the name: the log is not the place for what people upload.
    if (j.code !== 'cancelled') console.error(`[url-upload] failed: ${j.code} ${err instanceof RemoteFetchError ? err.detail : `${err?.name} ${err?.code ?? ''} ${String(err?.stack).split('\n').find((l) => /^\s+at /.test(l))?.trim() ?? ''}`} | mode=${mode} | after ${j.received} of ${j.total ?? 'unknown'} bytes`);
  }
  j.endedAt = Date.now();
  // A finished job is only a line in the list: let go of what it was given.
  j.auth = { id: j.userId } as JwtPayload; j.fields = {}; j.ip = '';
  tidy();
}

/** Forget old finished jobs, and the oldest ones of somebody with many. */
function tidy(now = Date.now()): void {
  const kept = new Map<string, number>();
  for (const j of [...jobs.values()].filter((x) => x.endedAt).sort((a, b) => b.endedAt! - a.endedAt!)) {
    const n = (kept.get(j.userId) ?? 0) + 1;
    kept.set(j.userId, n);
    if (n > REMOTE.finishedPerUser || now - j.endedAt! > REMOTE.keepFinishedMs) jobs.delete(j.id);
  }
}
setInterval(() => tidy(), 10 * 60_000).unref();

const limiter = rateLimit('remoteUpload.limiter', { windowMs: 60_000, max: LOCAL_DEV ? 5000 : 20, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many links at once. Wait a minute and try again.', code: 'slow_down' } });
const router = Router();

router.post('/upload/url', limiter, async (req: Request, res: Response) => {
  const auth = extractAuth(req);
  const who = auth && await resolveSecureMode(req);
  if (!auth || !who) return res.status(401).json({ error: 'Authentication required' });
  if ((who.user as any).secure_upload_enabled && !who.secure) {
    return res.status(400).json({ error: 'Telegram session missing. Please re-link Telegram to use Secure Upload.', code: 'telegram_link_required' });
  }
  const b = req.body ?? {};
  let url: URL;
  try { url = parseRemoteUrl(b.url); } catch (err: any) { return res.status(400).json({ error: err.message, code: err.code }); }
  if (url.href.length > 4000) return res.status(400).json({ error: 'That link is too long.', code: 'bad_link' });
  const fields: Record<string, string> = {};
  for (const k of ['access', 'expiry_at', 'folder_id', 'notes']) if (typeof b[k] === 'string' && b[k]) fields[k] = b[k].slice(0, 5000);
  const target = await resolveFolderTarget(String(auth.id), { folder_id: fields.folder_id ?? null });
  if (target.ok && target.encrypted) return res.status(400).json(PLAIN_IN_VAULT);
  const unfinished = [...jobs.values()].filter((j) => !j.endedAt);
  if (unfinished.filter((j) => j.userId === String(auth.id)).length >= REMOTE.waitingPerUser || unfinished.filter((j) => !j.space).length >= REMOTE.waiting) {
    return res.status(429).json({ error: 'Too many links are waiting. Let some finish first.' });
  }
  const job: Job = {
    id: crypto.randomUUID(), userId: String(auth.id), url: url.href, host: url.hostname, state: 'waiting',
    name: decodeName(url), received: 0, total: null,
    uploadId: typeof b.upload_id === 'string' && /^[\w-]{8,64}$/.test(b.upload_id) ? b.upload_id : crypto.randomUUID(),
    createdAt: Date.now(), auth, fields, ip: String(req.ip ?? ''), abort: new AbortController(),
  };
  jobs.set(job.id, job);
  pump();
  res.status(202).json(view(job));
});

function decodeName(url: URL): string {
  const last = url.pathname.split('/').filter(Boolean).pop();
  try { return last ? decodeURIComponent(last).slice(0, 200) : url.hostname; } catch { return last ?? url.hostname; }
}

router.get('/upload/url', transferPollLimiter, (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  res.json({ jobs: [...jobs.values()].filter((j) => j.userId === String(auth.id)).map(view) });
});

router.delete('/upload/url/:id', (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  const j = jobs.get(req.params.id);
  if (!j || j.userId !== String(auth.id)) return res.status(404).json({ error: 'That upload is gone already.' });
  j.abort.abort();
  jobs.delete(j.id);
  res.status(204).end();
});

export default router;
