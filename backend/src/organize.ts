/**
 * organize.ts — Phase 6: duplicates + instant copy, saved searches, organisation export/import.
 *
 * Duplicates use the Phase 1 whole-file SHA-256. The browser first asks which of its file sizes
 * already exist (cheap), hashes only those files, then looks the hash up. An instant copy is a new
 * File + UserFile (own slug, name, folder, expiry, links) pointing at the same Telegram messages;
 * both Files carry the same storage_ref and the bytes are deleted only with the last of them
 * (see bytesSharedElsewhere in noteStore.ts).
 */
import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import mongoose, { Schema } from 'mongoose';
import { shownName } from './shownText.js';
import { File, FileChunk, UserFile } from './models.js';
import { extractAuth } from './jwtAuth.js';
import { PLAIN_IN_VAULT } from './vault.js';
import { Folder, FOLDER_COLORS, FOLDER_ICONS, cleanFolderName, freeName, nameKey, newFolderId, resolveFolderTarget } from './folders.js';
import { COPIES, IMPORT } from './limits.js';
import { oneSave } from './noteStore.js';

const router = Router();

const SHA = /^[0-9a-f]{64}$/;
export const MAX_SAVED_SEARCHES = 20;
const MAX_TAGS = 12;

const safe = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((err) => {
    if (err?.code === 11000) return void res.status(409).json({ error: 'That already exists.', code: 'exists' });
    console.error('[organize]', err);
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong.' });
  });
};
function requireAuth(req: Request, res: Response) {
  const auth = extractAuth(req);
  if (!auth) { res.status(401).json({ error: 'Authentication required' }); return null; }
  return auth;
}
const live = () => ({ $or: [{ expiry_at: null }, { expiry_at: { $exists: false } }, { expiry_at: { $gt: new Date() } }] });

// ───────────────────────── duplicates ─────────────────────────

/** POST /mydrops/dupes/sizes { sizes: number[] } -> the sizes you already have a hashed drop of. */
router.post('/mydrops/dupes/sizes', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const sizes = Array.isArray(req.body?.sizes) ? req.body.sizes.map(Number).filter((n: number) => Number.isSafeInteger(n) && n >= 0).slice(0, 1000) : null;
  if (!sizes) return res.status(400).json({ error: 'sizes must be an array of byte counts' });
  const hits = sizes.length ? await UserFile.distinct('size', { user_id: auth.id, trashed_at: null, sha256: { $exists: true, $ne: '' }, size: { $in: sizes } }) : [];
  res.json({ sizes: hits });
}));

/** Finds the user's live, fully stored drop with this hash + size (oldest first), or null. */
export async function findDuplicate(userId: string, sha256: string, size: number) {
  const rows = await UserFile.find({ user_id: userId, trashed_at: null, sha256, size }).sort({ created_at: 1 }).select('slug name folder_id storage_mode created_at').lean();
  for (const r of rows) {
    const f = await File.findOne({ slug: r.slug, tg_upload_status: 'done', sha256, ...live() }).select('slug').lean();
    if (f) return r;
  }
  return null;
}

/** POST /mydrops/dupes/lookup { sha256, size } -> { drop: {slug,name,folder_id,folder_name,...} | null } */
router.post('/mydrops/dupes/lookup', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const sha256 = String(req.body?.sha256 ?? '').toLowerCase();
  const size = Number(req.body?.size);
  if (!SHA.test(sha256) || !Number.isSafeInteger(size) || size < 0) return res.status(400).json({ error: 'sha256 (hex) and size required' });
  const d = await findDuplicate(auth.id, sha256, size);
  if (!d) return res.json({ drop: null });
  const folder = d.folder_id ? await Folder.findOne({ _id: d.folder_id, user_id: auth.id }).select('name').lean() : null;
  res.json({ drop: { slug: d.slug, name: d.name, folder_id: d.folder_id ?? null, folder_name: folder?.name ?? null, storage_mode: d.storage_mode, created_at: d.created_at } });
}));

