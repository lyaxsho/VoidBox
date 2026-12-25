/**
 * Ids for what is inside a link to a folder or to several files. A drop's own id (its slug) opens
 * /file/:slug where the drop allows that, also after the link has ended, so whoever opens a link never
 * gets it: they get this instead, which means something only together with that link.
 */
import crypto from 'node:crypto';
import { JWT_SECRET } from './jwtAuth.js';

const keyOf = (token: string, use: string) => crypto.createHmac('sha256', JWT_SECRET).update(`set-link:${use}:${token}`).digest();
const mark = (token: string, id: string) => crypto.createHmac('sha256', keyOf(token, 'mark')).update(id).digest().subarray(0, 16);

export function sealId(token: string, id: string): string {
  const iv = mark(token, id);
  const c = crypto.createCipheriv('aes-256-ctr', keyOf(token, 'seal'), iv);
  return Buffer.concat([iv, c.update(id, 'utf8'), c.final()]).toString('base64url');
}
/** The id again, or null for anything this link did not hand out. */
export function openId(token: string, sealed: unknown): string | null {
  if (typeof sealed !== 'string' || !/^[\w-]{23,400}$/.test(sealed)) return null;
  const b = Buffer.from(sealed, 'base64url'), iv = b.subarray(0, 16);
  const d = crypto.createDecipheriv('aes-256-ctr', keyOf(token, 'seal'), iv);
  const id = Buffer.concat([d.update(b.subarray(16)), d.final()]).toString('utf8');
  return crypto.timingSafeEqual(mark(token, id), iv) ? id : null;
}
