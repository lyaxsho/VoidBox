/**
 * Which requests the general rate limit leaves to a limiter of their own. Decided by method and path
 * alone: nothing in the query string counts.
 */
import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { isInternalRead } from './internalRead.js';
import { extractAuth } from './jwtAuth.js';
import { LOCAL_DEV } from './mode.js';
import { isMediaRead } from './routes.js';

const OWN: [method: RegExp, path: RegExp][] = [
  [/^GET$/, /^\/upload\/url$/], // the transfer center asks every few seconds
  [/^GET$/, /^\/download-progress$/],
  [/^GET$/, /^\/upload-progress\/[^/]+$/],
  [/^PUT$/, /^\/upload\/resumable\/[^/]+$/], // one file is many chunks; starting and finishing one still count here
  [/^GET$/, /^\/s\/[0-9a-f]{32}\/download$/],
  [/./, /^\/mydrops(\/|$)/], // libraryLimiter
];

export function hasOwnLimit(req: Request): boolean {
  const path = (req.originalUrl || req.url || '').split('?')[0].replace(/^\/api(?=\/)/, '');
  return OWN.some(([method, p]) => method.test(req.method) && p.test(path)) || isMediaRead(req.method, path) || isInternalRead(req);
}

/** The account a request belongs to, or its address. */
export const callerKey = (req: Request) => extractAuth(req)?.id ?? `ip:${ipKeyGenerator(req.ip || 'anon')}`;

/** Everything under /mydrops: a library page makes many of these, a script shouldn't make endless ones. */
export const libraryLimiter = rateLimit({
  windowMs: 60_000, max: LOCAL_DEV ? 50_000 : 900, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' },
});
/** The few that make the server work hard for one small request. */
export const heavyLimiter = rateLimit({
  windowMs: 60_000, max: LOCAL_DEV ? 5_000 : 60, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' },
});
