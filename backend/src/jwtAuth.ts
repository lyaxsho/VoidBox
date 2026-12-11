import jwt from 'jsonwebtoken';
import type { Request } from 'express';
import type { IUser } from './models.js';

if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET environment variable must be set in production');
}
export const JWT_SECRET = process.env.JWT_SECRET || 'voidbox-dev-secret-not-for-production';
// Separate secret for short-lived temp tokens (Telegram link flow).
// Forging one requires knowing this secret AND being authenticated as the target user.
export const TEMP_TOKEN_SECRET = process.env.TEMP_TOKEN_SECRET || (JWT_SECRET + ':temp-link-flow-v1');

export interface JwtPayload {
  id: string;
  email?: string;
  secure_upload_enabled: boolean;
  is_admin?: boolean;
  telegram_linked: boolean;
  telegram_id?: number;
  /** Only present in tokens issued before 2026-12-10. /auth/me swaps those for clean tokens. */
  session?: string;
  channel_id?: number;
  /** 'download' = short-lived token that may only be used in a download URL. */
  scope?: 'download';
}

export function buildJwtPayload(
  user: IUser,
  session?: string
): JwtPayload {
  const telegramLinked = Boolean(user.telegram_id && user.channel_id && session);
  return {
    id: user._id,
    email: user.email,
    secure_upload_enabled: Boolean(user.secure_upload_enabled),
    is_admin: user.is_admin || undefined,
    telegram_linked: telegramLinked,
    telegram_id: user.telegram_id,
    // The Telegram session is NOT embedded: a JWT is only signed, not encrypted, so anyone
    // holding the token could read the session and take over the Telegram account.
    // Routes load the session from the database instead (user.telegram_session).
    channel_id: user.channel_id,
  };
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
}

export function extractAuth(req: Request): JwtPayload | null {
  let token: string | undefined;
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  }
  let fromQuery = false;
  if (!token && typeof req.query.token === 'string') {
    token = req.query.token;
    fromQuery = true;
  }
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET) as JwtPayload;
    // URLs get copied, shared and logged, so a token in the URL must be a download-only token,
    // and a download-only token must never work as a login.
    if (fromQuery !== (payload.scope === 'download')) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Download-only token for <video src>, <img src> and file links. Read access only, 12 h. */
export function signDownloadToken(userId: string): string {
  return jwt.sign({ id: userId, scope: 'download' }, JWT_SECRET, { expiresIn: '12h' });
}

export function userResponse(user: IUser, extra?: { channel_id?: number }) {
  return {
    id: user._id,
    email: user.email,
    first_name: user.first_name,
    last_name: user.last_name,
    username: user.username,
    photo_url: user.photo_url,
    email_verified: user.email_verified,
    secure_upload_enabled: Boolean(user.secure_upload_enabled),
    is_admin: user.is_admin || false,
    telegram_linked: Boolean(user.telegram_id && user.channel_id),
    telegram_id: user.telegram_id,
    channel_id: extra?.channel_id ?? user.channel_id,
    channel_ids: user.channel_ids || [],
    folders: user.folders || [],
    created_at: user.created_at,
    download_token: signDownloadToken(String(user._id)),
  };
}

export function usesSecureStorage(auth: JwtPayload, user?: IUser | null): boolean {
  const enabled = user?.secure_upload_enabled ?? auth.secure_upload_enabled;
  if (!enabled) return false;
  if (!auth.session || !auth.channel_id) return false;
  if (user && !user.telegram_id) return false;
  return true;
}
