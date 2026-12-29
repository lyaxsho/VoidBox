/**
 * Which requests the general rate limit leaves to a limiter of their own. Decided by method and path
 * alone: nothing in the query string counts.
 */
import type { Request } from 'express';
import rateLimit from './rateStore.js';
import { isInternalRead } from './internalRead.js';
import { callerKey, extractAuth } from './jwtAuth.js';
import { REQUESTS } from './limits.js';
import { LOCAL_DEV } from './mode.js';
import { isMediaRead } from './routes.js';

const OWN: [method: RegExp, path: RegExp][] = [
  [/^GET$/, /^\/upload\/url$/], // the transfer center asks every few seconds
  [/^GET$/, /^\/download-progress$/],
  [/^GET$/, /^\/upload-progress\/[^/]+$/],
  [/^PUT$/, /^\/upload\/resumable\/[^/]+$/], // one file is many chunks
  [/^GET$/, /^\/s\/[0-9a-f]{32}\/download$/],
  [/./, /^\/mydrops(\/|$)/], // libraryLimiter
  [/^GET$/, /^\/notifications\/(active|stream)$/], // announcementLimiter: every page asks, without saying who it is
];

export function hasOwnLimit(req: Request): boolean {
  const path = (req.originalUrl || req.url || '').split('?')[0].replace(/^\/api(?=\/)/, '');
  return OWN.some(([method, p]) => method.test(req.method) && p.test(path)) || isMediaRead(req.method, path) || isInternalRead(req);
}

/** Starting and finishing an upload, by an account: limited in resumableUpload.ts, or a large folder would use up everything else. Without an account they count here. */
const isUploadStep = (req: Request) => /^\/api\/upload\/resumable(\/[^/]+(\/complete)?)?$/.test((req.originalUrl || '').split('?')[0]) && !!extractAuth(req);

/** The upload page waits by itself when it reads this code (resumableUpload.ts of the website). */
export const SLOW_DOWN = { error: 'Too many requests. Wait a few minutes and try again.', code: 'slow_down' };
/** Everything without a limit of its own. Runs after the login was checked, so that an ended one counts as signed out. */
export const generalLimiter = rateLimit('rateRules.generalLimiter', {
  windowMs: REQUESTS.windowMs, max: (req) => (LOCAL_DEV ? 10_000 : extractAuth(req) ? REQUESTS.perAccount : REQUESTS.perAddress),
  keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false, skip: (req) => hasOwnLimit(req) || isUploadStep(req),
  message: SLOW_DOWN,
});
/** Runs before access tokens are looked up. Only wrong ones count, so nobody can try them without end. */
export const wrongTokenLimiter = rateLimit('rateRules.wrongTokenLimiter', {
  windowMs: REQUESTS.windowMs, max: LOCAL_DEV ? 10_000 : REQUESTS.perAddress, standardHeaders: false, legacyHeaders: false,
  skip: (req) => !req.headers.authorization?.startsWith('Bearer vbp_'),
  skipSuccessfulRequests: true, requestWasSuccessful: (_req, res) => res.statusCode !== 401,
  message: { error: 'Too many requests. Wait a few minutes and try again.' },
});
export const announcementLimiter = rateLimit('rateRules.announcementLimiter', { windowMs: 60_000, max: LOCAL_DEV ? 50_000 : 600, standardHeaders: true, legacyHeaders: false });

/** Everything under /mydrops: a library page makes many of these, a script shouldn't make endless ones. */
export const libraryLimiter = rateLimit('rateRules.libraryLimiter', {
  windowMs: 60_000, max: LOCAL_DEV ? 50_000 : 900, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' },
});
/** The few that make the server work hard for one small request. */
export const heavyLimiter = rateLimit('rateRules.heavyLimiter', {
  windowMs: 60_000, max: LOCAL_DEV ? 5_000 : 60, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' },
});
