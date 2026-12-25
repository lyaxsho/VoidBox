/**
 * shareLinks.ts — independent share links (Phase 5).
 *
 * A drop can have many links, each with its own token, label, expiry, optional password and
 * download cap. Links follow the drop's access setting (sharing.ts): on Restricted they are kept but
 * off, and they work again when the owner picks another setting. Making a link on a Restricted drop
 * moves it to "links". The drop's own address (/file/:slug) opens for everyone only on "link".
 *
 * Passwords: bcrypt cost 12. At most 5 tries per link and address in 5 minutes, reserved BEFORE bcrypt
 * runs, so parallel guesses can't slip past the cap; a much higher cap holds for a link over all addresses. A right password gives a 30-minute grant, signed
 * over sha256(token + password hash): changing or removing the password ends every old grant. The
 * grant is set as an httpOnly cookie and also returned, because the app and the API live on
 * different sites (browsers may drop third-party cookies) and the CLI has no cookie jar.
 *
 * Ended links (expired, revoked, download cap reached, drop gone) answer 410 with a code.
 */
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { Router, type Request, type Response } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import mongoose, { Schema } from 'mongoose';
import { File, User, UserFile } from './models.js';
import { ENC_MIME } from './vault.js';
import { extractAuth, JWT_SECRET } from './jwtAuth.js';
import { effectiveAccess, ownerName } from './sharing.js';
import { ShareLink, type IShareLink } from './shareLinkModel.js';
export { ShareLink, type IShareLink };
import { streamDrop, downloadLimiter, openingKey } from './routes.js';
import { begin, goOn, isDownload, isReading, oneByOne } from './openings.js';
import { Budget } from './fairQueue.js';
import { LINK_PASSWORDS } from './limits.js';
import { LOCAL_DEV } from './mode.js';
import { shownText } from './shownText.js';

export const BCRYPT_COST = 12;
export const MAX_TRIES = LINK_PASSWORDS.perAddress.max;
export const TRY_WINDOW_MS = LINK_PASSWORDS.perAddress.ms;
export const GRANT_MS = 30 * 60_000;
const DEFAULT_DAYS = 7;
const MAX_LINKS_PER_DROP = 50;

export const newToken = () => crypto.randomBytes(16).toString('hex');
export const TOKEN_RE = /^[0-9a-f]{32}$/;

export type LinkState = 'active' | 'expired' | 'revoked' | 'limit';
export function linkState(l: Pick<IShareLink, 'revoked_at' | 'expires_at' | 'max_downloads' | 'downloads'>, now = Date.now()): LinkState {
  if (l.revoked_at) return 'revoked';
  if (l.expires_at && new Date(l.expires_at).getTime() <= now) return 'expired';
  if (l.max_downloads && l.downloads >= l.max_downloads) return 'limit';
  return 'active';
}

// ── Password tries: reserved before bcrypt ────────────────────────────────────────────────────
const budgets = {
  address: new Budget(LINK_PASSWORDS.perAddress.max, LINK_PASSWORDS.perAddress.ms),
  hour: new Budget(LINK_PASSWORDS.perAddressHour.max, LINK_PASSWORDS.perAddressHour.ms),
  link: new Budget(LINK_PASSWORDS.perLink.max, LINK_PASSWORDS.perLink.ms),
};
/** Take one try for this link from this address. null when allowed, else ms until the next one is. */
export function reserveTry(token: string, now = Date.now(), who = ''): number | null {
  const key = `${token} ${who}`;
  const wait = Math.max(budgets.address.wait(key, now), budgets.hour.wait(key, now), budgets.link.wait(token, now));
  if (wait) return wait;
  budgets.address.take(key, now); budgets.hour.take(key, now); budgets.link.take(token, now);
  return null;
}
export const triesLeft = (token: string, now = Date.now(), who = '') =>
  Math.min(budgets.address.left(`${token} ${who}`, now), budgets.hour.left(`${token} ${who}`, now), budgets.link.left(token, now));
