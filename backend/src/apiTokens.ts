/**
 * apiTokens.ts — personal access tokens (PATs) for the CLI and other automation.
 *
 * A token is `vbp_` + 32 random bytes (base64url). Only its SHA-256 is stored; the token itself is
 * shown once. Scopes:
 *   files:read   GET/HEAD requests (list, info, status, download)
 *   files:write  everything else on files (upload, delete, edit)
 *   share        create / change / revoke share links (files:write also allows it)
 * A token can never reach /api/admin or /api/auth (account + login routes, some of which mint
 * long-lived JWTs), or make new tokens (GET /api/tokens/me is its whoami).
 *
 * How it plugs in: patAuth runs before the routers. A valid PAT is swapped for a short-lived signed
 * JWT of its owner (marked via: 'pat'), so every existing route accepts it unchanged.
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { Router, type Request, type Response, type NextFunction } from 'express';
import mongoose, { Schema } from 'mongoose';
import { User } from './models.js';
import { buildJwtPayload, extractAuth, JWT_SECRET, type JwtPayload } from './jwtAuth.js';
import { isConfirmed, stillSignedIn } from './sessions.js';

export const TOKEN_PREFIX = 'vbp_';
export const SCOPES = ['files:read', 'files:write', 'share'] as const;
export type Scope = typeof SCOPES[number];
const MAX_ACTIVE_PER_USER = 20;

export interface IApiToken {
  _id: string;
  user_id: string;
  token_version?: number;
  name: string;
  /** First characters of the token, to recognise it in a list (`vbp_AbCd`). */
  prefix: string;
  /** SHA-256 hex of the full token. */
  hash: string;
  scopes: Scope[];
  created_at: Date;
  last_used_at?: Date;
  expires_at?: Date;
  revoked_at?: Date;
}

const apiTokenSchema = new Schema<IApiToken>({
  _id: { type: String, required: true },
  user_id: { type: String, required: true, index: true },
  token_version: { type: Number },
  name: { type: String, required: true, maxlength: 80 },
  prefix: { type: String, required: true },
  hash: { type: String, required: true, unique: true },
  scopes: { type: [String], enum: SCOPES, default: ['files:read'] },
  created_at: { type: Date, default: Date.now },
  last_used_at: { type: Date },
  expires_at: { type: Date },
  revoked_at: { type: Date },
}, { _id: false });

export const ApiToken = mongoose.models.ApiToken as mongoose.Model<IApiToken>
  ?? mongoose.model<IApiToken>('ApiToken', apiTokenSchema);

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

function cleanScopes(v: unknown): Scope[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out = [...new Set(list.map((s) => String(s).trim()))].filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
  return out.length ? out : ['files:read'];
}

// Legacy tokens belong to version zero. A password reset advances the owner atomically.
function versionFilter(version: number) {
  return version === 0
    ? { $or: [{ token_version: 0 }, { token_version: { $exists: false } }] }
    : { token_version: version };
}

/**
 * At boot, before anybody is served: tokens from before they carried a version. A password reset always ended the
 * older ones, so one that still stands was made for the account as it is now. Afterwards every token has a version,
 * and a later reset can't be undone by running this again.
 */
export async function giveVersions(): Promise<number> {
  const old = { token_version: { $exists: false }, revoked_at: { $exists: false } };
  const owners = [...new Set((await ApiToken.find(old).select('user_id').lean()).map((t) => String(t.user_id)))];
  let given = 0;
  for (const u of await User.find({ _id: { $in: owners } }).select('token_version').lean()) {
    given += (await ApiToken.updateMany({ ...old, user_id: String(u._id) }, { $set: { token_version: u.token_version ?? 0 } })).modifiedCount;
  }
  return given;
}

