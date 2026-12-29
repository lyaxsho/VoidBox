import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import { rateLimit as expressRateLimit, type Options, type Store } from 'express-rate-limit';
import mongoose, { Schema } from 'mongoose';
import { MULTI_WORKER } from './mode.js';

interface Counter { _id: string; hits: number; expires_at: Date }
const schema = new Schema<Counter>({
  _id: { type: String, required: true },
  hits: { type: Number, required: true },
  expires_at: { type: Date, required: true },
}, { versionKey: false });
schema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });
export const RateCounter = (mongoose.models.RateCounter as mongoose.Model<Counter>)
  ?? mongoose.model<Counter>('RateCounter', schema);

/** Fixed windows start with the first request. TTL only reclaims storage. */
export class MongoRateStore implements Store {
  constructor(readonly prefix: string, private readonly windowMs: number) {}

  private id(key: string) {
    return this.prefix + ':' + createHash('sha256').update(key).digest('hex');
  }

  async increment(key: string, now = Date.now()) {
    const _id = this.id(key);
    const expires_at = new Date(now + this.windowMs);
    for (let retry = 0; retry < 3; retry++) {
      try {
        const row = await RateCounter.findOneAndUpdate(
          { _id, expires_at: { $gt: new Date(now) } },
          { $inc: { hits: 1 }, $setOnInsert: { expires_at } },
          { upsert: true, returnDocument: 'after' },
        ).lean();
        return { totalHits: row.hits, resetTime: row.expires_at };
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        // An expired row still owns the id, or another worker just inserted it.
        // Only one worker may restart this window. Others retry the increment.
        const reset = await RateCounter.updateOne(
          { _id, expires_at: { $lte: new Date(now) } },
          { $set: { hits: 1, expires_at } },
        );
        if (reset.matchedCount) return { totalHits: 1, resetTime: expires_at };
      }
    }
    throw new Error('Could not reserve a request');
  }

  async decrement(key: string) {
    // express-rate-limit skips the refund if the original window has ended.
    const now = Date.now();
    await RateCounter.updateOne({
      _id: this.id(key), hits: { $gt: 0 },
      expires_at: { $gt: new Date(now), $lte: new Date(now + this.windowMs) },
    }, { $inc: { hits: -1 } });
  }

  async resetKey(key: string) {
    await RateCounter.deleteOne({ _id: this.id(key) });
  }
}

export default function rateLimit(namespace: string, options: Partial<Options> & { windowMs: number }): RequestHandler {
  const limiter = expressRateLimit({
    ...options, passOnStoreError: false,
    ...(MULTI_WORKER && { store: new MongoRateStore(namespace, options.windowMs) }),
  });
  return (req, res, next) => limiter(req, res, (error) => {
    if (!error) return next();
    if (res.headersSent) return next(error);
    console.error('[rate limit] unavailable', namespace);
    res.status(503).json({ error: 'Request limit unavailable. Please try again.' });
  });
}
