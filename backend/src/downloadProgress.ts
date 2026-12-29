/**
 * How far a browser download has got. The page can't see its own native downloads, so the app adds
 * ?t=<random id> to a download link and asks here how many bytes were sent for that id. Only numbers are
 * kept (no name, no owner), in memory, for an hour after the last byte.
 */
import type { Request, Response, NextFunction } from 'express';
import rateLimit from './rateStore.js';
import { callerKey } from './jwtAuth.js';

/** Polling by the transfer center (this and GET /upload/url). */
export const transferPollLimiter = rateLimit('downloadProgress.transferPollLimiter', { windowMs: 60_000, max: 240, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false });

interface Entry { sent: number; total: number | null; state: 'sending' | 'done' | 'stopped'; at: number }
const entries = new Map<string, Entry>();
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEEP_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 5000;

export function trackDownload(req: Request, res: Response, next: NextFunction): void {
  const id = req.query.t;
  if (req.method !== 'GET' || typeof id !== 'string' || !ID.test(id)) return next();
  let e: Entry | undefined;
  const begin = () => {
    if (e || res.statusCode >= 300) return;
    const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(String(res.getHeader('Content-Range') ?? ''));
    const length = Number(res.getHeader('Content-Length'));
    // A browser that resumes asks for the rest with Range: count from where it starts.
    e = { sent: range ? Number(range[1]) : 0, total: range ? Number(range[2]) : length > 0 ? length : null, state: 'sending', at: Date.now() };
    entries.delete(id);
    entries.set(id, e);
    if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  };
  const count = (chunk: unknown) => {
    begin();
    if (e && chunk && typeof chunk !== 'function') { e.sent += Buffer.isBuffer(chunk) || chunk instanceof Uint8Array ? chunk.length : Buffer.byteLength(String(chunk)); e.at = Date.now(); }
  };
  const write = res.write, end = res.end;
  res.write = function (this: Response, ...a: any[]) { count(a[0]); return (write as any).apply(this, a); } as any;
  res.end = function (this: Response, ...a: any[]) { count(a[0]); return (end as any).apply(this, a); } as any;
  res.once('close', () => {
    if (!e) return;
    e.state = res.writableFinished && (e.total === null || e.sent >= e.total) ? 'done' : 'stopped';
    e.at = Date.now();
  });
  next();
}

export function downloadProgress(req: Request, res: Response): void {
  const now = Date.now();
  for (const [k, v] of entries) if (v.state !== 'sending' && now - v.at > KEEP_MS) entries.delete(k);
  const out: Record<string, Omit<Entry, 'at'>> = {};
  for (const id of String(req.query.ids ?? '').split(',').slice(0, 50)) {
    const e = entries.get(id);
    if (e) out[id] = { sent: e.sent, total: e.total, state: e.state };
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(out);
}