/** Create a token for a user. Returns the token text (shown once) and its stored record. */
export async function issueToken(userId: string, name: string, scopes: unknown, expiresDays?: number, sessionVersion?: number) {
  const owner = await User.findById(userId).select('token_version deleted_at').lean();
  const version = owner?.token_version ?? 0;
  if (!owner || owner.deleted_at || (sessionVersion !== undefined && sessionVersion !== version)) {
    throw Object.assign(new Error('Sign in again to create a token.'), { status: 401 });
  }
  const current = { user_id: userId, revoked_at: { $exists: false }, ...versionFilter(version) };
  const active = await ApiToken.countDocuments(current);
  const tooMany = () => Object.assign(new Error(`At most ${MAX_ACTIVE_PER_USER} active tokens.`), { status: 409 });
  if (active >= MAX_ACTIVE_PER_USER) throw tooMany();
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
  const doc = await ApiToken.create({
    _id: `tok_${crypto.randomUUID()}`,
    user_id: userId, token_version: version,
    name: String(name || 'token').trim().slice(0, 80) || 'token',
    prefix: token.slice(0, 8),
    hash: hashToken(token),
    scopes: cleanScopes(scopes),
    ...(expiresDays && expiresDays > 0 && { expires_at: new Date(Date.now() + Math.min(expiresDays, 3650) * 864e5) }),
  });
  // Asked for at the same time, several can pass the check above: the newest ones over the limit go again.
  const oldest = await ApiToken.find(current).sort({ created_at: 1, _id: 1 }).limit(MAX_ACTIVE_PER_USER).select('_id').lean();
  if (!oldest.some((t) => t._id === doc._id)) { await ApiToken.deleteOne({ _id: doc._id }); throw tooMany(); }
  return { token, record: publicToken(doc.toObject()) };
}

function publicToken(t: IApiToken) {
  return {
    id: t._id, name: t.name, prefix: t.prefix, scopes: t.scopes, created_at: t.created_at,
    last_used_at: t.last_used_at ?? null, expires_at: t.expires_at ?? null, revoked_at: t.revoked_at ?? null,
  };
}

// ── Request auth ───────────────────────────────────────────────────────────────────────────────

interface Resolved { tokenId: string; userId: string; scopes: Scope[]; jwt: string; meta: ReturnType<typeof publicToken> }
const lastUsedWrites = new Map<string, number>();

async function resolve(token: string): Promise<Resolved | null> {
  const h = hashToken(token);
  // Always read the owner version, including after a reset on another worker.
  const now = Date.now();
  const t = await ApiToken.findOne({ hash: h }).lean() as IApiToken | null;
  if (!t || t.revoked_at || (t.expires_at && t.expires_at.getTime() <= now)) return null;
  const user = await User.findById(t.user_id);
  if (!user || user.deleted_at || (user.token_version ?? 0) !== (t.token_version ?? 0)) return null;
  // Seconds, as in the JWT: both end with the token itself.
  const exp = Math.floor(Math.min(now + 5 * 60_000, t.expires_at?.getTime() ?? Infinity) / 1000);
  if (exp * 1000 <= now) return null;
  const signed = jwt.sign({ ...buildJwtPayload(user), via: 'pat', pat_id: t._id, exp }, JWT_SECRET);
  const value: Resolved = { tokenId: t._id, userId: t.user_id, scopes: t.scopes, jwt: signed, meta: publicToken(t) };
  return value;
}

/** Record revocation for display. Authorization already checks the version. */
export async function markResetTokens(userId: string, previousVersion: number): Promise<void> {
  await ApiToken.updateMany({ user_id: userId, revoked_at: { $exists: false }, ...versionFilter(previousVersion) },
    { $set: { revoked_at: new Date() } });
}

/** Work that starts later than it was asked for: is the token or login it was asked with still good? */
export async function stillAllowed(auth: JwtPayload & { via?: string; pat_id?: string }): Promise<boolean> {
  if (!await stillSignedIn(auth)) return false;
  if (auth.via !== 'pat') return true;
  const t = await ApiToken.findOne({ _id: auth.pat_id }).lean() as IApiToken | null;
  if (!t || t.user_id !== auth.id || (t.token_version ?? 0) !== (auth.sv ?? 0)) return false;
  const owner = await User.findById(t.user_id).select('token_version deleted_at').lean();
  return !!owner && !owner.deleted_at && (owner.token_version ?? 0) === (t.token_version ?? 0) && !t.revoked_at && !(t.expires_at && t.expires_at.getTime() <= Date.now());
}

/** The path as the router reads it: any letter case, any number of slashes at the end. */
export const routePath = (url: string) => url.split('?')[0].toLowerCase().replace(/\/+$/, '');

/** Paths a token may never use, whatever its scopes. `path` comes from routePath. */
export function forbiddenPath(method: string, path: string): boolean {
  if (path.startsWith('/api/admin')) return true;
  if (path.startsWith('/api/tokens')) return !(method === 'GET' && path === '/api/tokens/me');
  if (path.startsWith('/api/auth')) return true; // account + login routes (some mint long-lived JWTs)
  if (/^\/api\/(vault|mydrops\/[^/]+\/(enc|passphrase))(\/|$)/.test(path)) return true; // vault keys
  if (path.startsWith('/api/telegram')) return true; // lists the owner's Telegram chats
  return false;
}

