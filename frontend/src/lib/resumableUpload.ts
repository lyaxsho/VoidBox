/**
 * Resumable upload client (server side: backend/src/resumableUpload.ts).
 * The file goes up in CHUNK_BYTES pieces into a server session. A dropped connection, a pause or a
 * page reload costs only the bytes in flight: the next try asks the server how much it holds and
 * continues from there. The session id is remembered per file (name + size + lastModified) in
 * localStorage, so after a reload, picking or dropping the same file again resumes it.
 */
import { onLeaveAccount, savedUser } from './account';
import { BASE_URL, type UploadResponse } from './api';
import type { EncryptedSource } from './vault/crypto';

const CHUNK_BYTES = 8 * 1024 * 1024;
const STORE_KEY = 'vb-resumable-v1';
const KEEP_MS = 24 * 60 * 60 * 1000; // the server expires untouched sessions after 24 h
/** Failed chunk attempts in a row (while online) before the row shows "Connection lost". */
const MAX_FAILURES = 8;
/** A chunk request with no progress for this long is treated as a dead connection. */
const STALL_MS = 45_000;

interface Saved { id: string; userId?: string; name: string; size: number; savedAt: number; /** The server has every byte; only storing it is left. */ received?: boolean }

type FileKey = Pick<File, 'name' | 'size' | 'lastModified'>;
const fingerprint = (file: FileKey) => `${file.name}|${file.size}|${file.lastModified}`;

/** Encrypted uploads: their key is gone after a reload, so their session is remembered only in this tab. */
const tabOnly = new Map<string, Saved>();
onLeaveAccount(() => tabOnly.clear());
/** Only what the signed-in account started: another one's unfinished upload is neither continued nor forgotten. */
const mine = (s?: Saved) => (s && s.userId === savedUser()?.id ? s : undefined);
const savedFor = (file: FileKey) => mine(tabOnly.get(fingerprint(file))) ?? mine(readAll()[fingerprint(file)]);

function readAll(): Record<string, Saved> {
  try {
    const all = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Record<string, Saved>;
    const now = Date.now();
    for (const k of Object.keys(all)) if (!all[k]?.id || now - all[k].savedAt > KEEP_MS) delete all[k];
    return all;
  } catch {
    return {};
  }
}
function writeAll(all: Record<string, Saved>) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch { /* storage full or blocked: resume just won't survive a reload */ }
}
function remember(file: FileKey, id: string, userId?: string) {
  if ('read' in file) { tabOnly.set(fingerprint(file), { id, userId, name: file.name, size: file.size, savedAt: Date.now() }); return; }
  const all = readAll();
  all[fingerprint(file)] = { id, userId, name: file.name, size: file.size, savedAt: Date.now() };
  writeAll(all);
}
/** Forget the session for this file (it is stored, removed, or gone on the server). */
export function forgetResumable(file: FileKey) {
  if (tabOnly.delete(fingerprint(file))) return;
  const all = readAll();
  if (mine(all[fingerprint(file)])) { delete all[fingerprint(file)]; writeAll(all); }
}
/** Nothing left to send for this file. Its session stays, so Retry can still finish from the server's copy. */
export function markReceived(file: FileKey): void {
  const all = readAll();
  const s = mine(all[fingerprint(file)]);
  if (s) { s.received = true; writeAll(all); }
}

/** Unfinished uploads saved on this device for this account (to tell the user they can resume them). */
export function unfinishedUploads(userId?: string): Saved[] {
  return Object.values(readAll()).filter((s) => !s.received).filter((s) => !!userId && s.userId === userId);
}

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('voidbox_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function httpError(status: number, body: any, fallback: string): Error {
  const err: any = new Error(body?.error || fallback);
  err.status = status;
  if (body?.code) err.code = body.code;
  if (typeof body?.offset === 'number') err.offset = body.offset;
  return err;
}

