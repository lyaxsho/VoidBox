/**
 * The admin secret from the server's settings, compared in constant time and with a cap on wrong tries:
 * per client address, and overall for guesses spread over many addresses. Admin accounts never need the
 * secret, so a lock here can't keep them out.
 */
import mongoose, { Schema } from 'mongoose';
import crypto from 'node:crypto';
import type { Request } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { adminSecret } from './mode.js';

export const SECRET_LIMITS = { windowMs: 15 * 60_000, perAddress: 10, overall: 100 };
const ADMIN_SECRET = adminSecret();
const digest = (s: string) => crypto.createHash('sha256').update(s).digest();
const EXPECTED = digest(ADMIN_SECRET);

// One bounded document keeps both limits atomic, even on standalone MongoDB.
const schema = new Schema({
  _id: String, expires_at: { type: Date, required: true },
  overall: { type: Number, required: true }, addresses: Schema.Types.Mixed,
});
schema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });
export const AdminWindow = mongoose.model('AdminWindow', schema);

export async function checkAdminSecret(req: Request, given: unknown): Promise<'ok' | 'wrong' | 'none' | number> {
  if (!ADMIN_SECRET || typeof given !== 'string' || !given) return 'none';
  const key = digest(ipKeyGenerator(req.ip ?? '')).toString('hex');
  const path = `addresses.${key}`;
  const _id = 'admin';
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await AdminWindow.findById(_id).read('primary').lean();
    const now = Date.now();
    if (row && row.expires_at.getTime() <= now) {
      await AdminWindow.deleteOne({ _id, expires_at: row.expires_at });
      continue;
    }
    if (row && (row.overall >= SECRET_LIMITS.overall || row.addresses?.[key] >= SECRET_LIMITS.perAddress)) {
      return Math.max(1, Math.ceil((row.expires_at.getTime() - now) / 1000));
    }
    if (crypto.timingSafeEqual(digest(given), EXPECTED)) return 'ok';
    if (!row) {
      try {
        await AdminWindow.create({ _id, expires_at: new Date(now + SECRET_LIMITS.windowMs), overall: 1, addresses: { [key]: 1 } });
        return 'wrong';
      } catch (err: any) {
        if (err.code !== 11000) throw err;
        continue;
      }
    }
    const result = await AdminWindow.updateOne({
      _id, expires_at: row.expires_at, overall: { $lt: SECRET_LIMITS.overall },
      $or: [{ [path]: { $exists: false } }, { [path]: { $lt: SECRET_LIMITS.perAddress } }],
    }, { $inc: { overall: 1, [path]: 1 } });
    if (result.matchedCount) return 'wrong';
  }
  throw new Error('Admin limit unavailable');
}