function parseExpiry(body: any): { ok: true; at?: Date } | { ok: false; error: string } {
  if (body?.expiry_at) {
    const d = new Date(body.expiry_at);
    if (isNaN(d.getTime())) return { ok: false, error: 'Invalid expiry date.' };
    if (d <= new Date()) return { ok: false, error: 'Expiry date must be in the future.' };
    return { ok: true, at: d };
  }
  if (body?.expiry_days !== undefined && body?.expiry_days !== null && body?.expiry_days !== '') {
    const days = Number(body.expiry_days);
    if (!(days > 0)) return { ok: false, error: 'Expiry days must be greater than 0.' };
    return { ok: true, at: new Date(Date.now() + days * 86400000) };
  }
  return { ok: true };
}

const cleanDropName = shownName;

/**
 * POST /mydrops/:slug/copy { name?, folder_id?, expiry_days? | expiry_at?, notes?, sha256? }
 * A new drop that uses the same stored bytes. sha256, when sent, must match (the upload flow sends it).
 */
// Not while a note is being saved: the copy would point at bytes that save is replacing.
router.post('/mydrops/:slug/copy', safe((req, res) => oneSave(req.params.slug, async () => {
  const auth = requireAuth(req, res); if (!auth) return;
  const src = await UserFile.findOne({ slug: req.params.slug, user_id: auth.id, trashed_at: null }).lean();
  if (!src) return res.status(404).json({ error: 'File not found' });
  const file = await File.findOne({ slug: src.slug, ...live() }).lean();
  if (!file) return res.status(404).json({ error: 'File not found' });
  if (file.tg_upload_status !== 'done') return res.status(409).json({ error: 'This file is still being stored. Try again when it finishes.', code: 'not_stored' });
  if (src.type === 'note') return res.status(400).json({ error: 'Notes cannot be copied this way.', code: 'note' });
  const want = req.body?.sha256 ? String(req.body.sha256).toLowerCase() : null;
  if (want && want !== file.sha256) return res.status(409).json({ error: 'The file changed. Upload it instead.', code: 'hash_mismatch' });

  const exp = parseExpiry(req.body);
  if (!exp.ok) return res.status(400).json({ error: exp.error });
  let folderId: string | null = src.folder_id ?? null;
  if ('folder_id' in (req.body ?? {})) {
    const t = await resolveFolderTarget(auth.id, req.body);
    if (!t.ok) return res.status(400).json({ error: 'The selected folder no longer exists.', code: 'folder_gone' });
    if (t.encrypted && !src.enc) return res.status(400).json(PLAIN_IN_VAULT);
    folderId = t.id;
  }
  const name = cleanDropName(req.body?.name) || src.name;
  const notes = typeof req.body?.notes === 'string' && req.body.notes.trim() ? req.body.notes.slice(0, 5000) : undefined;

  // Mark the original as shared first (one ref for every copy of these bytes).
  let ref = file.storage_ref;
  if (!ref) {
    // An edited note has other bytes than the copies made of it before.
    const own = file.note_rev ? `${file.slug}:${file.note_rev}` : file.slug;
    const fresh = await File.findOneAndUpdate({ _id: file._id, storage_ref: { $exists: false } }, { $set: { storage_ref: own } }, { new: true }).lean();
    ref = fresh?.storage_ref ?? (await File.findById(file._id).select('storage_ref').lean())?.storage_ref ?? own;
  }

  if (await File.countDocuments({ storage_ref: ref }) > COPIES.perFile || await UserFile.countDocuments({ user_id: auth.id }) >= COPIES.dropsPerUser) {
    return res.status(409).json({ error: 'You have too many copies already. Delete some first.', code: 'limit' });
  }

  const slug = crypto.randomBytes(12).toString('base64url');
  const chunks = file.is_chunked ? await FileChunk.find({ file_slug: file.slug }).lean() : [];
  if (file.is_chunked && chunks.length === 0) return res.status(409).json({ error: 'This file has no stored parts.', code: 'not_stored' });
  const created = await File.create({
    name, size: file.size, mimetype: file.mimetype, slug, uploader_ip: file.uploader_ip,
    telegram_file_id: file.telegram_file_id, telegram_message_id: file.telegram_message_id,
    storage_mode: file.storage_mode, is_chunked: file.is_chunked, total_chunks: file.total_chunks, part_transport: file.part_transport,
    expiry_at: exp.at, tg_upload_status: 'done', channel_id: file.channel_id, temp_file_path: file.temp_file_path,
    access: 'restricted', // a new drop starts private, like a fresh upload
    sha256: file.sha256, tg_filename: file.tg_filename, storage_ref: ref,
  });
  try {
    if (chunks.length) {
      await FileChunk.insertMany(chunks.map((c) => ({ file_slug: slug, chunk_index: c.chunk_index, telegram_file_id: c.telegram_file_id, telegram_message_id: c.telegram_message_id, size: c.size, sha256: c.sha256 })));
    }
    const uf = await UserFile.create({
      user_id: auth.id, name, size: src.size, mimetype: src.mimetype, slug, storage_mode: src.storage_mode,
      expiry_at: exp.at, notes, folder_id: folderId, thumbnail: src.thumbnail, type: src.type, sha256: src.sha256, media: src.media,
      ...(src.enc && { enc: src.enc, enc_thumb: src.enc_thumb }),
    });
    res.status(201).json({ slug, storage_mode: created.storage_mode, copied_from: src.slug, file: { ...uf.toObject(), download_count: 0 } });
  } catch (err) {
    await Promise.allSettled([File.deleteOne({ slug }), FileChunk.deleteMany({ file_slug: slug }), UserFile.deleteOne({ slug })]);
    throw err;
  }
})));

