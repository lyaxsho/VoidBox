/**
 * Ending logins before they run out. A login is a signed token, good for 30 days on its own; two things end
 * it earlier:
 *   - signing out ends that one login (EndedSession), with the URL tokens made for it
 *   - a new password raises the account's token_version, which ends every login made before
 * A deleted account has no logins. Tokens from before this file carry neither value: they count as version
 * 0 and are told apart by the second they were made, so they all go on working.
 */
import type { NextFunction, Request, Response } from 'express';
import mongoose, { Schema } from 'mongoose';
import { CONFIRM } from './limits.js';
import { MULTI_WORKER } from './mode.js';
import { User } from './models.js';
import { readToken, sessionKey, type JwtPayload } from './jwtAuth.js';

interface IEndedSession { _id: string; user_id: string; expires_at: Date }
const endedSchema = new Schema<IEndedSession>({
  _id: { type: String, required: true },
  user_id: { type: String, required: true, index: true },
  expires_at: { type: Date, required: true },
}, { _id: false });
endedSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });
export const EndedSession = (mongoose.models.EndedSession as mongoose.Model<IEndedSession>) ?? mongoose.model<IEndedSession>('EndedSession', endedSchema);

/** Longer than any login lives, also one renewed at the last moment. */
const KEEP_MS = 31 * 24 * 60 * 60_000;

const loginKey = (p: JwtPayload) => `${p.id}:${sessionKey(p)}`;

/** A page asks for many pictures at once: with one process, what is known about an account is good for a moment. */
const FRESH_MS = 10_000, MAX_KNOWN = 5000;
interface Known { at: number; version: number | null; ended: Set<string> }
const known = new Map<string, Known>();
const loading = new Map<string, Promise<Known>>();

/** Forget what is known about an account, also what is being read right now. */
export function forgetLogins(userId: string): void { known.delete(userId); loading.delete(userId); }

function look(userId: string): Promise<Known> {
  const hit = known.get(userId);
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit);
  const running = loading.get(userId);
  if (running) return running;
  let read!: Promise<Known>;
  read = (async () => {
    const [user, ended] = await Promise.all([
      User.findById(userId).select('token_version deleted_at').lean(),
      EndedSession.find({ user_id: userId }).select('_id').lean(),
    ]);
    const now: Known = { at: Date.now(), version: user && !user.deleted_at ? user.token_version ?? 0 : null, ended: new Set(ended.map((e) => e._id)) };
    if (loading.get(userId) === read) {
      if (known.size >= MAX_KNOWN) known.delete(known.keys().next().value!);
      known.delete(userId); known.set(userId, now);
    }
    return now;
  })();
  loading.set(userId, read);
  const done = () => { if (loading.get(userId) === read) loading.delete(userId); };
  read.then(done, done);
  return read;
}

/** Whether what this token was made for still stands. With several workers the primary is always asked: another one may have ended it. */
export async function stillSignedIn(p: JwtPayload): Promise<boolean> {
  if (!MULTI_WORKER) {
    const now = await look(String(p.id));
    return now.version !== null && now.version === (p.sv ?? 0) && !now.ended.has(loginKey(p));
  }
  const [user, ended] = await Promise.all([
    User.findById(p.id).select('token_version deleted_at').read('primary').lean(),
    EndedSession.exists({ _id: loginKey(p) }).read('primary'),
  ]);
  return !!user && !user.deleted_at && (user.token_version ?? 0) === (p.sv ?? 0) && !ended;
}

// Confirmations are shared by workers, but only for the login and account version that proved identity.
// The TTL index cleans up stale records. The query below enforces the actual expiry time.
interface IConfirmedLogin { _id: string; token_version: number; expires_at: Date }
const confirmedSchema = new Schema<IConfirmedLogin>({
  _id: { type: String, required: true },
  token_version: { type: Number, required: true },
  expires_at: { type: Date, required: true },
}, { _id: false });
confirmedSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });
export const ConfirmedLogin = (mongoose.models.ConfirmedLogin as mongoose.Model<IConfirmedLogin>)
  ?? mongoose.model<IConfirmedLogin>('ConfirmedLogin', confirmedSchema);

export async function endSession(p: JwtPayload): Promise<void> {
  const _id = loginKey(p);
  await EndedSession.updateOne({ _id }, { $set: { user_id: String(p.id), expires_at: new Date(Date.now() + KEEP_MS) } }, { upsert: true });
  forgetLogins(String(p.id));
  // Revocation already took effect. Cleanup failure must not report a failed sign-out.
  await ConfirmedLogin.deleteOne({ _id }).catch(() => console.warn('[sessions] confirmation cleanup deferred to TTL'));
}

export async function confirmLogin(p: JwtPayload, now = Date.now()): Promise<number> {
  const until = now + CONFIRM.ms;
  await ConfirmedLogin.updateOne({ _id: loginKey(p) }, {
    $set: { token_version: p.sv ?? 0, expires_at: new Date(until) },
  }, { upsert: true });
  return until;
}

export async function isConfirmed(p: JwtPayload, now = Date.now()): Promise<boolean> {
  const confirmation = await ConfirmedLogin.exists({
    _id: loginKey(p), token_version: p.sv ?? 0, expires_at: { $gt: new Date(now) },
  }).read('primary');
  // A sign-out racing a confirmation always wins, even if its cleanup ran first.
  return !!confirmation && stillSignedIn(p);
}

/** Runs before the routes. An ended login counts as none: what is public stays open to it, nothing else does. */
export async function endedLogins(req: Request, res: Response, next: NextFunction) {
  const p = readToken(req);
  if (!p) return next();
  try {
    if (!await stillSignedIn(p)) (req as any).login_ended = true;
    next();
  } catch (err: any) {
    console.error('[sessions] could not check a login:', err?.message);
    res.status(503).json({ error: 'The server is busy. Try again in a moment.', code: 'busy' });
  }
}