function abortError(signal?: AbortSignal): Error {
  const err: any = new Error('Upload cancelled');
  err.isAbort = true;
  err.reason = signal?.reason;
  return err;
}

async function jsonFetch(url: string, init: RequestInit, signal?: AbortSignal): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (e: any) {
    if (signal?.aborted) throw abortError(signal);
    const err: any = new Error('Upload failed: Network error');
    err.isNetworkError = true;
    throw err;
  }
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw httpError(res.status, body, `Upload failed: ${res.status}`);
  return body;
}

/** Errors worth another try after a pause: the connection, a server hiccup, a rate limit. */
function isTransient(err: any): boolean {
  if (err?.isAbort) return false;
  if (err?.isNetworkError) return true;
  const s = err?.status;
  // 422 = the chunk arrived damaged (failed its SHA-256 check): the server dropped it, send it again.
  return s === 408 || s === 422 || s === 429 || (typeof s === 'number' && s >= 500 && s !== 501 && s !== 507);
}

/** SHA-256 (hex) of a chunk, so the server can check the bytes it got. Null where WebCrypto is missing. */
async function chunkSha256(blob: Blob): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return null;
    const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(abortError(signal)); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Resolves when the browser says it is online again (immediately if it already is). */
function whenOnline(signal?: AbortSignal): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => { window.removeEventListener('online', done); signal?.removeEventListener('abort', onAbort); resolve(); };
    const onAbort = () => { window.removeEventListener('online', done); reject(abortError(signal)); };
    window.addEventListener('online', done);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** PUT one chunk at `offset`; reports absolute bytes on the server side of the wire. Resolves with the new offset. `onSent`: its last byte has left. */
function putChunk(id: string, offset: number, blob: Blob, onBytes: (n: number) => void, signal?: AbortSignal, sha256?: string | null, onSent?: () => void): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const xhr = new XMLHttpRequest();
    let stall: ReturnType<typeof setTimeout>;
    const network = (msg: string) => { const e: any = new Error(msg); e.isNetworkError = true; return e; };
    const arm = () => { clearTimeout(stall); stall = setTimeout(() => { xhr.abort(); finish(network('Upload failed: connection stalled')); }, STALL_MS); };
    let settled = false;
    const onAbort = () => { xhr.abort(); finish(abortError(signal)); };
    const finish = (err: Error | null, value?: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(stall);
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err); else resolve(value!);
    };
    xhr.upload.onprogress = (e) => { if (settled) return; arm(); onBytes(offset + e.loaded); };
    xhr.upload.onload = () => { if (!settled) onSent?.(); };
    xhr.onload = () => {
      let body: any = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && typeof body?.offset === 'number') finish(null, body.offset);
      else finish(httpError(xhr.status, body, `Upload failed: ${xhr.status}`));
    };
    xhr.onerror = () => finish(network('Upload failed: Network error'));
    xhr.onabort = () => finish(signal?.aborted ? abortError(signal) : network('Upload failed: Network error'));
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.open('PUT', `${BASE_URL}/upload/resumable/${encodeURIComponent(id)}?offset=${offset}`);
    for (const [k, v] of Object.entries(authHeaders())) xhr.setRequestHeader(k, v);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    if (sha256) xhr.setRequestHeader('X-Chunk-SHA256', sha256);
    arm();
    xhr.send(blob);
  });
}

export interface ResumableOptions {
  /** The same form fields POST /upload takes (upload_id, access, expiry_at, folder, notes, thumbnail...). */
  fields: Record<string, string | undefined>;
  userId?: string;
  signal?: AbortSignal;
  /** Bytes the server already had when this attempt started (a resume starts above 0). */
  onStart?: (offset: number) => void;
  onProgress?: (loaded: number, total: number) => void;
  /** Waiting for the network to come back, or retrying after an error. Called with null once bytes flow again. */
  onWaiting?: (reason: string | null) => void;
}