// ───────────────────────── saved searches ─────────────────────────

export interface ISavedSearch {
  slot?: number;
  _id: string;
  user_id: string;
  name: string;
  name_key: string;
  /** What the My Drops page restores: { q, kind, tags[], folder_id, sort }. Opaque to the server, size-capped. */
  query: Record<string, unknown>;
  created_at: Date;
}
const savedSearchSchema = new Schema<ISavedSearch>({
  slot: { type: Number, min: 0, max: MAX_SAVED_SEARCHES - 1 },
  _id: { type: String, required: true },
  user_id: { type: String, required: true, index: true },
  name: { type: String, required: true },
  name_key: { type: String, required: true },
  query: { type: Schema.Types.Mixed, default: {} },
  created_at: { type: Date, default: Date.now },
}, { _id: false, minimize: false });
savedSearchSchema.index({ user_id: 1, name_key: 1 }, { unique: true });
savedSearchSchema.index({ user_id: 1, slot: 1 }, {
  unique: true, partialFilterExpression: { slot: { $exists: true } },
});
export const SavedSearch = (mongoose.models.SavedSearch as mongoose.Model<ISavedSearch>) ?? mongoose.model<ISavedSearch>('SavedSearch', savedSearchSchema);

const KINDS = ['all', 'images', 'videos', 'documents', 'archives', 'notes', 'starred', 'shared', 'expiring'];
const SORTS = ['date', 'name', 'size', 'type'];
/** Keeps only the known keys with sane values, so the stored query can't grow or carry junk. */
export function cleanQuery(v: any): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  if (typeof v?.q === 'string') q.q = v.q.slice(0, 200);
  if (KINDS.includes(v?.kind)) q.kind = v.kind;
  if (Array.isArray(v?.tags)) q.tags = [...new Set(v.tags.filter((t: unknown) => typeof t === 'string').map((t: string) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, MAX_TAGS);
  if (typeof v?.folder_id === 'string' && /^fld_[0-9a-f-]{36}$/.test(v.folder_id)) q.folder_id = v.folder_id;
  if (SORTS.includes(v?.sort)) q.sort = v.sort;
  if (typeof v?.smart === 'string' && ['recent', 'large', 'old', 'duplicates', 'untagged'].includes(v.smart)) q.smart = v.smart;
  return q;
}
const cleanSearchName = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const outSearch = (s: any) => ({ id: s._id, name: s.name, query: s.query ?? {}, created_at: s.created_at });

// Legacy rows reserve the lowest slots without changing their IDs. Their count
// can only decrease. The unique index arbitrates concurrent inserts across workers.
async function addSearch(userId: string, name: string, query: unknown) {
  const rows = await SavedSearch.find({ user_id: userId }).select('slot name_key').lean();
  const key = nameKey(name);
  if (rows.some(row => row.name_key === key)) return 'exists';
  const occupied = new Set(rows.map(row => row.slot));
  const legacy = rows.filter(row => row.slot === undefined).length;
  for (let slot = legacy; slot < MAX_SAVED_SEARCHES; slot++) {
    if (occupied.has(slot)) continue;
    try {
      return await SavedSearch.create({
        _id: `ss_${crypto.randomUUID()}`, user_id: userId, slot, name, name_key: key, query: cleanQuery(query),
      });
    } catch (err: any) {
      if (err.code !== 11000) throw err;
      if (err.keyPattern?.name_key) return 'exists';
      if (!err.keyPattern?.slot) throw err;
    }
  }
  return 'limit';
}

router.get('/saved-searches', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const rows = await SavedSearch.find({ user_id: auth.id }).sort({ created_at: 1 }).lean();
  res.json({ searches: rows.map(outSearch) });
}));

