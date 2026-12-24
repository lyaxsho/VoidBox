/**
 * uploadIntegrity.ts — pure helpers for the Telegram push (no DB, no network), so they can be tested.
 *
 * Methods ported from TDrive (MIT, github.com/jeetrex17/TDrive):
 *  - hash the whole file and every part in one ordered pass before sending (hashUploadPlan);
 *  - a deterministic Telegram random_id per (job, step), so a retried send is deduplicated by
 *    Telegram instead of posting the file twice (StableRandomID);
 *  - self-describing captions, so the Telegram channel alone says which drop/part a message is.
 * Error kinds follow Telegram-Drive's categorised transfer errors (methods only).
 */
import crypto from 'crypto';
import fsSync from 'fs';

export interface PartRange { offset: number; size: number }
export interface PlannedPart extends PartRange { sha256: string }

/**
 * One sequential read of the file: SHA-256 of the whole file and of each part. Also checks the file
 * is exactly `size` bytes, so a truncated temp file is caught before anything is sent.
 */
export async function hashUploadPlan(filePath: string, size: number, parts: PartRange[]): Promise<{ sha256: string; parts: PlannedPart[] }> {
  const whole = crypto.createHash('sha256');
  const out: PlannedPart[] = [];
  let partIdx = 0;
  let partHash = crypto.createHash('sha256');
  let partLeft = parts[0]?.size ?? 0;
  let read = 0;
  const closePart = () => {
    out.push({ ...parts[partIdx], sha256: partHash.digest('hex') });
    partIdx++;
    partHash = crypto.createHash('sha256');
    partLeft = parts[partIdx]?.size ?? 0;
  };
  // Zero-size parts (an empty file) close straight away.
  while (partIdx < parts.length && partLeft === 0) closePart();

  for await (const chunk of fsSync.createReadStream(filePath, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
    read += chunk.length;
    whole.update(chunk);
    let pos = 0;
    while (pos < chunk.length) {
      if (partIdx >= parts.length) throw new IntegrityError('File is larger than its upload plan.');
      const take = Math.min(partLeft, chunk.length - pos);
      partHash.update(chunk.subarray(pos, pos + take));
      pos += take;
      partLeft -= take;
      while (partIdx < parts.length && partLeft === 0) closePart();
    }
  }
  if (read !== size || partIdx !== parts.length) {
    throw new IntegrityError(`Stored file is ${read} bytes, expected ${size}.`);
  }
  return { sha256: whole.digest('hex'), parts: out };
}

/** SHA-256 of one byte range (used to re-check a single part). */
export async function hashRange(filePath: string, offset: number, size: number): Promise<string> {
  const h = crypto.createHash('sha256');
  if (size === 0) return h.digest('hex');
  for await (const chunk of fsSync.createReadStream(filePath, { start: offset, end: offset + size - 1, highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
    h.update(chunk);
  }
  return h.digest('hex');
}

/**
 * Telegram's random_id for one send: the first 8 bytes of SHA-256("vb.rid.v1\0" + job + "\0" + step),
 * as a positive signed 64-bit integer. Same job + step → same id, so Telegram rejects a second copy
 * (RANDOM_ID_DUPLICATE) instead of posting it. `job` must be unique per upload: we use the drop slug.
 */
export function stableRandomId(job: string, step: string): bigint {
  const d = crypto.createHash('sha256').update(`vb.rid.v1\0${job}\0${step}`).digest();
  const v = d.readBigUInt64BE(0) & 0x7fffffffffffffffn;
  return v === 0n ? 1n : v;
}

/**
 * Caption written on every stored message: `vb1|s=<slug>|p=<i>/<n>|sz=<part bytes>|h=<part sha256>|fs=<file bytes>|fh=<file sha256>[|k=<proof>][|n=<name>]`.
 * The name (base64url) is only written to the user's own channel (Secure), never to the shared bot channel.
 * The proof (captionProof.ts) goes with the name.
 * Telegram captions are capped at 1024 characters; the name is shortened to fit.
 */
export const CAPTION_MAX = 1024;
export function buildCaption(f: {
  slug: string; index: number; total: number; partSize: number; partSha256: string;
  fileSize: number; fileSha256: string; name?: string; proof?: string;
}): string {
  const base = `vb1|s=${f.slug}|p=${f.index}/${f.total}|sz=${f.partSize}|h=${f.partSha256}|fs=${f.fileSize}|fh=${f.fileSha256}${f.proof ? `|k=${f.proof}` : ''}`;
  if (!f.name) return base;
  let name = f.name;
  let enc = Buffer.from(name, 'utf8').toString('base64url');
  while (base.length + 3 + enc.length > CAPTION_MAX && name.length > 0) {
    name = Array.from(name).slice(0, -8).join('');
    enc = Buffer.from(name, 'utf8').toString('base64url');
  }
  return name ? `${base}|n=${enc}` : base;
}

export interface ParsedCaption {
  slug: string; index: number; total: number; partSize: number; partSha256: string;
  fileSize: number; fileSha256: string; name?: string; proof?: string;
}

/** Parse a vb1 caption; null for anything else (a file the user posted by hand, a text message...). */
export function parseCaption(caption: string | undefined | null): ParsedCaption | null {
  if (!caption || !caption.startsWith('vb1|')) return null;
  const kv = new Map<string, string>();
  for (const field of caption.split('|').slice(1)) {
    const eq = field.indexOf('=');
    if (eq > 0) kv.set(field.slice(0, eq), field.slice(eq + 1));
  }
  const p = /^(\d+)\/(\d+)$/.exec(kv.get('p') ?? '');
  const slug = kv.get('s');
  if (!slug || !p) return null;
  const n = kv.get('n');
  let name: string | undefined;
  if (n) { try { name = Buffer.from(n, 'base64url').toString('utf8'); } catch { name = undefined; } }
  return {
    slug, index: Number(p[1]), total: Number(p[2]),
    partSize: Number(kv.get('sz') ?? NaN), partSha256: kv.get('h') ?? '',
    fileSize: Number(kv.get('fs') ?? NaN), fileSha256: kv.get('fh') ?? '', name, ...(kv.has('k') && { proof: kv.get('k') }),
  };
}

export interface SentPart { message_id: string; file_id: string; size: number }
/**
 * Which of an upload's parts are already in these channel messages. A message counts when its label names
 * this upload, this part and the part's exact hash, and the file in it has the right size.
 */
export function sentParts(messages: any[], job: string, total: number, wanted: { index: number; size: number; sha256?: string }[]): Map<number, SentPart> {
  const found = new Map<number, SentPart>();
  const byIndex = new Map(wanted.map((w) => [w.index, w]));
  for (const m of messages) {
    const c = parseCaption(m?.message);
    const w = c && c.slug === job && c.total === total ? byIndex.get(c.index) : undefined;
    const doc = m?.media?.document;
    if (!w || !doc || found.has(w.index) || !w.sha256 || c!.partSha256 !== w.sha256 || Number(doc.size) !== w.size) continue;
    found.set(w.index, { message_id: String(m.id), file_id: String(doc.id), size: w.size });
  }
  return found;
}

/** The file on disk no longer matches what was planned (truncated, changed, corrupted). */
export class IntegrityError extends Error {
  readonly kind = 'integrity';
  constructor(message: string) { super(message); this.name = 'IntegrityError'; }
}

export type UploadErrorKind =
  | 'network' | 'rate_limit' | 'telegram_rejected' | 'integrity'
  | 'storage_full' | 'source_gone' | 'auth' | 'channel_missing' | 'unknown';

/** Telegram ended this login: linking Telegram again fixes it. Missing rights in a channel ('auth' too) are not this. */
export function isLoginDead(err: unknown): boolean {
  const e = err as any;
  return /AUTH_KEY|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(String(e?.errorMessage ?? e?.message ?? e ?? ''));
}

/** Which bucket an error falls in, and whether trying again later can help. */
export function classifyUploadError(err: unknown): { kind: UploadErrorKind; retryable: boolean } {
  const e = err as any;
  if (e?.kind === 'integrity' || e instanceof IntegrityError) return { kind: 'integrity', retryable: false };
  const code = String(e?.code ?? '');
  const msg = String(e?.errorMessage ?? e?.message ?? e ?? '');
  // Telegram stored different bytes than we sent (message already deleted): send the part again.
  if (/REMOTE_HASH_MISMATCH|PART_NOT_SAVED/.test(msg)) return { kind: 'integrity', retryable: true };
  const status = Number(e?.response?.status ?? e?.status ?? 0);
  if (code === 'ENOSPC' || /ENOSPC|no space left/i.test(msg)) return { kind: 'storage_full', retryable: false };
  if (code === 'ENOENT' || /ENOENT/.test(msg)) return { kind: 'source_gone', retryable: false };
  if (status === 429 || /FLOOD_WAIT|FLOOD_PREMIUM_WAIT|SLOWMODE_WAIT|^FLOOD$|Too Many Requests|retry after/i.test(msg)) {
    return { kind: 'rate_limit', retryable: true };
  }
  // The storage channel is deleted, or this account is not in it. Not the same as a dead session, or as
  // being in the channel without the right to post (both 'auth' below). See channelRecovery.ts.
  if (/CHANNEL_INVALID|CHANNEL_PRIVATE/.test(msg)) return { kind: 'channel_missing', retryable: false };
  if (status === 401 || /AUTH_KEY|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED|CHAT_WRITE_FORBIDDEN|CHAT_ADMIN_REQUIRED|PEER_ID_INVALID|Unauthorized|bot was kicked|not enough rights/i.test(msg)) {
    return { kind: 'auth', retryable: false };
  }
  if (/ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up|network|timed? ?out|TIMEOUT|disconnect|Not connected|connection closed|RPC_CALL_FAIL|-500|502|503|504/i.test(msg + ' ' + code)
      || status >= 500) {
    return { kind: 'network', retryable: true };
  }
  if (status === 400 || status === 413 || /FILE_PARTS_INVALID|FILE_PART_.*_MISSING|MEDIA_EMPTY|MEDIA_INVALID|FILE_TOO_BIG|ENTITY_TOO_LARGE|Bad Request/i.test(msg)) {
    return { kind: 'telegram_rejected', retryable: false };
  }
  return { kind: 'unknown', retryable: true };
}