const LINK_WRITE = /^\/api\/(links(\/|$)|(mydrops|folders)\/[^/]+\/links(\/|$))/;
/** Null when the scopes allow this request, else the scope it needs. */
export function missingScope(method: string, path: string, scopes: readonly string[]): Scope | null {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return scopes.includes('files:read') ? null : 'files:read';
  if (scopes.includes('files:write')) return null;
  if (!LINK_WRITE.test(path)) return 'files:write';
  return scopes.includes('share') ? null : 'share';
}

/** Express middleware: turn `Authorization: Bearer vbp_…` into the owner's short-lived JWT. */
export async function patAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith(`Bearer ${TOKEN_PREFIX}`)) return next();
  const token = header.slice(7).trim();
  try {
    const r = await resolve(token);
    if (!r) return res.status(401).json({ error: 'Invalid, expired or revoked access token.', code: 'invalid_token' });
    const path = routePath(req.originalUrl || req.url);
    if (forbiddenPath(req.method, path)) {
      return res.status(403).json({ error: 'Access tokens cannot use this endpoint.', code: 'token_forbidden' });
    }
    const missing = missingScope(req.method, path, r.scopes);
    if (missing) return res.status(403).json({ error: `This token lacks the ${missing} scope.`, code: 'insufficient_scope' });
    req.headers.authorization = `Bearer ${r.jwt}`;
    (req as any).pat = r.meta;
    const last = lastUsedWrites.get(r.tokenId) ?? 0;
    if (Date.now() - last > 60_000) {
      lastUsedWrites.set(r.tokenId, Date.now());
      ApiToken.updateOne({ _id: r.tokenId }, { last_used_at: new Date() }).catch(() => {});
    }
    next();
  } catch (err) {
    console.error('[pat] auth error:', (err as any)?.message);
    res.status(500).json({ error: 'Could not check the access token.' });
  }
}

// ── Routes: /api/tokens ────────────────────────────────────────────────────────────────────────

const router = Router();

/** Signed-in session only (not a token): managing tokens. */
function sessionAuth(req: Request, res: Response) {
  const auth = extractAuth(req) as any;
  if (!auth) { res.status(401).json({ error: 'Authentication required' }); return null; }
  if (auth.via === 'pat') { res.status(403).json({ error: 'Access tokens cannot manage tokens.', code: 'token_forbidden' }); return null; }
  return auth;
}

// GET /tokens/me — who this token (or session) is. The CLI's `login` and `whoami`.
router.get('/me', async (req, res) => {
  const auth = extractAuth(req) as any;
  if (!auth) return res.status(401).json({ error: 'Authentication required', code: 'invalid_token' });
  const user = await User.findById(auth.id).select('email first_name').lean() as any;
  if (!user) return res.status(401).json({ error: 'Authentication required', code: 'invalid_token' });
  res.json({ user: { id: auth.id, email: user.email ?? null, first_name: user.first_name }, token: (req as any).pat ?? null });
});

router.get('/', async (req, res) => {
  const auth = sessionAuth(req, res); if (!auth) return;
  const list = await ApiToken.find({ user_id: auth.id }).sort({ created_at: -1 }).lean() as IApiToken[];
  res.json({ tokens: list.filter(t => t.revoked_at || (t.token_version ?? 0) === (auth.sv ?? 0)).map(publicToken), scopes: SCOPES });
});

router.post('/', async (req, res) => {
  const auth = sessionAuth(req, res); if (!auth) return;
  try {
    // A token outlives the login that makes it: whoever asks shows first that the account is theirs (POST /auth/confirm).
    if (!await isConfirmed(auth)) return res.status(403).json({ error: 'Confirm it’s you first. Reload the page if it doesn’t ask.', code: 'confirm_needed' });
    const days = Number(req.body?.expires_days);
    const { token, record } = await issueToken(auth.id, req.body?.name, req.body?.scopes, Number.isFinite(days) ? days : undefined, auth.sv ?? 0);
    res.status(201).json({ token, ...record });
  } catch (err: any) {
    res.status(err?.status ?? 500).json({ error: err?.status ? err.message : 'Could not create the token.' });
  }
});

router.delete('/:id', async (req, res) => {
  const auth = sessionAuth(req, res); if (!auth) return;
  const r = await ApiToken.updateOne({ _id: req.params.id, user_id: auth.id, revoked_at: { $exists: false } }, { revoked_at: new Date() });
  if (!r.matchedCount) return res.status(404).json({ error: 'Token not found.' });
  res.json({ success: true });
});

export default router;