router.post('/saved-searches', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const name = cleanSearchName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Name required' });
  const s = await addSearch(auth.id, name, req.body?.query);
  if (s === 'limit') return res.status(409).json({ error: `You can keep up to ${MAX_SAVED_SEARCHES} saved searches.`, code: 'limit' });
  if (s === 'exists') return res.status(409).json({ error: `A saved search named "${name}" already exists.`, code: 'exists' });
  res.status(201).json({ search: outSearch(s) });
}));

router.patch('/saved-searches/:id', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const set: Record<string, unknown> = {};
  if ('name' in (req.body ?? {})) {
    const name = cleanSearchName(req.body.name);
    if (!name) return res.status(400).json({ error: 'Name required' });
    if (await SavedSearch.findOne({ user_id: auth.id, name_key: nameKey(name), _id: { $ne: req.params.id } }).lean()) return res.status(409).json({ error: `A saved search named "${name}" already exists.`, code: 'exists' });
    set.name = name; set.name_key = nameKey(name);
  }
  if ('query' in (req.body ?? {})) set.query = cleanQuery(req.body.query);
  if (!Object.keys(set).length) return res.status(400).json({ error: 'Nothing to update' });
  const s = await SavedSearch.findOneAndUpdate({ _id: req.params.id, user_id: auth.id }, { $set: set }, { new: true }).lean();
  if (!s) return res.status(404).json({ error: 'Saved search not found' });
  res.json({ search: outSearch(s) });
}));

router.delete('/saved-searches/:id', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const r = await SavedSearch.deleteOne({ _id: req.params.id, user_id: auth.id });
  if (!r.deletedCount) return res.status(404).json({ error: 'Saved search not found' });
  res.status(204).end();
}));

// ───────────────────────── export / import ─────────────────────────

export const ORG_SCHEMA = 'voidbox.organisation';

