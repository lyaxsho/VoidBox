import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import type { Request } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import type { IUser } from './models.js';
import { jwtSecret } from './mode.js';

export const JWT_SECRET = jwtSecret();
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
  /** Tokens for URLs, 12 h: 'download' reads file bytes, 'thumb' only thumbnails. Never a login. */
  scope?: 'download' | 'thumb';
  /** Which login this is, and the account's token_version when it was made (sessions.ts). */
  sid?: string;
  sv?: number;
  /** Seconds, set by the signing. */
  iat?: number;
  exp?: number;
}

/** Names a login. Older tokens have no sid: the second they were made tells them apart. */
export const sessionKey = (p: JwtPayload) => p.sid ?? `iat:${p.iat ?? 0}`;
/** What a token made on behalf of a login carries on, so it ends with it. */
export const sameLogin = (p: JwtPayload) => ({ sid: sessionKey(p), ...(p.sv && { sv: p.sv }) });
export const newLogin = (user: Pick<IUser, 'token_version'>) => ({ sid: crypto.randomUUID(), ...(user.token_version && { sv: user.token_version }) });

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
    ...(user.token_version && { sv: user.token_version }),
  };
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
}

/**
 * Where a token in the URL counts, and only for GET and HEAD: the routes a browser opens by address
 * (<img>, <video>, a download). Everywhere else a request needs the Authorization header.
 */
const URL_TOKEN_ROUTES: Record<NonNullable<JwtPayload['scope']>, RegExp> = {
  download: /^\/api\/(download\/[^/]+|(enc-)?thumb\/[^/]+|video-preview\/[^/]+(\/status)?|media\/[^/]+\/stream|folders\/[^/]+\/zip|zip\/[^/]+)\/?$/i,
  thumb: /^\/api\/(enc-)?thumb\/[^/]+\/?$/i,
};
export function urlTokenAllowed(scope: unknown, method: string | undefined, url: string | undefined): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const routes = scope === 'download' || scope === 'thumb' ? URL_TOKEN_ROUTES[scope] : null;
  return !!routes && routes.test((url ?? '').split('?')[0]);
}

/** The signed-in caller, or null. */
export const extractAuth = (req: Request): JwtPayload | null => ((req as any).login_ended ? null : readToken(req));

/** The account a request belongs to, or its address: what request limits count by. People on one network share an address. */
export const callerKey = (req: Request) => extractAuth(req)?.id ?? `ip:${ipKeyGenerator(req.ip || 'anon')}`;

/** The token of a request when it is genuine and in its place. Whether its login was ended: see sessions.ts. */
export function readToken(req: Request): JwtPayload | null {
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
    // URLs get copied, shared and logged: a token there must be one made for URLs, and only opens
    // the routes above. In the header, only a login counts.
    if (fromQuery ? !urlTokenAllowed(payload.scope, req.method, req.originalUrl) : payload.scope) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Download-only token for <video src>, <img src> and file links. Read access only, 12 h. */
export function signDownloadToken(userId: string, login: Pick<JwtPayload, 'sid' | 'sv'>): string {
  return jwt.sign({ id: userId, scope: 'download', ...login }, JWT_SECRET, { expiresIn: '12h' });
}
/** For the many thumbnail addresses on a page: opens pictures of drops, never the drops. */
export function signThumbToken(userId: string, login: Pick<JwtPayload, 'sid' | 'sv'>): string {
  return jwt.sign({ id: userId, scope: 'thumb', ...login }, JWT_SECRET, { expiresIn: '12h' });
}

export function userResponse(user: IUser, login: Pick<JwtPayload, 'sid' | 'sv'>, extra?: { channel_id?: number }) {
  return {
    id: user._id,
    email: user.email,
    first_name: user.first_name,
    last_name: user.last_name,
    username: user.username,
    photo_url: user.photo_url,
    email_verified: user.email_verified,
    has_password: Boolean(user.password_hash),
    secure_upload_enabled: Boolean(user.secure_upload_enabled),
    is_admin: user.is_admin || false,
    telegram_linked: Boolean(user.telegram_id && user.channel_id),
    telegram_id: user.telegram_id,
    channel_id: extra?.channel_id ?? user.channel_id,
    channel_ids: user.channel_ids || [],
    folders: user.folders || [],
    created_at: user.created_at,
    download_token: signDownloadToken(String(user._id), login),
    thumb_token: signThumbToken(String(user._id), login),
  };
}

export function usesSecureStorage(auth: JwtPayload, user?: IUser | null): boolean {
  const enabled = user?.secure_upload_enabled ?? auth.secure_upload_enabled;
  if (!enabled) return false;
  if (!auth.session || !auth.channel_id) return false;
  if (user && !user.telegram_id) return false;
  return true;
}
