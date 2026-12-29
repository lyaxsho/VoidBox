/**
 * shareLinks.ts — independent share links (Phase 5).
 *
 * A drop can have many links, each with its own token, label, expiry, optional password and
 * download cap. Links follow the drop's access setting (sharing.ts): on Restricted they are kept but
 * off, and they work again when the owner picks another setting. Making a link on a Restricted drop
 * moves it to "links". The drop's own address (/file/:slug) opens for everyone only on "link".
 *
 * A link can also open a folder or several files (setLinks.ts): same options, one count per file or ZIP.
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
import { ShareLink, linkState, type IShareLink, type LinkState } from './shareLinkModel.js';
export { ShareLink, linkState, type IShareLink, type LinkState };
import { contentsOf, isSet, openedBy, shownFolders, type SetContents, type SetSpec } from './setLinks.js';
import { linkZipFree, streamZip, TooMany, ZIP_BUSY, zipPath, type ZipEntry } from './folders.js';
import { openId, sealId } from './sealedIds.js';
import { countDownload, partsOf, streamDrop, downloadLimiter, openingKey, readDrop, readWhole, refusedToPage } from './routes.js';
import { hasFreeDownload, isReading, recordOpening } from './openings.js';
import { Budget, takeBudgets } from './budget.js';
import { FOLDERS, LINK_PASSWORDS } from './limits.js';
import { LOCAL_DEV } from './mode.js';
import { protectBytes, thumbnailBytes } from './safeServe.js';
import { shownText } from './shownText.js';

export const BCRYPT_COST = 12;
export const MAX_TRIES = LINK_PASSWORDS.perAddress.max;
export const TRY_WINDOW_MS = LINK_PASSWORDS.perAddress.ms;
export const GRANT_MS = 30 * 60_000;
const DEFAULT_DAYS = 7;
const MAX_LINKS_PER_DROP = 50;
const MAX_FILE_SETS = 500;

export const newToken = () => crypto.randomBytes(16).toString('hex');
export const TOKEN_RE = /^[0-9a-f]{32}$/;

// ── Password tries: reserved before bcrypt ────────────────────────────────────────────────────
const budgets = {
  address: new Budget('link-address', LINK_PASSWORDS.perAddress.max, LINK_PASSWORDS.perAddress.ms),
  hour: new Budget('link-hour', LINK_PASSWORDS.perAddressHour.max, LINK_PASSWORDS.perAddressHour.ms),
  link: new Budget('link-all', LINK_PASSWORDS.perLink.max, LINK_PASSWORDS.perLink.ms),
};
/** Take one try for this link from this address. null when allowed, else ms until the next one is. */
export async function reserveTry(token: string, now = Date.now(), who = '') {
  const key: [string, string] = [token, who];
  return await takeBudgets([[budgets.address, key], [budgets.hour, key], [budgets.link, token]], now) || null;
}
export async function triesLeft(token: string, now = Date.now(), who = '') {
  const key: [string, string] = [token, who];
  return Math.min(...await Promise.all([budgets.address.left(key, now), budgets.hour.left(key, now), budgets.link.left(token, now)]));
}
/** After a right password this address starts fresh. A new password resets everybody. */
export async function resetTries(token: string, who?: string) {
  await Promise.all([budgets.address, budgets.hour].map(b =>
    who === undefined ? b.forgetGroup(token) : b.forget([token, who])));
  if (who === undefined) await budgets.link.forget(token);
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
    last_used_at: l.last_used_at ?? null, state: linkState(l),
    ...(isSet(l) && { kind: l.folder_id ? 'folder' : 'files', folder_id: l.folder_id ?? null, title: l.title ?? '' }), ...extra,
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

// ── Links to a folder or to several files (setLinks.ts) ──────────────────────────────────────────
const slugList = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128))] : []);
const tooMany = (n: number) => n > FOLDERS.linkFiles && { error: `Up to ${FOLDERS.linkFiles} files at a time.`, code: 'too_many' };

