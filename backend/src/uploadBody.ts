/**
 * Reading multipart bodies. Only the two upload routes take one, and nothing is written to disk before
 * the request has passed the rate limits (app.ts) and belongs to an account.
 */
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import fileUpload from 'express-fileupload';
import os from 'os';
import path from 'path';
import { extractAuth } from './jwtAuth.js';
import { User } from './models.js';
import { MAX_UPLOAD_BYTES } from './telegramPool.js';
import { sweepRequestTempFiles } from './cron.js';

export const UPLOAD_TEMP_DIR_PATH = process.env.UPLOAD_TEMP_DIR || path.join(os.tmpdir(), 'voidbox_uploads');
/** Form fields next to the file: the largest are the thumbnail and the sealed details. */
const FIELD_LIMITS = { fields: 40, fieldNameSize: 100, fieldSize: 1024 * 1024 };

const withFile = fileUpload({
  // Whole-upload ceiling (temp disk). Files above Telegram's per-file limit are stored in parts.
  limits: { ...FIELD_LIMITS, fileSize: MAX_UPLOAD_BYTES, files: 1 },
  useTempFiles: true,
  tempFileDir: UPLOAD_TEMP_DIR_PATH,
  abortOnLimit: true,
});
/** Finishing a resumable upload sends the form fields only; its bytes are here already. */
const fieldsOnly = fileUpload({ limits: { ...FIELD_LIMITS, files: 0 } });

const parserFor = (req: Request): RequestHandler | null => {
  if (req.method !== 'POST' || !/^multipart\/form-data/i.test(req.headers['content-type'] ?? '')) return null;
  if (/^\/api\/upload\/?$/i.test(req.path)) return withFile;
  if (/^\/api\/upload\/resumable\/[^/]+\/complete\/?$/i.test(req.path)) return fieldsOnly;
  return null;
};

/** Refuse without reading what the client is still sending. */
export function refuseUpload(res: Response, status: number, body: object): void {
  res.setHeader('Connection', 'close');
  res.status(status).json(body);
}

export function uploadBody(req: Request, res: Response, next: NextFunction): void {
  const parse = parserFor(req);
  if (!parse) return next();
  const auth = extractAuth(req);
  void (auth ? User.exists({ _id: auth.id }) : Promise.resolve(null)).then((known) => {
    if (!known) return refuseUpload(res, 401, { error: 'Authentication required' });
    // The file lands on disk before the route runs. It is deleted when the request ends unless the
    // upload handler handed it to a background upload (413, aborted, a full folder...).
    parse(req, res, (err?: unknown) => (err ? next(err) : sweepRequestTempFiles(req, res, next)));
  }).catch(next);
}
