/**
 * The admin secret from the server's settings, compared in constant time and with a cap on wrong tries:
 * per client address, and overall for guesses spread over many addresses. Admin accounts never need the
 * secret, so a lock here can't keep them out.
 */
import crypto from 'node:crypto';
import type { Request } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

export const SECRET_LIMITS = { windowMs: 15 * 60_000, perAddress: 10, overall: 100 };
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';
const digest = (s: string) => crypto.createHash('sha256').update(s).digest();
const EXPECTED = digest(ADMIN_SECRET);

let windowEnds = 0;
let overall = 0;
const wrong = new Map<string, number>();

/** 'none' when no secret was sent, or this server has none. */
export function checkAdminSecret(req: Request, given: unknown): 'ok' | 'wrong' | 'locked' | 'none' {
  if (!ADMIN_SECRET || typeof given !== 'string' || !given) return 'none';
  if (Date.now() >= windowEnds) { windowEnds = Date.now() + SECRET_LIMITS.windowMs; overall = 0; wrong.clear(); }
  const from = ipKeyGenerator(req.ip ?? '');
  // Before comparing: a locked address doesn't learn whether its next guess was right.
  if ((wrong.get(from) ?? 0) >= SECRET_LIMITS.perAddress || overall >= SECRET_LIMITS.overall) return 'locked';
  if (crypto.timingSafeEqual(digest(given), EXPECTED)) return 'ok';
  overall++;
  wrong.set(from, (wrong.get(from) ?? 0) + 1);
  return 'wrong';
}
export const secretRetryAfter = () => Math.max(1, Math.ceil((windowEnds - Date.now()) / 1000));