/** After a right password: this address starts fresh. After a new password (no `who`): everybody does. */
export function resetTries(token: string, who?: string) {
  for (const b of [budgets.address, budgets.hour]) b.forget(who === undefined ? `${token} ` : `${token} ${who}`, who === undefined);
  if (who === undefined) budgets.link.forget(token);
}
const addressOf = (req: Request) => ipKeyGenerator(req.ip || 'anon');

// ── Grants ────────────────────────────────────────────────────────────────────────────────────
const pwKey = (token: string, pwHash: string) => crypto.createHash('sha256').update(token + pwHash).digest('hex');
const sign = (key: string, exp: number) => crypto.createHmac('sha256', JWT_SECRET).update(`${key}.${exp}`).digest('base64url');
export function makeGrant(token: string, pwHash: string, now = Date.now()): { grant: string; exp: number } {
  const exp = now + GRANT_MS;
  return { grant: `${exp.toString(36)}.${sign(pwKey(token, pwHash), exp)}`, exp };
}
export function checkGrant(grant: string | undefined, token: string, pwHash: string, now = Date.now()): boolean {
  if (!grant) return false;
  const [e, mac] = grant.split('.');
  const exp = parseInt(e, 36);
  if (!mac || !Number.isFinite(exp) || exp <= now) return false;
  const want = Buffer.from(sign(pwKey(token, pwHash), exp));
  const got = Buffer.from(mac);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const cookieName = (token: string) => `vb_sl_${token.slice(0, 12)}`;
function grantFrom(req: Request, token: string): string | undefined {
  const q = req.query.grant; if (typeof q === 'string') return q;
  const h = req.headers['x-link-grant']; if (typeof h === 'string') return h;
  const m = (req.headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${cookieName(token)}=([^;]+)`));
  return m?.[1];
}

/** A link that would work, but its drop is Restricted. */
const isOff = (l: IShareLink, file: any) => !!file && linkState(l) === 'active' && effectiveAccess(file) === 'restricted';

/**
 * Once: links used to open Restricted drops too. Those drops become "links", so the links people already
 * have keep working. Only once, because from then on an owner's Restricted means its links are off.
 */
export async function openLinkedDrops(): Promise<number> {
  const marks = mongoose.connection.collection<{ _id: string; at: Date }>('migrations');
  if (await marks.findOne({ _id: 'access-links' })) return 0;
  const live = (await ShareLink.find({ revoked_at: null }).lean() as IShareLink[]).filter((l) => linkState(l) === 'active');
  const files = await File.find({ slug: { $in: [...new Set(live.map((l) => l.slug))] } }, { slug: 1, access: 1, storage_mode: 1 }).lean() as any[];
  const slugs = files.filter((f) => effectiveAccess(f) === 'restricted').map((f) => f.slug);
  if (slugs.length) await File.updateMany({ slug: { $in: slugs } }, { $set: { access: 'links' } });
  await marks.insertOne({ _id: 'access-links', at: new Date() });
  return slugs.length;
}

// ── Helpers ───────────────────────────────────────────────────────────────────────────────────
function publicLink(l: IShareLink, extra: Record<string, unknown> = {}) {
  return {
    id: l._id, token: l.token, slug: l.slug, label: l.label, url_path: `/s/${l.token}`,
    has_password: !!l.password_hash, expires_at: l.expires_at ?? null, revoked_at: l.revoked_at ?? null,
    max_downloads: l.max_downloads ?? null, downloads: l.downloads, created_at: l.created_at,
    last_used_at: l.last_used_at ?? null, state: linkState(l), ...extra,
  };
}

function ownerAuth(req: Request, res: Response) {
  const auth = extractAuth(req);
  if (!auth) { res.status(401).json({ error: 'Authentication required' }); return null; }
  return auth;
}

/** Expiry from a request: undefined = not given, null = never, Date otherwise. Capped at the drop's expiry. */
function parseExpiry(body: any, dropExpiry?: Date | null): Date | null | undefined | 'bad' {
  let at: Date | null | undefined;
  if (body?.expires_at === null || body?.expires_in_days === null || body?.expires_in_days === 0) at = null;
  else if (body?.expires_at !== undefined) { at = new Date(body.expires_at); if (isNaN(at.getTime())) return 'bad'; }
  else if (body?.expires_in_days !== undefined) {
    const d = Number(body.expires_in_days);
    if (!Number.isFinite(d) || d < 0 || d > 3650) return 'bad';
    at = new Date(Date.now() + d * 864e5);
  }
  if (at !== undefined && dropExpiry && (at === null || at > dropExpiry)) at = new Date(dropExpiry);
  return at;
}
function parseMax(v: unknown): number | null | undefined | 'bad' {
  if (v === undefined) return undefined;
  if (v === null || v === 0 || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 1_000_000 ? n : 'bad';
}
function parsePassword(v: unknown): string | null | undefined | 'bad' {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  return typeof v === 'string' && v.length >= LINK_PASSWORDS.minLength && v.length <= 128 ? v : 'bad';
}

// ── Owner routes ──────────────────────────────────────────────────────────────────────────────
const router = Router();

// GET /mydrops/:slug/links — this drop's links.
router.get('/mydrops/:slug/links', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  if (!await UserFile.exists({ slug: req.params.slug, user_id: auth.id })) return res.status(404).json({ error: 'Drop not found.' });
  const file = await File.findOne({ slug: req.params.slug }, { access: 1, storage_mode: 1 }).lean();
  const list = await ShareLink.find({ slug: req.params.slug, user_id: auth.id }).sort({ created_at: -1 }).lean() as IShareLink[];
  res.json({ links: list.map((l) => publicLink(l, { off: isOff(l, file) })) });
});

// POST /mydrops/:slug/links {label?, expires_in_days?|expires_at?, password?, max_downloads?}
router.post('/mydrops/:slug/links', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  try {
    const own = await UserFile.findOne({ slug: req.params.slug, user_id: auth.id }).lean() as any;
    if (!own || own.trashed_at) return res.status(404).json({ error: 'Drop not found.' });
    if (own.mimetype === ENC_MIME) return res.status(400).json({ error: 'Encrypted files are shared with their own link and a passphrase.', code: 'encrypted' });
    const file = await File.findOne({ slug: req.params.slug }, { expiry_at: 1, access: 1, storage_mode: 1 }).lean() as any;
    if (!file) return res.status(404).json({ error: 'Drop not found.' });
    const body = req.body ?? {};
    let expires = parseExpiry(body, file.expiry_at);
    if (expires === 'bad') return res.status(400).json({ error: 'Bad expiry.' });
    if (expires === undefined) expires = parseExpiry({ expires_in_days: DEFAULT_DAYS }, file.expiry_at) as Date;
    const max = parseMax(body.max_downloads);
    if (max === 'bad') return res.status(400).json({ error: 'Max downloads must be a whole number above 0.' });
    const pw = parsePassword(body.password);
    if (pw === 'bad') return res.status(400).json({ error: `Password must be ${LINK_PASSWORDS.minLength} to 128 characters.` });
    if (await ShareLink.countDocuments({ slug: req.params.slug, user_id: auth.id, revoked_at: null }) >= MAX_LINKS_PER_DROP) {
      return res.status(409).json({ error: `At most ${MAX_LINKS_PER_DROP} active links per drop.` });
    }
    const doc = await ShareLink.create({
      _id: `lnk_${crypto.randomUUID()}`, token: newToken(), slug: req.params.slug, user_id: auth.id,
      label: shownText(body.label).slice(0, 60), expires_at: expires, max_downloads: max ?? null,
      ...(pw && { password_hash: await bcrypt.hash(pw, BCRYPT_COST) }),
    });
    // A link nobody can open is useless: making one takes the drop off Restricted.
    const opened = effectiveAccess(file) === 'restricted';
    if (opened) await File.updateOne({ slug: req.params.slug }, { $set: { access: 'links' } });
    res.status(201).json(publicLink(doc.toObject(), { off: false, access: opened ? 'links' : effectiveAccess(file), was_restricted: opened }));
  } catch (err: any) {
    console.error('[links] create:', err?.message);
    res.status(500).json({ error: 'Could not create the link.' });
  }
});

/** Drops open to anyone at their own address (/file/:slug): that address is a link too. */
async function defaultLinks(userId: string) {
  const rows = await UserFile.find({ user_id: userId, trashed_at: null }, { slug: 1, name: 1, mimetype: 1, size: 1, created_at: 1 }).sort({ created_at: -1 }).lean() as any[];
  const open = new Map((await File.find({ slug: { $in: rows.map((r) => r.slug) }, $or: [{ access: 'link' }, { access: null, storage_mode: 'standard' }] },
    { slug: 1, expiry_at: 1, download_count: 1 }).lean() as any[]).map((f) => [f.slug, f]));
  return rows.filter((r) => { const f = open.get(r.slug); return f && !(f.expiry_at && new Date(f.expiry_at).getTime() <= Date.now()); })
    .slice(0, 1000).map((r) => ({ slug: r.slug, name: r.name, mimetype: r.mimetype, size: r.size, created_at: r.created_at,
      expires_at: open.get(r.slug).expiry_at ?? null, downloads: open.get(r.slug).download_count ?? 0 }));
}

// GET /links (?defaults=1: also the drops open to anyone at their own address) — all my links across drops, with the drop's name.
router.get('/links', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  const list = await ShareLink.find({ user_id: auth.id }).sort({ created_at: -1 }).limit(1000).lean() as IShareLink[];
  const slugs = [...new Set(list.map((l) => l.slug))];
  const rows = await UserFile.find({ user_id: auth.id, slug: { $in: slugs } }, { slug: 1, name: 1, mimetype: 1, size: 1, trashed_at: 1 }).lean() as any[];
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const files = new Map((await File.find({ slug: { $in: slugs } }, { slug: 1, access: 1, storage_mode: 1 }).lean() as any[]).map((f) => [f.slug, f]));
  res.json({ links: list.map((l) => {
    const f = bySlug.get(l.slug);
    return publicLink(l, { off: isOff(l, files.get(l.slug)), file: f ? { name: f.name, mimetype: f.mimetype, size: f.size, trashed: !!f.trashed_at } : null });
  }), ...(req.query.defaults === '1' && { default_links: await defaultLinks(auth.id) }) });
});

// PATCH /links/:id {label?, expires_*?, password? (null removes), max_downloads?, revoked?: false}
router.patch('/links/:id', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  try {
    const link = await ShareLink.findOne({ _id: req.params.id, user_id: auth.id });
    if (!link) return res.status(404).json({ error: 'Link not found.' });
    const body = req.body ?? {};
    const file = await File.findOne({ slug: link.slug }, { expiry_at: 1, access: 1, storage_mode: 1 }).lean() as any;
    const expires = parseExpiry(body, file?.expiry_at);
    if (expires === 'bad') return res.status(400).json({ error: 'Bad expiry.' });
    if (expires !== undefined) link.expires_at = expires;
    const max = parseMax(body.max_downloads);
    if (max === 'bad') return res.status(400).json({ error: 'Max downloads must be a whole number above 0.' });
    if (max !== undefined) link.max_downloads = max;
    const pw = parsePassword(body.password);
    if (pw === 'bad') return res.status(400).json({ error: `Password must be ${LINK_PASSWORDS.minLength} to 128 characters.` });
    if (pw !== undefined) { link.password_hash = pw ? await bcrypt.hash(pw, BCRYPT_COST) : undefined; resetTries(link.token); }
    if (typeof body.label === 'string') link.label = shownText(body.label).slice(0, 60);
    if (body.revoked === false) link.revoked_at = null; // Undo
    if (body.revoked === true && !link.revoked_at) link.revoked_at = new Date();
    await link.save();
    res.json(publicLink(link.toObject(), { off: isOff(link.toObject(), file) }));
  } catch (err: any) {
    console.error('[links] edit:', err?.message);
    res.status(500).json({ error: 'Could not change the link.' });
  }
});

// DELETE /links/:id — revoke (kept for the list and Undo).
router.delete('/links/:id', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  const link = await ShareLink.findOne({ _id: req.params.id, user_id: auth.id });
  if (!link) return res.status(404).json({ error: 'Link not found.' });
  if (!link.revoked_at) { link.revoked_at = new Date(); await link.save(); }
  res.json(publicLink(link.toObject()));
});

// POST /links/revoke {ids: []} — bulk revoke.
router.post('/links/revoke', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x: unknown) => typeof x === 'string').slice(0, 500) : [];
  if (!ids.length) return res.status(400).json({ error: 'No links given.' });
  const r = await ShareLink.updateMany({ _id: { $in: ids }, user_id: auth.id, revoked_at: null }, { revoked_at: new Date() });
  res.json({ revoked: r.modifiedCount });
});

// ── Public routes: /s/:token ──────────────────────────────────────────────────────────────────

const ENDED: Record<string, string> = {
  expired: 'This link has expired.', revoked: 'This link was turned off by its owner.',
  limit: 'This link reached its download limit.', removed: 'This file is no longer available.',
};

/** The link and its drop, or an answer already sent (404 / 410). */
async function openLink(req: Request, res: Response): Promise<{ link: IShareLink; file: any } | null> {
  const token = String(req.params.token || '').toLowerCase();
  if (!TOKEN_RE.test(token)) { res.status(404).json({ error: 'Link not found.', code: 'not_found' }); return null; }
  const link = await ShareLink.findOne({ token }).lean() as IShareLink | null;
  if (!link) { res.status(404).json({ error: 'Link not found.', code: 'not_found' }); return null; }
  const state = linkState(link);
  const gone = (code: string) => { res.status(410).json({ error: ENDED[code], code, ...(code === 'expired' && { expired_at: link.expires_at }) }); return null; };
  // Used up, but this reader's count still covers them: a video goes on, and the page can be opened again.
  if (state !== 'active' && !(state === 'limit' && isReading(req, openingKey(req)))) return gone(state);
  const [file, own] = await Promise.all([
    File.findOne({ slug: link.slug }).lean(),
    UserFile.findOne({ slug: link.slug, user_id: link.user_id }, { trashed_at: 1 }).lean() as any,
  ]);
  if (!file || !own || own.trashed_at) return gone('removed');
  if (effectiveAccess(file as any) === 'restricted') return gone('revoked'); // off, for whoever has it
  if ((file as any).expiry_at && new Date((file as any).expiry_at).getTime() <= Date.now()) return gone('expired');
  return { link, file };
}

const unlocked = (req: Request, link: IShareLink) => !link.password_hash || checkGrant(grantFrom(req, link.token), link.token, link.password_hash);

// GET /s/:token — what the link opens (name, size, type). One that needs its password says only that, and who shares it.
router.get('/s/:token', async (req, res) => {
  try {
    const o = await openLink(req, res); if (!o) return;
    const { link, file } = o;
    if (!unlocked(req, link)) return res.json({ needs_password: true, unlocked: false, shared_by: await ownerName(link.user_id) });
    res.json({
      label: link.label, needs_password: !!link.password_hash, unlocked: true, shared_by: await ownerName(link.user_id),
      expires_at: link.expires_at ?? null,
      downloads_left: link.max_downloads ? Math.max(0, link.max_downloads - link.downloads) : null,
      name: shownText(file.name), size: file.size, mimetype: file.mimetype, created_at: file.created_at,
      download_path: `/s/${link.token}/download`,
    });
  } catch (err: any) {
    console.error('[links] open:', err?.message);
    res.status(500).json({ error: 'Could not open the link.' });
  }
});

// POST /s/:token/unlock {password} → {grant, expires_at}
router.post('/s/:token/unlock', async (req, res) => {
  try {
    const o = await openLink(req, res); if (!o) return;
    const { link } = o;
    if (!link.password_hash) return res.json({ grant: null, expires_at: null });
    const who = addressOf(req);
    const wait = reserveTry(link.token, Date.now(), who);
    if (wait !== null) {
      res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
      return res.status(429).json({ error: 'Too many tries. Try again later.', code: 'locked', retry_after: Math.ceil(wait / 1000) });
    }
    const pw = typeof req.body?.password === 'string' ? req.body.password.slice(0, 128) : '';
    if (!pw || !await bcrypt.compare(pw, link.password_hash)) {
      return res.status(401).json({ error: 'Wrong password.', code: 'wrong_password', tries_left: triesLeft(link.token, Date.now(), who) });
    }
    resetTries(link.token, who);
    const { grant, exp } = makeGrant(link.token, link.password_hash);
    const secure = !LOCAL_DEV;
    res.setHeader('Set-Cookie', `${cookieName(link.token)}=${grant}; Max-Age=${GRANT_MS / 1000}; Path=/api/s/${link.token}; HttpOnly;${secure ? ' Secure; SameSite=None' : ' SameSite=Lax'}`);
    res.json({ grant, expires_at: new Date(exp) });
  } catch (err: any) {
    console.error('[links] unlock:', err?.message);
    res.status(500).json({ error: 'Could not check the password.' });
  }
});

/**
 * Counts what is about to be sent. With a limit, whoever reads bytes takes one: a preview or a piece only goes
 * free as part of a reading that was counted. Without one, only downloads are counted. False: the limit is reached.
 */
async function count(req: Request, res: Response, link: IShareLink, file: any): Promise<boolean> {
  const tight = !!link.max_downloads, key = openingKey(req);
  const going = goOn(req, res, key, file.size, tight), download = isDownload(req, going);
  const last_used_at = new Date();
  if (tight ? !going : download) {
    // Taken atomically, so parallel requests can't pass the limit.
    const took = await ShareLink.updateOne(
      { _id: link._id, revoked_at: null, $or: [{ max_downloads: null }, { $expr: { $lt: ['$downloads', '$max_downloads'] } }] },
      { $inc: { downloads: 1 }, $set: { last_used_at } });
    if (!took.modifiedCount) return false;
  } else ShareLink.updateOne({ _id: link._id }, { $set: { last_used_at } }).catch(() => {});
  if (!going) begin(req, res, key, file.size, { tight, ...(tight && { cookiePath: `/api/s/${link.token}` }) });
  if (download) await File.updateOne({ slug: link.slug }, { $inc: { download_count: 1 } });
  return true;
}

// GET /s/:token/download (?preview=1, ?grant=) — the bytes.
router.get('/s/:token/download', downloadLimiter, async (req, res) => {
  try {
    const o = await openLink(req, res); if (!o) return;
    const { link, file } = o;
    if (!unlocked(req, link)) return res.status(401).json({ error: 'This link needs its password.', code: 'password_required' });
    const auth = extractAuth(req);
    const isOwner = !!auth && auth.id === link.user_id;
    if (!isOwner && !await oneByOne(req, openingKey(req), () => count(req, res, link, file))) return res.status(410).json({ error: ENDED.limit, code: 'limit' });
    await streamDrop(req, res, file, 'viewer', null);
  } catch (err: any) {
    console.error('[links] download:', err?.message);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to download file.' });
    else res.destroy();
  }
});

export default router;