router.get('/me/organisation', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const [folders, drops, searches] = await Promise.all([
    Folder.find({ user_id: auth.id }).lean(),
    UserFile.find({ user_id: auth.id, trashed_at: null }).select('slug sha256 size name folder_id starred tags').lean(),
    SavedSearch.find({ user_id: auth.id }).sort({ created_at: 1 }).lean(),
  ]);
  res.setHeader('Content-Disposition', `attachment; filename="voidbox-organisation-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({
    schema: ORG_SCHEMA, version: 1, exported_at: new Date().toISOString(),
    folders: folders.map((f) => ({ id: f._id, parent_id: f.parent_id, name: f.name, starred: !!f.starred, color: f.color ?? 'default', icon: f.icon ?? '', ...(f.encrypted && { encrypted: true }) })),
    drops: drops.filter((d) => d.folder_id || d.starred || d.tags?.length).map((d) => ({ slug: d.slug, sha256: d.sha256 ?? null, size: d.size, name: d.name, folder_id: d.folder_id ?? null, starred: !!d.starred, tags: d.tags ?? [] })),
    saved_searches: searches.map((s) => ({ name: s.name, query: s.query ?? {} })),
  });
}));

type ImportFolder = { id: string; parent_id: string | null; name: string; starred?: boolean; color?: string; icon?: string; encrypted?: boolean };

/**
 * POST /me/organisation/import { data, clash: 'merge'|'keep_both', dry_run?: boolean }
 * Adds folders, stars, tags and saved searches from an export. Never deletes, never moves a drop
 * out of a folder (only drops at the top level get the exported folder). Drops are matched by slug,
 * then by sha256 + size; unmatched ones are skipped and counted.
 */
router.post('/me/organisation/import', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const data = req.body?.data;
  if (!data || data.schema !== ORG_SCHEMA || data.version !== 1) return res.status(400).json({ error: 'This is not a VoidBox organisation file.', code: 'bad_file' });
  const clash = req.body?.clash === 'keep_both' ? 'keep_both' : 'merge';
  const dry = req.body?.dry_run === true;
  const inFolders: ImportFolder[] = (Array.isArray(data.folders) ? data.folders : []).slice(0, IMPORT.folders)
    .filter((f: any) => f && typeof f.id === 'string' && typeof f.name === 'string');
  const inDrops: any[] = (Array.isArray(data.drops) ? data.drops : []).slice(0, IMPORT.drops);
  const inSearches: any[] = (Array.isArray(data.saved_searches) ? data.saved_searches : []).slice(0, 200);

  // Folders: parents before children, level by level, mapped to existing or new ids. What is part of a
  // loop, or deeper than folders go, is never reached and left out.
  const byId = new Map(inFolders.map((f) => [f.id, f]));
  const below = new Map<string, ImportFolder[]>();
  let level: ImportFolder[] = [];
  for (const f of byId.values()) {
    if (!f.parent_id || !byId.has(f.parent_id)) level.push(f);
    else { const l = below.get(f.parent_id); if (l) l.push(f); else below.set(f.parent_id, [f]); }
  }
  const ordered: ImportFolder[] = [];
  for (let depth = 0; level.length && depth < IMPORT.depth; depth++) { ordered.push(...level); level = level.flatMap((f) => below.get(f.id) ?? []); }
  const map = new Map<string, string>();
  const counts = { folders: { in_file: inFolders.length, will_add: 0 }, saved_searches: { in_file: inSearches.length, will_add: 0 }, tags: { in_file: 0, will_add: 0 }, stars: { in_file: 0, will_add: 0 }, moved_into_folders: 0, skipped_drops: 0 };
  const existing = await Folder.find({ user_id: auth.id }).lean();
  const sealed = new Set(existing.filter((f) => f.encrypted).map((f) => f._id)); // encrypted folders take no plain drops
  const sim = new Map(existing.map((f) => [`${f.parent_id ?? ''}\0${f.name_key}`, f._id]));
  for (const f of ordered) {
    const name = cleanFolderName(f.name); if (!name) continue;
    const parent = f.parent_id ? map.get(f.parent_id) ?? null : null;
    if (f.parent_id && byId.has(f.parent_id) && !parent) continue; // parent was dropped
    const key = `${parent ?? ''}\0${nameKey(name)}`;
    const found = sim.get(key);
    const look: Record<string, unknown> = {};
    if (f.starred === true) look.starred = true;
    if (f.color && (FOLDER_COLORS as readonly string[]).includes(f.color) && f.color !== 'default') look.color = f.color;
    if (typeof f.icon === 'string' && f.icon && (FOLDER_ICONS as readonly string[]).includes(f.icon)) look.icon = f.icon;
    if (found && clash === 'merge') {
      map.set(f.id, found);
      if (!dry && Object.keys(look).length) {
        // Merge keeps the user's own look; only fills what's unset.
        const cur = existing.find((x) => x._id === found);
        const fill: Record<string, unknown> = {};
        if (look.starred && !cur?.starred) fill.starred = true;
        if (look.color && !cur?.color) fill.color = look.color;
        if (look.icon && !cur?.icon) fill.icon = look.icon;
        if (Object.keys(fill).length) await Folder.updateOne({ _id: found, user_id: auth.id }, { $set: fill });
      }
      continue;
    }
    const encrypted = f.encrypted === true || (!!parent && sealed.has(parent));
    counts.folders.will_add++;
    if (dry) { const fake = `dry_${f.id}`; if (encrypted) sealed.add(fake); map.set(f.id, fake); sim.set(key, fake); continue; }
    const finalName = found ? await freeName(auth.id, parent, name) : name;
    const created = await Folder.create({ _id: newFolderId(), user_id: auth.id, parent_id: parent, name: finalName, name_key: nameKey(finalName), ...look, ...(encrypted && { encrypted }) });
    if (encrypted) sealed.add(created._id);
    map.set(f.id, created._id); sim.set(`${parent ?? ''}\0${nameKey(finalName)}`, created._id);
  }

  // Drops: stars, tags, folder (top-level drops only). Looked up together, not one by one.
  const mineBySlug = new Map<string, any>(), mineByHash = new Map<string, any>();
  const read = async (field: 'slug' | 'sha256', values: string[], add: (row: any) => void) => {
    for (let i = 0; i < values.length; i += 1000) {
      const rows = await UserFile.find({ user_id: auth.id, trashed_at: null, [field]: { $in: values.slice(i, i + 1000) } }).sort({ created_at: 1 })
        .select('slug sha256 size starred tags folder_id enc').lean();
      rows.forEach(add);
    }
  };
  const isObject = (d: any) => d && typeof d === 'object';
  await read('slug', [...new Set<string>(inDrops.filter((d) => isObject(d) && typeof d.slug === 'string').map((d) => d.slug))], (r) => mineBySlug.set(r.slug, r));
  await read('sha256', [...new Set<string>(inDrops.filter((d) => isObject(d) && !mineBySlug.has(d.slug) && typeof d.sha256 === 'string' && SHA.test(d.sha256)).map((d) => d.sha256))],
    (r) => { const k = `${r.sha256}:${r.size}`; if (!mineByHash.has(k)) mineByHash.set(k, r); });
  const changes: any[] = [];
  for (const d of inDrops) {
    if (!isObject(d)) continue;
    const mine = mineBySlug.get(d.slug) ?? mineByHash.get(`${d.sha256}:${d.size}`);
    if (!mine) { counts.skipped_drops++; continue; }
    const set: Record<string, unknown> = {};
    if (d.starred === true) { counts.stars.in_file++; if (!mine.starred) { counts.stars.will_add++; set.starred = true; } }
    const tags: string[] = Array.isArray(d.tags) ? d.tags.filter((t: unknown) => typeof t === 'string').map((t: string) => t.trim().slice(0, 40)).filter(Boolean) : [];
    counts.tags.in_file += tags.length;
    const have = new Set((mine.tags ?? []).map((t: string) => t.toLowerCase()));
    const add = tags.filter((t) => !have.has(t.toLowerCase()));
    if (add.length) {
      const next = [...(mine.tags ?? []), ...add].slice(0, MAX_TAGS);
      counts.tags.will_add += next.length - (mine.tags?.length ?? 0);
      set.tags = next;
    }
    if (!mine.folder_id && typeof d.folder_id === 'string' && map.has(d.folder_id) && (mine.enc || !sealed.has(map.get(d.folder_id)!))) { counts.moved_into_folders++; set.folder_id = map.get(d.folder_id); set.folder_at = new Date(); }
    // The same drop can be listed twice: the second time it counts as it is after the first.
    Object.assign(mine, set);
    if (Object.keys(set).length) changes.push({ updateOne: { filter: { _id: mine._id, user_id: auth.id }, update: { $set: set } } });
  }
  if (!dry) for (let i = 0; i < changes.length; i += 1000) await UserFile.bulkWrite(changes.slice(i, i + 1000));

  // Saved searches.
  const mineSearches = await SavedSearch.find({ user_id: auth.id }).lean();
  const names = new Set(mineSearches.map((s) => s.name_key));
  let room = MAX_SAVED_SEARCHES - mineSearches.length;
  for (const s of inSearches) {
    let name = cleanSearchName(s?.name); if (!name) continue;
    if (names.has(nameKey(name))) {
      if (clash === 'merge') continue;
      let n = 2; const base = name.slice(0, 74);
      while (names.has(nameKey(`${base} (${n})`))) n++;
      name = `${base} (${n})`;
    }
    if (room <= 0) break;
    if (!dry) {
      const added = await addSearch(auth.id, name, s?.query);
      if (added === 'limit') break;
      if (added === 'exists') continue;
    }
    room--; names.add(nameKey(name)); counts.saved_searches.will_add++;
  }
  res.json({ dry_run: dry, clash, ...counts });
}));

export default router;
