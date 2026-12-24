/**
 * idempotency.ts — `Idempotency-Key` header on writes (POST / PUT / PATCH / DELETE).
 *
 * The first request with a key runs and its JSON answer is kept for 24 h. A retry with the same key
 * (same caller, method, path and body) gets that answer replayed with `Idempotent-Replayed: true`.
 * The same key with a different request → 422; while the first is still running → 409.
 * Keys are per account. Untouched: requests without the header or without a sign-in, and the ones whose
 * answer is a secret (sign-ins, API tokens, link passwords), which must not be stored to be replayed.
 */
import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import mongoose, { Schema } from 'mongoose';
import { extractAuth } from './jwtAuth.js';
import { IDEMPOTENCY } from './limits.js';

export const IDEMPOTENCY_TTL_S = 24 * 3600;
const KEY_RE = /^[\x21-\x7e]{1,255}$/;

/** Answers that hold a login, a token or a link's key. */
const SECRET = /^\/api\/(auth|tokens|admin|s)(\/|$)/i;

interface IIdem { _id: string; who?: string; fingerprint: string; done: boolean; status?: number; body?: string; created_at: Date }
const idemSchema = new Schema<IIdem>({
  _id: { type: String, required: true },
  who: { type: String, index: true },
  fingerprint: { type: String, required: true },
  done: { type: Boolean, default: false },
  status: Number,
  body: String,
  created_at: { type: Date, default: Date.now, expires: IDEMPOTENCY_TTL_S },
}, { _id: false });
export const IdempotencyRecord = mongoose.models.IdempotencyRecord as mongoose.Model<IIdem>
  ?? mongoose.model<IIdem>('IdempotencyRecord', idemSchema);

/** What makes two requests "the same": method, path and JSON body (uploads: file names + sizes). */
export function fingerprint(req: Pick<Request, 'method' | 'originalUrl' | 'body'> & { files?: any }): string {
  const files = req.files ? Object.values(req.files).flat().map((f: any) => [f.name, f.size]) : null;
  return crypto.createHash('sha256').update(JSON.stringify([req.method, req.originalUrl, req.body ?? null, files])).digest('hex');
}

export async function idempotency(req: Request, res: Response, next: NextFunction) {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (!KEY_RE.test(key)) return res.status(400).json({ error: 'Idempotency-Key must be 1-255 visible ASCII characters.', code: 'bad_idempotency_key' });
  const who = extractAuth(req)?.id;
  if (!who || SECRET.test(req.originalUrl.split('?')[0])) return next();
  const id = crypto.createHash('sha256').update(`${who}\0${key}`).digest('hex');
  const fp = fingerprint(req as any);
  try {
    if (!await IdempotencyRecord.exists({ _id: id }) && await IdempotencyRecord.countDocuments({ who }) >= IDEMPOTENCY.perUser) {
      return res.status(429).json({ error: 'Too many requests with an Idempotency-Key today. Send this one without it.', code: 'too_many_keys' });
    }
    await IdempotencyRecord.create({ _id: id, who, fingerprint: fp });
  } catch (err: any) {
    if (err?.code !== 11000) return next(); // store down: run the request rather than fail it
    const prev = await IdempotencyRecord.findById(id).lean() as IIdem | null;
    if (!prev) return next();
    if (prev.fingerprint !== fp) return res.status(422).json({ error: 'This Idempotency-Key was used for a different request.', code: 'idempotency_mismatch' });
    if (!prev.done) return res.status(409).json({ error: 'A request with this Idempotency-Key is still running.', code: 'idempotency_in_progress' });
    res.setHeader('Idempotent-Replayed', 'true');
    if (prev.body === undefined) return res.status(prev.status ?? 200).end();
    return res.status(prev.status ?? 200).type('application/json').send(prev.body);
  }
  let captured: string | undefined;
  const json = res.json.bind(res);
  let tooBig = false;
  res.json = (b: any) => { captured = JSON.stringify(b); if (captured && captured.length > IDEMPOTENCY.bodyBytes) { captured = undefined; tooBig = true; } return json(b); };
  res.on('finish', () => {
    // Server errors are not kept: the client may retry them with the same key.
    if (res.statusCode >= 500 || tooBig) { IdempotencyRecord.deleteOne({ _id: id }).catch(() => {}); return; }
    IdempotencyRecord.updateOne({ _id: id }, { done: true, status: res.statusCode, body: captured }).catch(() => {});
  });
  res.on('close', () => { if (!res.writableFinished) IdempotencyRecord.deleteOne({ _id: id, done: false }).catch(() => {}); });
  next();
}
