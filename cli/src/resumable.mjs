// Resumable upload client. Protocol: backend/src/resumableUpload.ts (same as frontend/src/lib/resumableUpload.ts).
// Chunks are read from disk one at a time, so an 8 GB file never sits in memory.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { configDir, readJson, writeJson } from './config.mjs';
import { CliError } from './output.mjs';
import { httpError, readJsonBody } from './api.mjs';

const MAX_FAILURES = 8;
const DEFAULT_CHUNK = 8 * 1024 * 1024;
const KEEP_MS = 24 * 60 * 60 * 1000; // the server drops untouched sessions after 24 h
const CHUNK_TIMEOUT_MS = 120_000;
/** How often the server may say at the end that something is missing before we stop believing it. */
const MAX_ROUNDS = 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retryBase = () => Number(process.env.VOIDBOX_RETRY_BASE_MS) || 1000;

const sessionsFile = () => path.join(configDir(), 'sessions.json');
const fingerprint = (abs, st) => `${abs}|${st.size}|${Math.floor(st.mtimeMs)}`;
function loadSessions() {
  const all = readJson(sessionsFile(), {});
  const now = Date.now();
  for (const k of Object.keys(all)) if (!all[k]?.id || now - all[k].savedAt > KEEP_MS) delete all[k];
  return all;
}
function setSession(key, id) {
  const all = loadSessions();
  if (id) all[key] = { id, savedAt: Date.now() }; else delete all[key];
  try { writeJson(sessionsFile(), all); } catch { /* resume just won't survive a restart */ }
}

/** Transient: network, 408, 422 (damaged chunk, resend), 429, 5xx except 501/507. */
function transient(err) {
  if (err.network) return true;
  const s = err.status;
  return s === 408 || s === 422 || s === 429 || (s >= 500 && s !== 501 && s !== 507);
}

/**
 * Upload one file. fields = the multipart fields of /complete (upload_id, access, folder, expiry_days, notes).
 * Resolves with POST /upload's answer ({slug, storage_mode, bg_upload, file}).
 */
export async function uploadResumable(api, filePath, fields, { onProgress, onResume, round = 1 } = {}) {
  const abs = path.resolve(filePath);
  const st = await fs.stat(abs);
  const key = fingerprint(abs, st);
  const size = st.size;
  const name = path.basename(abs);

  const init = await api.json('/upload/resumable', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, size, mimetype: 'application/octet-stream', lastModified: Math.floor(st.mtimeMs), session_id: loadSessions()[key]?.id }),
  });
  const id = init.id;
  setSession(key, id);
  if (init.state === 'stored' && init.result) { setSession(key, null); return init.result; }

  const confused = (what) => new CliError('bad_answer', `The server ${what} for ${name}`, { hint: 'try again later' });
  /** Where the server says it is: only a place inside the file. */
  const place = (v) => { if (!Number.isSafeInteger(v) || v < 0 || v > size) throw confused('named an impossible position'); return v; };
  let offset = place(init.offset ?? 0);
  if (offset > 0) onResume?.(offset);
  onProgress?.(offset, size);
  const chunkBytes = Math.max(1, Math.min(Number(init.chunkBytes) || DEFAULT_CHUNK, 64 * 1024 * 1024));
  const session = `/upload/resumable/${encodeURIComponent(id)}`;
  let failures = 0;

  /** Decide what to do after a failed request: wait and go on, or give up. */
  const recover = async (err) => {
    if (!(err instanceof CliError)) throw err;
    if (err.status === 404) { setSession(key, null); throw err; } // session expired: next run starts a new one
    if (err.status === 409 && typeof err.body?.offset === 'number') {
      offset = place(err.body.offset);
      if (++failures > MAX_FAILURES * 4) throw err;
      return sleep(300);
    }
    if (!transient(err) || ++failures > MAX_FAILURES) throw err;
    await sleep(Math.min(30_000, retryBase() * 2 ** (failures - 1)) + Math.random() * retryBase() * 0.4);
    try { // ask how much really arrived
      const s = await api.json(session);
      if (typeof s?.offset === 'number') offset = place(s.offset);
    } catch (e) { if (e.status === 404) return recover(e); }
  };

  const fh = await fs.open(abs, 'r');
  try {
    const buf = Buffer.allocUnsafe(Math.min(chunkBytes, Math.max(size, 1)));
    let sent = 0; // going back is normal after a bad connection, but not without end
    while (offset < size) {
      try {
        const want = Math.min(chunkBytes, size - offset);
        const { bytesRead } = await fh.read(buf, 0, want, offset);
        if (bytesRead !== want) throw new CliError('source_changed', `${name} changed while uploading`, { hint: 'run again' });
        if ((sent += bytesRead) > 3 * size + (MAX_FAILURES * 4) * chunkBytes) throw confused('kept asking for the same bytes');
        const chunk = buf.subarray(0, bytesRead);
        const sha = crypto.createHash('sha256').update(chunk).digest('hex');
        const res = await api.raw(`${session}?offset=${offset}`, {
          method: 'PUT', body: chunk, timeout: CHUNK_TIMEOUT_MS,
          headers: { 'Content-Type': 'application/octet-stream', 'X-Chunk-SHA256': sha },
        });
        const body = await readJsonBody(res).catch(() => null);
        if (!res.ok) throw httpError(res.status, body);
        failures = 0;
        offset = typeof body?.offset === 'number' ? place(body.offset) : offset + bytesRead;
        onProgress?.(offset, size);
      } catch (err) { await recover(err); }
    }
  } finally { await fh.close(); }

  for (;;) { // asking again is safe: the server repeats the first answer
    try {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') form.append(k, String(v));
      const result = await api.json(`${session}/complete`, { method: 'POST', body: form });
      setSession(key, null);
      return result;
    } catch (err) {
      if (err.status === 409 && typeof err.body?.offset === 'number' && err.body.offset < size) {
        if (round >= MAX_ROUNDS) throw confused('kept losing data');
        return uploadResumable(api, filePath, fields, { onProgress, onResume, round: round + 1 });
      }
      await recover(err);
    }
  }
}
