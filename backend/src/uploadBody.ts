/**
 * Reading multipart bodies. Only the upload routes and saving a note take one, and nothing is written to disk before
 * the request has passed the rate limits (app.ts), belongs to an account and has its disk space.
 */
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import crypto from 'crypto';
import fileUpload from 'express-fileupload';
import { extractAuth } from './jwtAuth.js';
import { User } from './models.js';
import { MAX_UPLOAD_BYTES, NOTES, UPLOADS } from './limits.js';
import { claimIsFile, claimSpace, NO_ROOM, releaseSpace, TEMP_DIR } from './diskSpace.js';
import { Slots } from './fairQueue.js';
import { sweepRequestTempFiles } from './cron.js';
import { TELEGRAM_RECONNECT } from './routes.js';
import { pausedShare } from './telegramPush.js';

export const UPLOAD_TEMP_DIR_PATH = TEMP_DIR;
/** Form fields next to the file: the largest are the thumbnail and the sealed details. */
const FIELD_LIMITS = { fields: 40, fieldNameSize: 100, fieldSize: 1024 * 1024 };
/** Browsers send file names as UTF-8; the parser takes them for Latin-1 unless told, and a Hindi title came out as signs. */
const NAMES = { defParamCharset: 'utf8' };

const withFile = fileUpload({
  ...NAMES,
  // Whole-upload ceiling (temp disk). Files above Telegram's per-file limit are stored in parts.
  limits: { ...FIELD_LIMITS, fileSize: MAX_UPLOAD_BYTES, files: 1 },
  useTempFiles: true,
  tempFileDir: UPLOAD_TEMP_DIR_PATH,
  abortOnLimit: true,
  uploadTimeout: UPLOADS.idleMs,
});
const withNote = fileUpload({ ...NAMES, limits: { ...FIELD_LIMITS, fileSize: NOTES.bytes, files: 1 }, useTempFiles: true, tempFileDir: UPLOAD_TEMP_DIR_PATH, abortOnLimit: true, uploadTimeout: UPLOADS.idleMs });
/** Finishing a resumable upload sends the form fields only; its bytes are here already. */
const fieldsOnly = fileUpload({ limits: { ...FIELD_LIMITS, files: 0 } });
const receiving = new Slots(UPLOADS.receiving.running, UPLOADS.receiving.perUser);

const isMultipart = (req: Request) => req.method === 'POST' && /^multipart\/form-data/i.test(req.headers['content-type'] ?? '');
const isNote = (req: Request) => /^\/api\/notes\/[^/]+\/?$/i.test(req.path);
const takesFile = (req: Request) => /^\/api\/upload\/?$/i.test(req.path) || isNote(req);
const takesFields = (req: Request) => /^\/api\/upload\/resumable\/[^/]+\/complete\/?$/i.test(req.path);

/** Refuse without reading what the client is still sending. */
export function refuseUpload(res: Response, status: number, body: object): void {
  res.setHeader('Connection', 'close');
  if (status === 429 || status === 507) res.setHeader('Retry-After', '60');
  res.status(status).json(body);
}

export function uploadBody(req: Request, res: Response, next: NextFunction): void {
  if (!isMultipart(req) || !(takesFile(req) || takesFields(req))) return next();
  void receive(req, res, next).catch(next);
}

async function receive(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = extractAuth(req);
  const user = auth ? await User.findById(auth.id).select('secure_upload_enabled secure_push_pause').lean() : null;
  if (!auth || !user) return refuseUpload(res, 401, { error: 'Authentication required' });
  const parse = (parser: RequestHandler, done: () => void) => parser(req, res, (err?: unknown) => { done(); if (err) next(err); else sweepRequestTempFiles(req, res, next); });
  if (takesFields(req)) return void parse(fieldsOnly, () => {});

  if (!receiving.take(auth.id)) return refuseUpload(res, 429, { error: 'Too many uploads at the same time. Let one finish first.', code: 'busy' });
  const id = `receiving:${crypto.randomUUID()}`;
  let open = true;
  const end = () => { if (!open) return; open = false; receiving.give(auth.id); releaseSpace(id); };
  res.on('close', end);
  // What the client says it will send; without that, the most it could.
  const announced = Number(req.headers['content-length']);
  const most = isNote(req) ? NOTES.bytes + FIELD_LIMITS.fieldSize : MAX_UPLOAD_BYTES;
  if (isNote(req) && announced > most) { end(); return refuseUpload(res, 413, { error: 'This note is too large to save.', code: 'too_large' }); }
  const bytes = announced > 0 ? Math.min(announced, most) : most;
  const share = pausedShare(user);
  const no = await claimSpace(id, auth.id, bytes, { share }).catch((err) => { end(); throw err; });
  if (no) { end(); return no === 'user' && share ? refuseUpload(res, 409, TELEGRAM_RECONNECT) : refuseUpload(res, NO_ROOM[no].status, NO_ROOM[no].body); }
  if (!open) return; // hung up while waiting
  // The file lands on disk before the route runs. It is deleted when the request ends unless the
  // upload handler handed it to a background upload (413, aborted, a full folder...).
  parse(isNote(req) ? withNote : withFile, () => {
    const file = (req as any).files?.file, one = Array.isArray(file) ? file[0] : file;
    if (one?.tempFilePath) claimIsFile(id, one.tempFilePath);
    end();
  });
}