/** What the Share dialog tells before anything is shared: how much, what is Restricted, what can't be in a link. */
async function setSummary(userId: string, set: SetContents, asked?: string[]) {
  const shut = set.files.filter((f) => !f.open), slugs = shut.map((f) => f.slug);
  // Included files are off Restricted, so the links they already had work again too.
  const waiting = slugs.length ? (await ShareLink.find({ user_id: userId, slug: { $in: slugs }, revoked_at: null }).lean() as IShareLink[]).filter((l) => linkState(l) === 'active').length : 0;
  const deep = set.files.filter((f) => set.root && f.folder_id !== set.root._id), dirs = new Set(deep.map((f) => f.folder_id));
  return {
    name: set.root?.name ?? '', files: set.files.length, bytes: set.files.reduce((n, f) => n + f.size, 0),
    deeper: { files: deep.length, folders: dirs.size, name: dirs.size === 1 ? set.folders.find((f) => dirs.has(f._id))?.name ?? '' : '' },
    restricted: shut.map((f) => ({ slug: f.slug, name: f.name, people: f.people })), sealed: set.sealed, waiting,
    not_yours: asked ? asked.length - set.files.length - set.sealed : 0,
  };
}
/** Take the files the owner chose to include off Restricted. Only those they were shown, and only what is in the set. */
async function include(set: SetContents, wanted: string[]) {
  const ask = new Set(wanted), slugs = set.files.filter((f) => !f.open && ask.has(f.slug)).map((f) => f.slug);
  if (slugs.length) await File.updateMany({ slug: { $in: slugs } }, { $set: { access: 'links' } });
  for (const f of set.files) if (ask.has(f.slug)) f.open = true;
}
const setFailed = (res: Response, err: any, what: string) => {
  if (err instanceof TooMany) return void res.status(413).json({ error: `A link holds up to ${FOLDERS.zipEntries.toLocaleString('en')} files.`, code: 'too_many' });
  console.error(`[links] ${what}:`, err?.message);
  res.status(500).json({ error: 'Something went wrong. Try again.' });
};

async function makeSetLink(req: Request, res: Response, userId: string, spec: SetSpec) {
  const body = req.body ?? {}, want = slugList(body.include);
  const over = tooMany(want.length); if (over) return void res.status(400).json(over);
  let expires = parseExpiry(body);
  if (expires === 'bad') return void res.status(400).json({ error: 'Bad expiry.' });
  if (expires === undefined) expires = parseExpiry({ expires_in_days: DEFAULT_DAYS }) as Date;
  const max = parseMax(body.max_downloads);
  if (max === 'bad') return void res.status(400).json({ error: 'Max downloads must be a whole number above 0.' });
  const pw = parsePassword(body.password);
  if (pw === 'bad') return void res.status(400).json({ error: `Password must be ${LINK_PASSWORDS.minLength} to 128 characters.` });
  const [set] = await contentsOf(userId, [spec]);
  if (!set) return void res.status(404).json({ error: 'This folder can’t be shared: it is gone or encrypted.', code: 'removed' });
  if (await ShareLink.countDocuments({ user_id: userId, revoked_at: null, ...(spec.folder_id ? { folder_id: spec.folder_id } : { slugs: { $exists: true } }) }) >= (spec.folder_id ? MAX_LINKS_PER_DROP : MAX_FILE_SETS)) {
    return void res.status(409).json({ error: spec.folder_id ? `At most ${MAX_LINKS_PER_DROP} active links per folder.` : 'You have too many links to several files. Revoke some first.' });
  }
  const ask = new Set(want), slugs = set.files.filter((f) => f.open || ask.has(f.slug)).map((f) => f.slug);
  if (!spec.folder_id && !slugs.length) return void res.status(400).json({ error: 'None of these files can be in a link.', code: 'empty' });
  const password_hash = pw ? await bcrypt.hash(pw, BCRYPT_COST) : undefined;
  await include(set, want);
  const doc = await ShareLink.create({
    _id: `lnk_${crypto.randomUUID()}`, token: newToken(), user_id: userId, label: shownText(body.label).slice(0, 60), expires_at: expires, max_downloads: max ?? null,
    ...(spec.folder_id ? { folder_id: spec.folder_id } : { slugs, title: shownText(body.title).slice(0, 60) || `${slugs.length} ${slugs.length === 1 ? 'file' : 'files'}` }), ...(password_hash && { password_hash }),
  });
  res.status(201).json({ ...publicLink(doc.toObject()), ...(spec.folder_id && { summary: await setSummary(userId, set) }) });
}