/** What a row says while the server has no room for its file. */
export const WAITING_FOR_SPACE = 'Waiting for space';
/** Refusals that end by themselves: no room on the server, too much of this account's own on its way, too many requests. */
const waitsFor = (err?: { code?: string }): string | null => (err?.code === 'no_space' || err?.code === 'too_much_waiting' ? WAITING_FOR_SPACE : err?.code === 'slow_down' ? 'Reconnecting' : null);
/** Between two looks. Not all at the same moment. */
const SPACE_RETRY_MS = 15_000;
/** After this long the row says why it could not go, and Retry starts over. The same as for links. */
const SPACE_WAIT_MS = 24 * 60 * 60_000;

/** Thrown when the server has no resumable endpoint (older backend): use the single-request upload. */
export class ResumableUnsupported extends Error {}

/**
 * Upload `file` through a resumable session. Resolves with POST /upload's answer once the server has
 * every byte and handed the file to storage. Abort with signal.abort('pause') to pause: the session
 * stays, and calling this again for the same file continues it.
 */
export async function uploadResumable(file: File | EncryptedSource, opts: ResumableOptions): Promise<UploadResponse> {
  const { signal } = opts;
  const saved = savedFor(file);
  const from = Date.now();
  let init: any, waited = false;
  while (!init) {
    try {
      init = await jsonFetch(`${BASE_URL}/upload/resumable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ name: file.name, size: file.size, mimetype: file.type || 'application/octet-stream', lastModified: file.lastModified, session_id: saved?.id }),
      }, signal);
    } catch (err: any) {
      if (err?.status === 404 || err?.status === 405) throw new ResumableUnsupported('resumable upload not available');
      // Once it waits, a lost connection must not end the wait.
      const reason = waitsFor(err) ?? (waited && isTransient(err) ? 'Reconnecting' : null);
      if (!reason || Date.now() - from >= SPACE_WAIT_MS) throw err;
      waited = true;
      opts.onWaiting?.(reason);
      await sleep(SPACE_RETRY_MS + Math.random() * 5000, signal);
    }
  }
  if (waited) opts.onWaiting?.(null);
  const id: string = init.id;
  remember(file, id, opts.userId);
  if (init.state === 'stored' && init.result) return init.result as UploadResponse;

  let offset: number = init.offset ?? 0;
  opts.onStart?.(offset);
  opts.onProgress?.(offset, file.size);
  const chunkBytes = Math.max(256 * 1024, Math.min(Number(init.chunkBytes) || CHUNK_BYTES, 64 * 1024 * 1024));
  let failures = 0;

  const recover = async (err: any) => {
    if (err?.isAbort) throw err;
    if (err?.status === 404) { forgetResumable(file); throw err; } // session expired: a retry starts a new one
    if (err?.status === 409 && typeof err.offset === 'number') {
      // The server holds a different offset (part of a lost chunk arrived) or is still closing the last request.
      offset = err.offset;
      if (++failures > MAX_FAILURES * 4) throw err;
      return sleep(300, signal);
    }
    if (!isTransient(err)) throw err;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      opts.onWaiting?.('Waiting for connection');
      await whenOnline(signal);
    } else {
      failures++;
      if (failures > MAX_FAILURES) throw err;
      opts.onWaiting?.('Reconnecting');
      await sleep(Math.min(30_000, 1000 * 2 ** (failures - 1)) + Math.random() * 400, signal);
    }
    // Ask how much really arrived: part of the failed chunk may be on disk already.
    try {
      const s = await jsonFetch(`${BASE_URL}/upload/resumable/${encodeURIComponent(id)}`, { headers: authHeaders() }, signal);
      if (typeof s?.offset === 'number') offset = s.offset;
    } catch (e: any) {
      if (e?.isAbort || e?.status === 404) return recover(e);
      // Still unreachable: the next PUT fails again and comes back here.
    }
  };

  // The line is never left idle: the next chunk is read and hashed while this one goes out, and where the
  // server takes it (init.overlap) it leaves right behind the last byte, not after the answer has come back.
  const prepare = async (at: number) => {
    const end = Math.min(file.size, at + chunkBytes);
    const blob = 'read' in file ? await file.read(at, end) : file.slice(at, end);
    return { at, end, blob, sha256: await chunkSha256(blob) };
  };
  type Chunk = Awaited<ReturnType<typeof prepare>>;
  const send = (c: Chunk) => {
    const own = new AbortController(), stop = () => own.abort(signal?.reason);
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });
    let left = () => {};
    const sent = new Promise<void>((r) => { left = r; });
    const done = putChunk(id, c.at, c.blob, (n) => { opts.onProgress?.(n, file.size); }, own.signal, c.sha256, left)
      .finally(() => signal?.removeEventListener('abort', stop));
    done.catch(() => {}); // it is awaited below, unless the chunk before it failed first
    return { at: c.at, end: c.end, sent, done, stop };
  };
  type Flight = ReturnType<typeof send>;
  let ready = null as { at: number; chunk: Promise<Chunk> } | null;
  let flying = null as Flight | null;
  while (offset < file.size) {
    let now = null as Flight | null, after = null as Flight | null;
    try {
      now = flying?.at === offset ? flying : send(await (ready?.at === offset ? ready.chunk : prepare(offset)));
      flying = null;
      if (now.end < file.size) {
        ready = { at: now.end, chunk: prepare(now.end) };
        ready.chunk.catch(() => {});
        if (init.overlap) {
          await Promise.race([now.sent, now.done]);
          after = send(await ready.chunk);
        }
      } else ready = null;
      const next = await now.done;
      if (failures || next > offset) opts.onWaiting?.(null);
      failures = 0;
      offset = next;
      if (!after) opts.onProgress?.(offset, file.size); // else the next chunk already reports more
      if (after?.at === offset) flying = after; else after?.stop();
    } catch (err) {
      now?.stop(); after?.stop();
      ready = null; // read it again: a file that changed or can't be read says so now
      await recover(err);
    }
  }

  // Every byte is on the server: hand it to storage. Asking again is safe (the server answers the first result).
  const form = new FormData();
  for (const [k, v] of Object.entries(opts.fields)) if (v !== undefined && v !== '') form.append(k, v);
  for (;;) {
    try {
      const result = await jsonFetch(`${BASE_URL}/upload/resumable/${encodeURIComponent(id)}/complete`, { method: 'POST', headers: authHeaders(), body: form }, signal);
      opts.onWaiting?.(null);
      return result as UploadResponse;
    } catch (err: any) {
      if (err?.status === 409 && typeof err.offset === 'number' && err.offset < file.size) {
        // The server is missing bytes (should not happen): send the rest, then complete.
        return uploadResumable(file, opts);
      }
      await recover(err);
    }
  }
}

/** What the server really holds of an unfinished file. Null when this device knows no session, or can't ask now. */
export async function serverHolds(file: FileKey): Promise<{ offset: number; result?: UploadResponse & { bg_upload_id?: string } } | null> {
  const saved = savedFor(file);
  if (!saved) return null;
  try {
    const s = await jsonFetch(`${BASE_URL}/upload/resumable/${encodeURIComponent(saved.id)}`, { headers: authHeaders() });
    return { offset: s.offset, result: s.state === 'stored' ? s.result : undefined };
  } catch (err: any) {
    if (err?.status !== 404) return null;
    forgetResumable(file);
    return { offset: 0 };
  }
}

/** Remove: stop keeping this file's bytes on the server. */
export async function discardResumable(file: FileKey): Promise<void> {
  const saved = savedFor(file);
  forgetResumable(file);
  if (!saved) return;
  await fetch(`${BASE_URL}/upload/resumable/${encodeURIComponent(saved.id)}`, { method: 'DELETE', headers: authHeaders() }).catch(() => {});
}
