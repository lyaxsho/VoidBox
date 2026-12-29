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

/** Always ask the primary. Another worker may have ended this login or changed the password. */
export async function stillSignedIn(p: JwtPayload): Promise<boolean> {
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