// GET /folders/:id/links — a folder's links, and what they open.
router.get('/folders/:id/links', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  try {
    const [set] = await contentsOf(auth.id, [{ folder_id: req.params.id }]);
    if (!set) return res.status(404).json({ error: 'This folder can’t be shared: it is gone or encrypted.', code: 'removed' });
    const list = await ShareLink.find({ folder_id: req.params.id, user_id: auth.id }).sort({ created_at: -1 }).lean() as IShareLink[];
    res.json({ links: list.map((l) => publicLink(l)), summary: await setSummary(auth.id, set) });
  } catch (err) { setFailed(res, err, 'folder'); }
});
// POST /folders/:id/links {label?, expires_*?, password?, max_downloads?, include?: [slugs of Restricted files]}
router.post('/folders/:id/links', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  try { await makeSetLink(req, res, auth.id, { folder_id: req.params.id }); } catch (err) { setFailed(res, err, 'folder create'); }
});
// POST /folders/:id/links/include {slugs} — take Restricted files of this folder off Restricted.
router.post('/folders/:id/links/include', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  try {
    const slugs = slugList(req.body?.slugs), over = tooMany(slugs.length); if (over) return res.status(400).json(over);
    const [set] = await contentsOf(auth.id, [{ folder_id: req.params.id }]);
    if (!set) return res.status(404).json({ error: 'Folder not found', code: 'removed' });
    await include(set, slugs);
    res.json({ summary: await setSummary(auth.id, set) });
  } catch (err) { setFailed(res, err, 'include'); }
});
// POST /links/check {slugs} — the same summary for several files, before the link is made.
router.post('/links/check', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  try {
    const slugs = slugList(req.body?.slugs), over = tooMany(slugs.length); if (over) return res.status(400).json(over);
    if (!slugs.length) return res.status(400).json({ error: 'Pick the files to share.' });
    const [set] = await contentsOf(auth.id, [{ slugs }]);
    res.json({ summary: await setSummary(auth.id, set!, slugs) });
  } catch (err) { setFailed(res, err, 'check'); }
});
// POST /links {slugs, title?, label?, expires_*?, password?, max_downloads?, include?} — one link for several files. Files left out stay out.
router.post('/links', async (req, res) => {
  const auth = ownerAuth(req, res); if (!auth) return;
  try {
    const slugs = slugList(req.body?.slugs), over = tooMany(slugs.length); if (over) return res.status(400).json(over);
    if (!slugs.length) return res.status(400).json({ error: 'Pick the files to share.' });
    await makeSetLink(req, res, auth.id, { slugs });
  } catch (err) { setFailed(res, err, 'files create'); }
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
  const sets = list.filter(isSet);
  const inSet = new Map((await contentsOf(auth.id, sets).catch(() => [])).map((c, i) => [sets[i]._id, c]));
  const slugs = [...new Set(list.filter((l) => !isSet(l)).map((l) => l.slug))];
  const rows = await UserFile.find({ user_id: auth.id, slug: { $in: slugs } }, { slug: 1, name: 1, mimetype: 1, size: 1, trashed_at: 1 }).lean() as any[];
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const files = new Map((await File.find({ slug: { $in: slugs } }, { slug: 1, access: 1, storage_mode: 1 }).lean() as any[]).map((f) => [f.slug, f]));
  res.json({ links: list.map((l) => {
    if (isSet(l)) {
      const c = inSet.get(l._id), open = c?.files.filter((f) => f.open) ?? [];
      return publicLink(l, { off: false, file: null, set: c === undefined ? null : c && { name: c.root?.name ?? l.title ?? '', files: open.length, names: l.folder_id ? [] : open.slice(0, 50).map((f) => f.name) } });
    }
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
    if (pw !== undefined) { link.password_hash = pw ? await bcrypt.hash(pw, BCRYPT_COST) : undefined; await resetTries(link.token); }
    if (typeof body.title === 'string' && link.slugs?.length && shownText(body.title)) link.title = shownText(body.title).slice(0, 60);
    if (typeof body.label === 'string') link.label = shownText(body.label).slice(0, 60);
    if (body.revoked === false) link.revoked_at = null; // Undo
    if (body.revoked === true && !link.revoked_at) link.revoked_at = new Date();
    await link.save();
    res.json(publicLink(link.toObject(), { off: !isSet(link) && isOff(link.toObject(), file) }));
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

const gone = (res: Response, code: string, link?: IShareLink) => {
  res.status(410).json({ error: ENDED[code], code, ...(code === 'expired' && { expired_at: link?.expires_at }), ...(link && isSet(link) && { kind: link.folder_id ? 'folder' : 'files' }) });
  return null;
};
/** A link that works, or an answer already sent (404 / 410). */
async function findLink(req: Request, res: Response): Promise<IShareLink | null> {
  const token = String(req.params.token || '').toLowerCase();
  if (!TOKEN_RE.test(token)) { res.status(404).json({ error: 'Link not found.', code: 'not_found' }); return null; }
  const link = await ShareLink.findOne({ token }).lean() as IShareLink | null;
  if (!link) { res.status(404).json({ error: 'Link not found.', code: 'not_found' }); return null; }
  const state = linkState(link);
  // Used up, but this reader's count still covers them: a video goes on, and the page can be opened again.
  if (state !== 'active' && !(state === 'limit' && await isReading(req, openingKey(req)))) return gone(res, state, link);
  return link;
}
/** The drop of a link to one file. */
async function dropOf(res: Response, link: IShareLink): Promise<{ link: IShareLink; file: any } | null> {
  const [file, own] = await Promise.all([
    File.findOne({ slug: link.slug }).lean(),
    UserFile.findOne({ slug: link.slug, user_id: link.user_id }, { trashed_at: 1 }).lean() as any,
  ]);
  if (!file || !own || own.trashed_at) return gone(res, 'removed');
  if (effectiveAccess(file as any) === 'restricted') return gone(res, 'revoked'); // off, for whoever has it
  if ((file as any).expiry_at && new Date((file as any).expiry_at).getTime() <= Date.now()) return gone(res, 'expired');
  return { link, file };
}
async function openLink(req: Request, res: Response) {
  const link = await findLink(req, res);
  return link && dropOf(res, link);
}

const unlocked = (req: Request, link: IShareLink) => !link.password_hash || checkGrant(grantFrom(req, link.token), link.token, link.password_hash);

/** The whole list at once: ids only this link knows, names as the owner sees them. */
async function answerSet(req: Request, res: Response, link: IShareLink) {
  const [set] = await contentsOf(link.user_id, [link]);
  const files = set?.files.filter((f) => f.open) ?? [];
  if (!set || (!link.folder_id && !files.length)) return void gone(res, 'removed', link);
  const shared_by = await ownerName(link.user_id);
  if (!unlocked(req, link)) return void res.json({ needs_password: true, unlocked: false, shared_by });
  const id = (x: string) => sealId(link.token, x), dir = (f: string | null) => (set.root && f && f !== set.root._id ? id(f) : null);
  const pics = new Set(files.length ? await UserFile.find({ slug: { $in: files.map((f) => f.slug) }, user_id: link.user_id, thumbnail: { $exists: true, $nin: ['', null] } }).distinct('slug') as string[] : []);
  res.json({
    kind: link.folder_id ? 'folder' : 'files', needs_password: !!link.password_hash, unlocked: true, shared_by, title: set.root?.name ?? link.title ?? '',
    expires_at: link.expires_at ?? null, downloads_left: link.max_downloads ? Math.max(0, link.max_downloads - link.downloads) : null,
    folders: shownFolders(set).map((f) => ({ id: id(f._id), name: f.name, parent: dir(f.parent_id) })),
    files: files.map((f) => ({ id: id(f.slug), name: shownText(f.name), size: f.size, mimetype: f.mimetype, folder: dir(f.folder_id), has_thumbnail: pics.has(f.slug) })),
  });
}
/** The one file asked for with ?file= of a link to a folder or several files, or an answer already sent. */
async function memberOf(req: Request, res: Response, link: IShareLink) {
  const slug = openId(link.token, req.query.file), found = slug ? await openedBy(link, slug) : null;
  if (!found) res.status(404).json({ error: 'This file is no longer shared.', code: 'not_shared' });
  return found;
}

// GET /s/:token — what the link opens (name, size, type). One that needs its password says only that, and who shares it.
router.get('/s/:token', async (req, res) => {
  try {
    const l = await findLink(req, res); if (!l) return;
    if (isSet(l)) return await answerSet(req, res, l);
    const o = await dropOf(res, l); if (!o) return;
    const { link, file } = o;
    if (!unlocked(req, link)) return res.json({ needs_password: true, unlocked: false, shared_by: await ownerName(link.user_id) });
    res.json({
      label: link.label, needs_password: !!link.password_hash, unlocked: true, shared_by: await ownerName(link.user_id),
      expires_at: link.expires_at ?? null,
      downloads_left: link.max_downloads ? Math.max(0, link.max_downloads - link.downloads) : null,
      can_download: linkState(link) === 'active' || await hasFreeDownload(req, openingKey(req)),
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
    const link = await findLink(req, res); if (!link) return;
    if (!isSet(link) && !await dropOf(res, link)) return;
    if (!link.password_hash) return res.json({ grant: null, expires_at: null });
    const who = addressOf(req);
    const wait = await reserveTry(link.token, Date.now(), who);
    if (wait !== null) {
      res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
      return res.status(429).json({ error: 'Too many tries. Try again later.', code: 'locked', retry_after: Math.ceil(wait / 1000) });
    }
    const pw = typeof req.body?.password === 'string' ? req.body.password.slice(0, 128) : '';
    if (!pw || !await bcrypt.compare(pw, link.password_hash)) {
      return res.status(401).json({ error: 'Wrong password.', code: 'wrong_password', tries_left: await triesLeft(link.token, Date.now(), who) });
    }
    await resetTries(link.token, who);
    const { grant, exp } = makeGrant(link.token, link.password_hash);
    const secure = !LOCAL_DEV;
    res.setHeader('Set-Cookie', `${cookieName(link.token)}=${grant}; Max-Age=${GRANT_MS / 1000}; Path=/api/s/${link.token}; HttpOnly;${secure ? ' Secure; SameSite=None' : ' SameSite=Lax'}`);
    res.json({ grant, expires_at: new Date(exp) });
  } catch (err: any) {
    console.error('[links] unlock:', err?.message);
    res.status(500).json({ error: 'Could not check the password.' });
  }
});

/** Re-check the link as we record use. A policy change during the reservation requires a fresh request. */
async function takeOne(link: IShareLink, charge = true, operation?: string, deadline?: Date): Promise<boolean> {
  const now = new Date();
  if (operation && (!deadline || deadline.getTime() <= now.getTime())) return false;
  const policy = {
    _id: link._id, revoked_at: null, password_hash: link.password_hash ?? null,
    max_downloads: link.max_downloads ?? null,
    $or: [{ expires_at: null }, { expires_at: { $gt: now } }],
  };
  if (operation) {
    // A receipt and its debit are one MongoDB write. Retry never charges this intent twice.
    if (await ShareLink.exists({ ...policy, debit_receipts: { $elemMatch: { id: operation, until: { $gt: now } } } })) return true;
    await ShareLink.updateOne({ _id: link._id }, { $pull: { debit_receipts: { until: { $lte: now } } } });
  }
  const took = await ShareLink.updateOne({
    ...policy,
    ...(charge && link.max_downloads && { downloads: { $lt: link.max_downloads } }),
    ...(operation && { 'debit_receipts.id': { $ne: operation }, 'debit_receipts.999': { $exists: false } }),
  }, {
    ...(charge && { $inc: { downloads: 1 } }), $set: { last_used_at: now },
    ...(operation && { $push: { debit_receipts: { id: operation, until: deadline } } }),
  });
  if (took.matchedCount) return true;
  if (operation && await ShareLink.exists({ ...policy, debit_receipts: { $elemMatch: { id: operation, until: { $gt: now } } } })) return true;
  if (operation && await ShareLink.exists({ _id: link._id, 'debit_receipts.999': { $exists: true } })) throw new Error('Download accounting temporarily busy');
  return false;
}

const dropReceipt = (link: IShareLink, id: string) => ShareLink.updateOne({ _id: link._id }, { $pull: { debit_receipts: { id } } }).exec();

async function count(req: Request, res: Response, link: IShareLink, file: any): Promise<boolean> {
  const opening = await recordOpening(req, res, openingKey(req), file.size, {
    ...(link.max_downloads && { cookiePath: `/api/s/${link.token}` }),
    authorize: (charge, operation, deadline) => takeOne(link, charge, operation, deadline),
    settled: (operation) => dropReceipt(link, operation),
  });
  if (!opening) return false;
  if (opening.download) countDownload(file.slug);
  return true;
}

const linkPage = refusedToPage((req) => `/s/${encodeURIComponent(req.params.token)}`);

// GET /s/:token/download (?preview=1, ?grant=) — the bytes. ?check=1 only says whether a download would work, and counts nothing.
router.get('/s/:token/download', linkPage, downloadLimiter, async (req, res) => {
  try {
    const link = await findLink(req, res); if (!link) return;
    const slug = isSet(link) ? openId(link.token, req.query.file) : link.slug;
    const partsSoon = slug ? partsOf(slug).catch(() => undefined) : undefined; // read alongside the checks below, used only after them
    const one = isSet(link) ? null : await dropOf(res, link);
    if (!one && !isSet(link)) return;
    if (!unlocked(req, link)) return res.status(401).json({ error: 'This link needs its password.', code: 'password_required' });
    const found = one ? null : await memberOf(req, res, link);
    if (!one && !found) return;
    // In a set the owner's name for it counts; a link to one file keeps the file's own.
    const file = one ? one.file : { ...found!.file, name: found!.row.name };
    if (req.query.check === '1') {
      if (linkState(link) !== 'active' && !await hasFreeDownload(req, openingKey(req))) return void gone(res, 'limit', link);
      return res.json({ ok: true });
    }
    const auth = extractAuth(req);
    const isOwner = !!auth && auth.id === link.user_id;
    if (!isOwner && !await count(req, res, link, file)) return res.status(410).json({ error: ENDED.limit, code: 'limit' });
    await streamDrop(req, res, file, 'viewer', null, await partsSoon);
  } catch (err: any) {
    console.error('[links] download:', err?.message);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to download file.' });
    else res.destroy();
  }
});

/** The most of a text that shows for free on a link with a limit: a few lines, and never more than a third of it. */
const PEEK = { chars: 600, share: 1 / 3, readBytes: 1024 * 1024 };
const TEXT_NAME = /\.(txt|md|markdown|csv|tsv|json|log|xml|ya?ml|html?|css|jsx?|tsx?|py|java|c|cpp|h|go|rs|rb|php|sh|sql)$/i;

// GET /s/:token/peek?file= — the start of a text, for a link with a download limit. Not counted: it is not the file.
router.get('/s/:token/peek', downloadLimiter, readWhole, async (req, res) => {
  try {
    const link = await findLink(req, res); if (!link) return;
    if (linkState(link) !== 'active') return void gone(res, 'limit', link);
    const one = isSet(link) ? null : await dropOf(res, link);
    if (!one && !isSet(link)) return;
    if (!unlocked(req, link)) return res.status(401).json({ error: 'This link needs its password.', code: 'password_required' });
    const found = one ? null : await memberOf(req, res, link);
    if (!one && !found) return;
    const file = one ? one.file : found!.file;
    const text = file.mimetype !== ENC_MIME && (/^text\//.test(file.mimetype ?? '') || TEXT_NAME.test(file.name ?? ''));
    if (!text || file.size > PEEK.readBytes) return res.json({ text: null });
    const bytes = await readDrop(file, 'viewer', null);
    if (bytes.includes(0)) return res.json({ text: null });
    const all = [...bytes.toString('utf8')];
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ text: all.slice(0, Math.min(PEEK.chars, Math.floor(all.length * PEEK.share))).join('') || null });
  } catch (err: any) {
    console.error('[links] peek:', err?.message);
    if (!res.headersSent) res.json({ text: null });
  }
});

// GET /s/:token/thumb?file= — a small picture for the list, or of the one file. Not counted: it is not the file.
router.get('/s/:token/thumb', async (req, res) => {
  try {
    const link = await findLink(req, res); if (!link) return;
    if (!unlocked(req, link)) return res.status(404).end();
    let thumbnail: string | undefined;
    if (isSet(link)) {
      const found = await memberOf(req, res, link); if (!found) return;
      thumbnail = found.row.thumbnail;
    } else {
      // Of a text or a document the small picture can be all there is to read: pictures and videos only.
      const o = await dropOf(res, link); if (!o) return;
      if (linkState(link) !== 'active' || !/^(image|video)\//.test(o.file.mimetype ?? '')) return res.status(404).end();
      thumbnail = (await UserFile.findOne({ slug: link.slug, user_id: link.user_id }, { thumbnail: 1 }).lean() as any)?.thumbnail;
    }
    const image = thumbnailBytes(thumbnail);
    if (!image) return res.status(404).end();
    res.setHeader('Content-Type', image.type);
    res.setHeader('Cache-Control', 'private, max-age=300');
    protectBytes(res);
    res.end(image.bytes);
  } catch { if (!res.headersSent) res.status(500).end(); }
});

// GET /s/:token/zip (?folder=, ?grant=) — everything, or one folder of it, as one ZIP: one download. ?check=1 only says whether it would work.
router.get('/s/:token/zip', linkPage, downloadLimiter, async (req, res) => {
  try {
    const link = await findLink(req, res); if (!link) return;
    if (!isSet(link)) return res.status(404).json({ error: 'This link opens one file.', code: 'not_found' });
    if (!unlocked(req, link)) return res.status(401).json({ error: 'This link needs its password.', code: 'password_required' });
    const [set] = await contentsOf(link.user_id, [link]);
    if (!set) return gone(res, 'removed', link);
    const top = req.query.folder ? openId(link.token, req.query.folder) : set.root?._id ?? null;
    const byId = new Map(set.folders.map((f) => [f._id, f]));
    if (req.query.folder && (!top || !byId.has(top))) return res.status(404).json({ error: 'This folder is no longer shared.', code: 'not_shared' });
    // The path below `top`, or null for a file that isn't in it.
    const pathOf = (id: string | null): string | null => {
      const parts: string[] = [];
      for (let f = id ? byId.get(id) : undefined, d = 0; f && d < 256; f = f.parent_id ? byId.get(f.parent_id) : undefined, d++) { if (f._id === top) return parts.join('/'); parts.unshift(f.name); }
      return null;
    };
    const used = new Set<string>(), entries: ZipEntry[] = [];
    for (const f of set.files) {
      const dir = top ? pathOf(f.folder_id) : '';
      if (f.open && dir !== null) entries.push({ slug: f.slug, path: zipPath(used, dir, f), size: f.size });
    }
    if (!entries.length) return res.status(404).json({ error: 'There is nothing here to download.', code: 'empty' });
    const who = `${link.token} ${addressOf(req)}`;
    if (req.query.check === '1') return linkZipFree(who) ? res.json({ files: entries.length, bytes: entries.reduce((n, e) => n + e.size, 0) }) : res.status(429).json(ZIP_BUSY);
    const auth = extractAuth(req), isOwner = !!auth && auth.id === link.user_id;
    await streamZip(req, res, link.user_id, `${(top && byId.get(top)?.name) || link.title || 'VoidBox'}.zip`, entries, [], 0, {
      who, start: async () => isOwner || !!await recordOpening(req, res, openingKey(req),
        entries.reduce((total, entry) => total + entry.size, 0), {
          ...(link.max_downloads && { cookiePath: `/api/s/${link.token}` }),
          authorize: (charge, operation, deadline) => takeOne(link, charge, operation, deadline),
          settled: (operation) => dropReceipt(link, operation),
        }),
      // Between files the owner may have revoked the link, or made a file Restricted.
      still: async (slug) => !!await ShareLink.exists({ _id: link._id, revoked_at: null }) && !!await openedBy(link, slug),
    });
  } catch (err: any) {
    if (!res.headersSent) setFailed(res, err, 'zip');
    else { console.error('[links] zip:', err?.message); res.destroy(); }
  }
});

export default router;
