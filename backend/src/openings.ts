/**
 * Who is in the middle of reading which file. A video player asks for a file in many pieces, so a piece can't
 * count as a download each time; but a piece, or a preview, can also be nearly the whole file. So one count
 * covers one reader for a few hours and for a limited number of bytes: enough to watch and to seek, or to go
 * on with a broken download. What goes past that is counted again.
 *
 * A reader is known by address and browser, and by a cookie where the caller asks for one (phones change
 * address). Kept in memory: after a restart the next piece starts, and counts, a new reading.
 */
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { READINGS } from './limits.js';
import { LOCAL_DEV } from './mode.js';
import { parseRangeHeader } from './telegram.js';

interface Reading { left: number; until: number; /** Begun by a preview: the Download button next to it comes free, once. */ mayDownload: boolean }
interface Ask { preview: boolean; piece: boolean; bytes: number }

const readings = new Map<string, Reading>();

/** What a request wants. A download from the first byte is a whole one, however it is asked for. */
function ask(req: Request, size: number): Ask {
  const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, size);
  const preview = req.query.preview === '1';
  return { preview, piece: !!range && (preview || range.start > 0), bytes: range ? range.end - range.start + 1 : size };
}
const cookieName = (key: string) => `vb_r_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
function names(req: Request, key: string): string[] {
  const browser = crypto.createHash('sha256').update(String(req.headers['user-agent'] ?? '')).digest('hex').slice(0, 16);
  const cookie = new RegExp(`(?:^|;\\s*)${cookieName(key)}=([\\w-]{22})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
  return [`${key} ${ipKeyGenerator(req.ip || 'anon')} ${browser}`, ...(cookie ? [`${key} ${cookie}`] : [])];
}
function current(req: Request, key: string): Reading | undefined {
  for (const n of names(req, key)) { const r = readings.get(n); if (r && r.until > Date.now()) return r; }
}
/** Take the bytes now, so requests at the same time can't share them, and give back what wasn't sent. */
function spend(r: Reading, { bytes, piece, preview }: Ask, res: Response) {
  r.left -= bytes;
  const socket = res.socket, before = socket?.bytesWritten ?? 0;
  res.once('close', () => {
    r.left += Math.max(0, bytes - Math.max(0, (socket?.bytesWritten ?? before + bytes) - before));
    if (res.statusCode >= 400 && !piece && !preview) r.mayDownload = true; // it got an error, not the file
  });
}

/** Whether this reader has something left of `key`. */
export const isReading = (req: Request, key: string) => { const r = current(req, key); return !!r && (r.left > 0 || r.mayDownload); };

/** Whether the whole file can still be fetched again without counting: it was begun by a preview, or got an error. */
export const hasFreeDownload = (req: Request, key: string) => !!current(req, key)?.mayDownload;

/** Bytes one count covers. `tight` is for links with a download limit: one copy, or watching with room to seek. */
const allowance = (size: number, watching: boolean, tight: boolean) =>
  !tight ? 3 * size + READINGS.spareBytes : (watching ? 2 * size : size) + Math.min(watching ? size : size / 4, READINGS.spareBytes);

/** Goes on with a reading that covers this request: with a 'piece' of it, or its one free 'download'. False: count it, then `begin`. */
export function goOn(req: Request, res: Response, key: string, size: number, tight = false): 'piece' | 'download' | false {
  const r = current(req, key), a = ask(req, size);
  if (!r) return false;
  if (a.piece ? r.left < a.bytes : a.preview || !r.mayDownload) return false;
  if (!a.piece) { r.mayDownload = false; r.left += allowance(size, false, tight); }
  spend(r, a, res);
  return a.piece ? 'piece' : 'download';
}

export function begin(req: Request, res: Response, key: string, size: number, { tight = false, cookiePath }: { tight?: boolean; cookiePath?: string } = {}): void {
  const a = ask(req, size), now = Date.now(), until = now + READINGS.ms;
  const more = allowance(size, a.preview, tight);
  const old = current(req, key);
  if (old) { old.left += more; old.until = until; old.mayDownload ||= a.preview; return spend(old, a, res); }
  const r: Reading = { left: more, until, mayDownload: a.preview };
  const all = names(req, key).slice(0, 1);
  if (cookiePath) {
    const id = crypto.randomBytes(16).toString('base64url');
    all.push(`${key} ${id}`);
    res.append('Set-Cookie', `${cookieName(key)}=${id}; Max-Age=${READINGS.ms / 1000}; Path=${cookiePath}; HttpOnly;${LOCAL_DEV ? ' SameSite=Lax' : ' Secure; SameSite=None'}`);
  }
  for (const n of all) readings.set(n, r);
  for (const [n, x] of readings) { if (readings.size <= READINGS.kept && x.until > now) break; readings.delete(n); }
  spend(r, a, res);
}

/** A download, for the counters: not a preview, and not a piece of something already going on. */
export const isDownload = (req: Request, going: ReturnType<typeof goOn>) => req.query.preview !== '1' && going !== 'piece';

const deciding = new Map<string, Promise<unknown>>();
/** A player asks for several pieces at once: the second waits until the first is counted, and goes on with that. */
export async function oneByOne<T>(req: Request, key: string, decide: () => Promise<T>): Promise<T> {
  const [who] = names(req, key);
  const mine = (deciding.get(who) ?? Promise.resolve()).then(decide, decide);
  deciding.set(who, mine);
  try { return await mine; } finally { if (deciding.get(who) === mine) deciding.delete(who); }
}
