/**
 * folders.ts — nested folders (a real tree), folder upload trees, folder ZIP download.
 *
 * Methods ported from TDrive (MIT): folders are an adjacency list (parent_id), names unique among
 * siblings case-insensitively (name_key), cycles refused on move; a folder upload creates every
 * directory once and maps its relative path to an id; a clash defaults to a numbered copy
 * ("Photos (2)") or merges into the existing folder. TDrive downloads a folder as a directory tree;
 * a browser needs one file, so here it streams as a ZIP (stored, ZIP64) built while the bytes arrive.
 */
import crypto from 'crypto';
import http from 'http';
import { Router, type Request, type Response } from 'express';
import mongoose, { Schema } from 'mongoose';
import { createRequire } from 'module';
import jwt from 'jsonwebtoken';
import { File, User, UserFile, liveDropStages } from './models.js';
import { extractAuth, buildJwtPayload, JWT_SECRET } from './jwtAuth.js';
import { roleFor } from './sharing.js';
import { purgeDate } from './trash.js';

// archiver 7 is CommonJS; its typings don't line up with an ESM default import.
const archiver = createRequire(import.meta.url)('archiver') as (format: 'zip', opts?: Record<string, unknown>) => any;

export const MAX_FOLDER_NAME = 120;
export const MAX_TREE_ITEMS = 10_000;

export interface IFolder {
  _id: string;
  user_id: string;
  parent_id: string | null;
  name: string;
  /** Lowercase NFC name: siblings may not share it. */
  name_key: string;
  created_at: Date;
  /** Set when the folder was deleted (its drops went to Trash with the same operation); restoring that
   *  operation brings the folder back with the same id. Hidden from every query below. */
  deleted_at?: Date;
  trash_operation?: string;
  trash_purge_at?: Date;
  /** Phase 6: starred folders sort first; colour + icon tint the folder art (preset names only). */
  starred?: boolean;
  color?: string;
  icon?: string;
  /** Encrypted folder (vault.ts): takes only encrypted drops; its subfolders are encrypted too. */
  encrypted?: boolean;
}

const folderSchema = new Schema<IFolder>({
  _id: { type: String, required: true },
  user_id: { type: String, required: true, index: true },
  parent_id: { type: String, default: null },
  name: { type: String, required: true },
  name_key: { type: String, required: true },
  created_at: { type: Date, default: Date.now },
  deleted_at: { type: Date },
  trash_operation: { type: String, index: true, sparse: true },
  trash_purge_at: { type: Date },
  starred: { type: Boolean },
  color: { type: String },
  icon: { type: String },
  encrypted: { type: Boolean },
}, { _id: false });

export const FOLDER_COLORS = ['default', 'mist', 'sky', 'sage', 'sand', 'ember', 'rose', 'graphite'] as const;
export const FOLDER_ICONS = ['', 'brief', 'cap', 'camera', 'music', 'code', 'heart', 'plane', 'home', 'book', 'film', 'receipt', 'game', 'lock'] as const;
// Unique among live siblings only (a deleted folder doesn't block its name).
folderSchema.index({ user_id: 1, parent_id: 1, name_key: 1 }, { unique: true, partialFilterExpression: { deleted_at: { $exists: false } } });
// Deleted folders are invisible to every Mongoose query (restore uses the raw collection).
for (const op of ['find', 'findOne', 'countDocuments', 'findOneAndUpdate', 'updateOne', 'updateMany', 'deleteMany', 'distinct'] as const) {
  folderSchema.pre(op as any, function (this: any) { const q = this.getQuery(); if (!('deleted_at' in q)) this.where({ deleted_at: { $exists: false } }); });
}

export const Folder = (mongoose.models.Folder as mongoose.Model<IFolder>) ?? mongoose.model<IFolder>('Folder', folderSchema);

/** Folder names: one line, no path separators, trimmed. */
export function cleanFolderName(v: unknown): string {
  const n = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[/\\]/g, '-').replace(/\s+/g, ' ').trim().slice(0, MAX_FOLDER_NAME);
  return /^\.+$/.test(n) ? n.replace(/\./g, '_') : n; // "." / ".." would be path tricks in a ZIP
}
export const nameKey = (name: string) => name.normalize('NFC').toLowerCase();
export const newFolderId = () => `fld_${crypto.randomUUID()}`;
const newId = newFolderId;

/** "Photos" → first free of "Photos", "Photos (2)", "Photos (3)"... among the parent's children. */
export async function freeName(userId: string, parentId: string | null, base: string): Promise<string> {
  const siblings = await Folder.find({ user_id: userId, parent_id: parentId }).select('name_key').lean();
  const taken = new Set(siblings.map((f) => f.name_key));
  if (!taken.has(nameKey(base))) return base;
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${base} (${n})`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
  return `${base} (${crypto.randomBytes(3).toString('hex')})`;
}

async function ownedFolder(userId: string, id: unknown): Promise<IFolder | null> {
  if (typeof id !== 'string' || !id) return null;
  return Folder.findOne({ _id: id, user_id: userId }).lean() as Promise<IFolder | null>;
}

/** Resolve an upload/move target: a folder id, or (old clients) a top-level folder name. '' / null = top level. */
export async function resolveFolderTarget(userId: string, body: { folder_id?: unknown; folder?: unknown }): Promise<{ ok: true; id: string | null; encrypted?: boolean } | { ok: false }> {
  if (typeof body.folder_id === 'string' && body.folder_id) {
    const f = await ownedFolder(userId, body.folder_id);
    return f ? { ok: true, id: f._id, encrypted: !!f.encrypted } : { ok: false };
  }
  if (body.folder_id === null || body.folder_id === '') return { ok: true, id: null };
  const legacy = cleanFolderName(body.folder);
  if (!legacy) return { ok: true, id: null };
  const f = await Folder.findOne({ user_id: userId, parent_id: null, name_key: nameKey(legacy) }).lean();
  return f ? { ok: true, id: f._id, encrypted: !!f.encrypted } : { ok: false };
}

/** Every folder under `rootId` (inclusive), as a list. */
async function subtree(userId: string, rootId: string): Promise<IFolder[]> {
  const all = await Folder.find({ user_id: userId }).lean() as IFolder[];
  const kids = new Map<string | null, IFolder[]>();
  for (const f of all) { const k = kids.get(f.parent_id) ?? []; k.push(f); kids.set(f.parent_id, k); }
  const root = all.find((f) => f._id === rootId);
  if (!root) return [];
  const out: IFolder[] = [];
  const seen = new Set<string>();
  const stack = [root];
  // `seen` keeps a cycle (two racing moves) from looping forever.
  while (stack.length) { const f = stack.pop()!; if (seen.has(f._id)) continue; seen.add(f._id); out.push(f); stack.push(...(kids.get(f._id) ?? [])); }
  return out;
}

/** Duplicate-key error from a unique index (a racing create/rename). */
const isDup = (err: any) => err?.code === 11000;
/** Express 4 doesn't catch async errors: wrap handlers so a failure answers instead of hanging. */
const safe = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((err) => {
    if (res.headersSent) { res.destroy(); return; }
    if (isDup(err)) return res.status(409).json({ error: 'A folder with that name already exists there.', code: 'exists' });
    console.error('[folders] error:', err?.message || err);
    res.status(500).json({ error: 'Folder request failed.' });
  });
};

/**
 * One-time move from the old flat folders (User.folders names + UserFile.folder name) to Folder
 * documents. Idempotent: safe on every boot.
 */
export async function migrateLegacyFolders(): Promise<number> {
  // Everyone with a folder list or with drops still filed by name.
  const ids = new Set<string>([
    ...((await User.find({ folders: { $exists: true, $ne: [] } }).distinct('_id')) as string[]),
    ...((await UserFile.distinct('user_id', { folder: { $nin: ['', null] }, folder_id: { $exists: false } })) as string[]),
  ]);
  let moved = 0;
  for (const uid of ids) {
    const u: any = await User.findById(uid).select('folders').lean();
    // Raw names as stored (old cleanName only trimmed), from the list and from the drops.
    const raw = new Set<string>([...((u?.folders ?? []) as string[]),
      ...((await UserFile.distinct('folder', { user_id: uid, folder: { $nin: ['', null] }, folder_id: { $exists: false } })) as string[])]);
    for (const r of raw) {
      const name = cleanFolderName(r);
      if (!name) continue;
      const f = await Folder.findOneAndUpdate(
        { user_id: uid, parent_id: null, name_key: nameKey(name) },
        { $setOnInsert: { _id: newId(), name, created_at: new Date() } },
        { upsert: true, new: true },
      ).lean();
      const res = await UserFile.updateMany({ user_id: uid, folder: r, folder_id: { $exists: false } }, { $set: { folder_id: f!._id } });
      moved += res.modifiedCount;
    }
    if (u) await User.updateOne({ _id: uid }, { $set: { folders: [] } });
  }
  return moved;
}

const router = Router();

function requireAuth(req: Request, res: Response) {
  const auth = extractAuth(req);
  if (!auth) { res.status(401).json({ error: 'Authentication required' }); return null; }
  return auth;
}

// GET /folders — the whole tree, flat, with counts (drops directly inside, not trashed or expired).
router.get('/folders', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const [folders, counts] = await Promise.all([
    Folder.find({ user_id: auth.id }).sort({ name_key: 1 }).lean(),
    UserFile.aggregate([
      { $match: { user_id: auth.id, trashed_at: null, folder_id: { $exists: true, $ne: null } } },
      { $project: { slug: 1, folder_id: 1, size: 1, expiry_at: 1 } },
      ...liveDropStages(),
      { $group: { _id: '$folder_id', n: { $sum: 1 }, bytes: { $sum: '$size' } } },
    ]),
  ]);
  const byId = new Map(counts.map((c: any) => [c._id, c]));
  const subs = new Map<string, number>();
  for (const f of folders) if (f.parent_id) subs.set(f.parent_id, (subs.get(f.parent_id) ?? 0) + 1);
  res.json({
    folders: folders.map((f) => ({
      id: f._id, parent_id: f.parent_id, name: f.name, created_at: f.created_at,
      drops: (byId.get(f._id) as any)?.n ?? 0, bytes: (byId.get(f._id) as any)?.bytes ?? 0, subfolders: subs.get(f._id) ?? 0,
      starred: !!f.starred, color: f.color ?? 'default', icon: f.icon ?? '', encrypted: !!f.encrypted,
    })),
  });
}));

// POST /folders { name, parent_id?, on_conflict?: 'error' | 'keep_both' | 'reuse' }
router.post('/folders', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const name = cleanFolderName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Folder name required' });
  const parentId = req.body?.parent_id ? String(req.body.parent_id) : null;
  const parent = parentId ? await ownedFolder(auth.id, parentId) : null;
  if (parentId && !parent) return res.status(404).json({ error: 'Parent folder not found' });
  const encrypted = !!parent?.encrypted || req.body?.encrypted === true;
  const mode = req.body?.on_conflict ?? 'error';
  const existing = await Folder.findOne({ user_id: auth.id, parent_id: parentId, name_key: nameKey(name) }).lean();
  if (existing) {
    if (mode === 'reuse' && !!existing.encrypted === encrypted) return res.json({ folder: { id: existing._id, parent_id: existing.parent_id, name: existing.name }, reused: true });
    if (mode !== 'keep_both') return res.status(409).json({ error: `A folder named "${existing.name}" already exists here.`, code: 'exists', existing: { id: existing._id, name: existing.name } });
  }
  const finalName = existing ? await freeName(auth.id, parentId, name) : name;
  const f = await Folder.create({ _id: newId(), user_id: auth.id, parent_id: parentId, name: finalName, name_key: nameKey(finalName), ...(encrypted && { encrypted }) });
  res.status(201).json({ folder: { id: f._id, parent_id: f.parent_id, name: f.name, encrypted } });
}));

// PATCH /folders/:id { name?, parent_id? } — rename and/or move (never into itself or a child).
router.patch('/folders/:id', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const f = await ownedFolder(auth.id, req.params.id);
  if (!f) return res.status(404).json({ error: 'Folder not found' });
  const set: Partial<IFolder> = {};
  let parentId = f.parent_id;
  if ('parent_id' in (req.body ?? {})) {
    parentId = req.body.parent_id ? String(req.body.parent_id) : null;
    if (parentId) {
      const dest = await ownedFolder(auth.id, parentId);
      if (!dest) return res.status(404).json({ error: 'Destination folder not found' });
      if (dest.encrypted && !f.encrypted) return res.status(400).json({ error: "This folder isn't encrypted, so it can't move into an encrypted one. Upload its files there instead.", code: 'vault_folder' });
      const inside = await subtree(auth.id, f._id);
      if (inside.some((x) => x._id === parentId)) return res.status(400).json({ error: "A folder can't move into itself.", code: 'cycle' });
    }
    set.parent_id = parentId;
  }
  if ('starred' in (req.body ?? {})) set.starred = req.body.starred === true;
  if ('color' in (req.body ?? {})) {
    const c = String(req.body.color ?? 'default');
    if (!(FOLDER_COLORS as readonly string[]).includes(c)) return res.status(400).json({ error: 'Unknown folder colour', code: 'bad_color' });
    set.color = c;
  }
  if ('icon' in (req.body ?? {})) {
    const i = String(req.body.icon ?? '');
    if (!(FOLDER_ICONS as readonly string[]).includes(i)) return res.status(400).json({ error: 'Unknown folder icon', code: 'bad_icon' });
    set.icon = i;
  }
  let name = f.name;
  if ('name' in (req.body ?? {})) {
    name = cleanFolderName(req.body.name);
    if (!name) return res.status(400).json({ error: 'Folder name required' });
    set.name = name; set.name_key = nameKey(name);
  }
  const clash = await Folder.findOne({ user_id: auth.id, parent_id: parentId, name_key: nameKey(name), _id: { $ne: f._id } }).lean();
  if (clash) return res.status(409).json({ error: `A folder named "${clash.name}" already exists there.`, code: 'exists' });
  await Folder.updateOne({ _id: f._id }, { $set: set });
  if (parentId && 'parent_id' in set) {
    // Two moves racing (A into B, B into A) could each pass the check above: look again, undo if so.
    const inside = await subtree(auth.id, f._id);
    if (inside.some((x) => x._id === parentId)) {
      await Folder.updateOne({ _id: f._id }, { $set: { parent_id: f.parent_id } });
      return res.status(409).json({ error: "A folder can't move into itself.", code: 'cycle' });
    }
  }
  const out = { ...f, ...set };
  res.json({ folder: { id: f._id, parent_id: parentId, name, starred: !!out.starred, color: out.color ?? 'default', icon: out.icon ?? '' } });
}));

// DELETE /folders/:id — the folder and its subfolders go; every drop inside moves to Trash.
router.delete('/folders/:id', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const ids = (await subtree(auth.id, req.params.id)).map((f) => f._id);
  if (!ids.length) return res.status(404).json({ error: 'Folder not found' });
  const operation = crypto.randomUUID(), now = new Date(), trash_purge_at = purgeDate();
  const r = await UserFile.updateMany(
    { user_id: auth.id, folder_id: { $in: ids }, trashed_at: null },
    { $set: { trashed_at: now, trash_operation: operation, trash_purge_at } },
  );
  await Folder.collection.updateMany({ user_id: auth.id, _id: { $in: ids } } as any, { $set: { deleted_at: now, trash_operation: operation, trash_purge_at } });
  res.json({ folders_deleted: ids.length, trashed: r.modifiedCount, operation });
}));

/**
 * POST /folders/tree { parent_id, root, dirs: string[], mode: 'check' | 'keep_both' | 'merge' }
 * Folder upload: `root` is the picked folder's name, `dirs` its subdirectories relative to it
 * ("Day 1", "Day 1/Raw"). 'check' only reports a clash; the others create what is missing and answer
 * { root_id, root_name, map: { relPath: folderId }, existing: { relPath: [names already there] } }.
 */
router.post('/folders/tree', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const parentId = req.body?.parent_id ? String(req.body.parent_id) : null;
  const into = parentId ? await ownedFolder(auth.id, parentId) : null;
  if (parentId && !into) return res.status(404).json({ error: 'Parent folder not found' });
  const root = cleanFolderName(req.body?.root);
  if (!root) return res.status(400).json({ error: 'Folder name required' });
  const dirs: string[] = Array.isArray(req.body?.dirs) ? req.body.dirs.map(String) : [];
  if (dirs.length > MAX_TREE_ITEMS) return res.status(413).json({ error: `At most ${MAX_TREE_ITEMS} folders per upload.`, code: 'too_many' });
  const mode = req.body?.mode;
  const existing = await Folder.findOne({ user_id: auth.id, parent_id: parentId, name_key: nameKey(root) }).lean();
  if (mode === 'check') {
    return res.json({ exists: !!existing, existing: existing ? { id: existing._id, name: existing.name } : null,
      suggested: existing ? await freeName(auth.id, parentId, root) : root });
  }
  if (mode !== 'keep_both' && mode !== 'merge') return res.status(400).json({ error: 'mode must be check, keep_both or merge' });

  let rootId: string; let rootName: string;
  // Merging keeps the existing folder's kind; new folders take their parent's.
  const encrypted = existing && mode === 'merge' ? !!existing.encrypted : !!into?.encrypted;
  if (existing && mode === 'merge') { rootId = existing._id; rootName = existing.name; }
  else {
    rootName = existing ? await freeName(auth.id, parentId, root) : root;
    rootId = (await Folder.create({ _id: newId(), user_id: auth.id, parent_id: parentId, name: rootName, name_key: nameKey(rootName), ...(encrypted && { encrypted }) }))._id;
  }
  const map: Record<string, string> = { '': rootId };
  // Parents before children: sort by depth.
  const clean = [...new Set(dirs.map((d) => d.split(/[/\\]+/).map(cleanFolderName).filter(Boolean).join('/')).filter(Boolean))]
    .sort((a, b) => a.split('/').length - b.split('/').length);
  for (const rel of clean) {
    const parts = rel.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join('/');
      if (map[sub]) continue;
      const parent = map[parts.slice(0, i - 1).join('/')];
      const name = parts[i - 1];
      const f = await Folder.findOneAndUpdate(
        { user_id: auth.id, parent_id: parent, name_key: nameKey(name) },
        { $setOnInsert: { _id: newId(), name, created_at: new Date(), ...(encrypted && { encrypted }) } },
        { upsert: true, new: true },
      ).lean();
      map[sub] = f!._id;
    }
  }
  // Merge: names already in each folder, so the app can skip or number same-named files.
  const existingNames: Record<string, string[]> = {};
  if (existing && mode === 'merge') {
    const rows = await UserFile.find({ user_id: auth.id, folder_id: { $in: Object.values(map) }, trashed_at: null }).select('folder_id name').lean();
    const byFolder = new Map<string, string[]>();
    for (const r of rows as any[]) { const l = byFolder.get(r.folder_id) ?? []; l.push(r.name); byFolder.set(r.folder_id, l); }
    for (const [rel, id] of Object.entries(map)) if (byFolder.has(id)) existingNames[rel] = byFolder.get(id)!;
  }
  res.status(201).json({ root_id: rootId, root_name: rootName, encrypted, map, existing: existingNames });
}));

// ── Folder → ZIP ───────────────────────────────────────────────────────────────────────────────

interface ZipEntry { slug: string; path: string; size: number }

/** A free path for a drop inside a ZIP. `used` holds the lowercase paths already taken. */
export function zipPath(used: Set<string>, dir: string, drop: { name: string; type?: string }): string {
  let name = String(drop.name).replace(/[/\\]/g, '-');
  if (/^\.+$/.test(name) || name === '_missing.txt') name = `_${name}`;
  if (drop.type === 'note' && !/\.\w{1,8}$/.test(name)) name += '.txt';
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let p = dir ? `${dir}/${name}` : name;
  for (let n = 2; used.has(p.toLowerCase()); n++) p = (dir ? `${dir}/` : '') + `${stem} (${n})${ext}`;
  used.add(p.toLowerCase());
  return p;
}

/** Paths + slugs of every drop in a folder tree, names made unique per directory. */
async function zipManifest(userId: string, rootId: string) {
  const folders = await subtree(userId, rootId);
  const byId = new Map(folders.map((f) => [f._id, f]));
  const pathOf = (id: string): string => {
    const parts: string[] = [];
    for (let f = byId.get(id), d = 0; f && f._id !== rootId && d < 256; f = f.parent_id ? byId.get(f.parent_id) : undefined, d++) parts.unshift(f.name);
    return parts.join('/');
  };
  const rows = await UserFile.find({ user_id: userId, folder_id: { $in: folders.map((f) => f._id) }, trashed_at: null })
    .select('slug name size folder_id type enc').lean() as any[];
  // Encrypted drops can only be read in the browser: they are listed, not zipped.
  const locked = rows.filter((r) => r.enc).length;
  const used = new Set<string>();
  const entries: ZipEntry[] = rows.filter((r) => !r.enc).map((r) => ({ slug: r.slug, path: zipPath(used, pathOf(r.folder_id), r), size: r.size }));
  const filled = new Set<string>();
  for (const e of entries) { const parts = e.path.split('/'); for (let i = 1; i < parts.length; i++) filled.add(parts.slice(0, i).join('/')); }
  const emptyDirs = folders.filter((f) => f._id !== rootId).map((f) => pathOf(f._id)).filter((d) => d && !filled.has(d));
  return { root: byId.get(rootId)!, entries, emptyDirs, locked };
}

/** Open the server's own GET /api/download/:slug for a user (one code path for every storage kind). */
/** Marks the server's own loopback reads: not rate limited, not counted as downloads. Per process. */
export const INTERNAL_READ_KEY = crypto.randomBytes(24).toString('hex');
export const isInternalRead = (req: Request) => req.headers['x-vb-internal'] === INTERNAL_READ_KEY;

export function internalDownload(userId: string, user: any, slug: string): Promise<http.IncomingMessage> {
  const token = jwt.sign(buildJwtPayload(user), JWT_SECRET, { expiresIn: '15m' });
  const port = Number(process.env.PORT || 4000);
  return new Promise((resolve, reject) => {
    // 'localhost': matches both a dual-stack listen (prod) and the local-dev listen on localhost (::1).
    const req = http.get({ host: 'localhost', port, path: `/api/download/${encodeURIComponent(slug)}`,
      headers: { Authorization: `Bearer ${token}`, 'X-VB-Internal': INTERNAL_READ_KEY } }, resolve);
    req.on('error', reject);
    void userId;
  });
}

/** Stream drops as one ZIP. Files that can't be read are listed in _missing.txt instead of failing it all. */
async function streamZip(req: Request, res: Response, userId: string, zipName: string, entries: ZipEntry[], emptyDirs: string[], locked: number) {
  const user = await User.findById(userId);
  if (!user) return void res.status(401).json({ error: 'Authentication required' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(zipName)}`);
  res.setHeader('X-Zip-Files', String(entries.length));
  // Stored, not compressed: media doesn't shrink and the VM's CPU stays free. ZIP64 past 4 GB.
  const zip = archiver('zip', { store: true, forceZip64: entries.reduce((n, e) => n + e.size, 0) > 3.5 * 1024 ** 3 });
  let aborted = false;
  let current: http.IncomingMessage | null = null;
  res.on('close', () => {
    if (res.writableFinished) return;
    aborted = true;
    current?.destroy(); // archiver's abort leaves the appended source open: end the loopback read too
    zip.abort();
  });
  zip.on('warning', (err: Error) => console.warn('[zip] warning:', err.message));
  zip.on('error', (err: Error) => { console.error('[zip] error:', err.message); res.destroy(); });
  zip.pipe(res);
  const missing: string[] = locked ? [`${locked} encrypted ${locked === 1 ? 'file' : 'files'}: download ${locked === 1 ? 'it' : 'them'} in VoidBox`] : [];
  for (const d of emptyDirs) zip.append('', { name: `${d}/` });
  for (const e of entries) {
    if (aborted) break;
    let appended = false;
    try {
      const up = await internalDownload(userId, user, e.slug);
      current = up;
      if (aborted) { up.destroy(); break; }
      if (up.statusCode !== 200) { up.resume(); missing.push(`${e.path} (HTTP ${up.statusCode})`); continue; }
      appended = true;
      await new Promise<void>((resolve, reject) => {
        up.on('error', reject);
        zip.append(up, { name: e.path });
        // archiver reads entries one by one: the next append waits until this stream ends (or is cut).
        up.on('end', () => resolve());
        up.on('close', () => resolve());
      });
      current = null;
    } catch (err: any) {
      // Cut off mid-file: the entry is already half in the ZIP, so the ZIP can't be finished cleanly.
      if (appended) { console.warn(`[zip] ${e.path} failed mid-stream: ${err?.message}`); zip.abort(); res.destroy(); return; }
      missing.push(`${e.path} (${err?.message || 'error'})`);
    }
  }
  if (aborted) return;
  if (missing.length) zip.append(`These files could not be read when the ZIP was made:\n\n${missing.join('\n')}\n`, { name: '_missing.txt' });
  await zip.finalize();
}

// GET /folders/:id/zip — stream the folder as one ZIP. HEAD-free: the app shows the size from /folders.
router.get('/folders/:id/zip', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const { root, entries, emptyDirs, locked } = await zipManifest(auth.id, req.params.id).catch(() => ({ root: null as any, entries: [], emptyDirs: [], locked: 0 }));
  if (!root) return res.status(404).json({ error: 'Folder not found' });
  if (root.encrypted) return res.status(400).json({ error: 'Encrypted folders can’t be downloaded as a ZIP. Download their files one by one.', code: 'vault_folder' });
  await streamZip(req, res, auth.id, `${root.name}.zip`, entries, emptyDirs, locked);
}));

// ── Selected drops and folders → one ZIP ───────────────────────────────────────────────────────
// A browser lets a page start one download, not six, so a selection is one file. The list is sent first
// (it can be too long for a URL) and the browser then downloads the ticket.
interface ZipTicket { userId: string; name: string; entries: ZipEntry[]; emptyDirs: string[]; locked: number; at: number }
const zipTickets = new Map<string, ZipTicket>();
const TICKET_MS = 60 * 60 * 1000;
const MAX_TICKETS = 500;
const MAX_ZIP_PICK = 2000;

// POST /zip {slugs, folders} → {id, files, bytes, locked}
router.post('/zip', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128))] : []);
  const slugs = list(req.body?.slugs), folderIds = list(req.body?.folders);
  if (!slugs.length && !folderIds.length) return res.status(400).json({ error: 'Pick something to download.' });
  if (slugs.length + folderIds.length > MAX_ZIP_PICK) return res.status(400).json({ error: `Pick up to ${MAX_ZIP_PICK} items at a time.` });

  const used = new Set<string>();
  const entries: ZipEntry[] = [], emptyDirs: string[] = [];
  let locked = 0;
  for (const id of folderIds) {
    const m = await zipManifest(auth.id, id).catch(() => null);
    if (!m?.root) continue;
    if (m.root.encrypted) { locked += m.locked; continue; }
    const dir = zipPath(used, '', { name: m.root.name });
    locked += m.locked;
    for (const e of m.entries) entries.push({ ...e, path: `${dir}/${e.path}` });
    emptyDirs.push(...m.emptyDirs.map((d) => `${dir}/${d}`));
    if (!m.entries.length && !m.emptyDirs.length) emptyDirs.push(dir);
  }
  const own = new Map((await UserFile.find({ user_id: auth.id, slug: { $in: slugs }, trashed_at: null }).select('slug name size type enc').lean() as any[]).map((r) => [r.slug, r]));
  const others = slugs.filter((x) => !own.has(x));
  const shared = new Map((others.length ? await File.find({ slug: { $in: others } }).lean() as any[] : []).map((f) => [f.slug, f]));
  for (const slug of slugs) {
    let row = own.get(slug);
    if (!row) {
      const f = shared.get(slug);
      // Your own file reaches here only when it is in Trash; other people's only when they shared it with you.
      if (!f || await roleFor(f, auth) !== 'viewer') continue;
      row = { slug, name: f.name, size: f.size };
    }
    if (row.enc) { locked++; continue; }
    entries.push({ slug, path: zipPath(used, '', row), size: row.size });
  }
  if (!entries.length && !emptyDirs.length) {
    return res.status(locked ? 400 : 404).json({ error: locked ? 'Encrypted files can’t go in a ZIP. Download them one by one.' : 'These files are no longer available.' });
  }
  const now = Date.now();
  for (const [k, t] of zipTickets) if (now - t.at > TICKET_MS || zipTickets.size >= MAX_TICKETS) zipTickets.delete(k);
  const id = crypto.randomUUID();
  const name = `VoidBox ${new Date(now).toISOString().slice(0, 10)}.zip`;
  zipTickets.set(id, { userId: auth.id, name, entries, emptyDirs, locked, at: now });
  res.status(201).json({ id, name, files: entries.length, bytes: entries.reduce((n, e) => n + (e.size || 0), 0), locked });
}));

router.get('/zip/:id', safe(async (req, res) => {
  const auth = requireAuth(req, res); if (!auth) return;
  const t = zipTickets.get(req.params.id);
  if (!t || t.userId !== auth.id || Date.now() - t.at > TICKET_MS) return res.status(404).json({ error: 'This download has expired. Select the files again.' });
  await streamZip(req, res, auth.id, t.name, t.entries, t.emptyDirs, t.locked);
}));

/**
 * Undo of a folder delete: bring back the folders deleted with `operation` (same ids). A name taken
 * meanwhile by a new sibling gets a number; a parent that is still gone puts the folder at the top.
 */
export async function restoreFolders(userId: string, operation: string): Promise<{ id: string; name: string }[]> {
  const docs = await Folder.collection.find({ user_id: userId, trash_operation: operation, deleted_at: { $exists: true } } as any).toArray() as any[];
  const ids = new Set(docs.map((d) => d._id));
  // Parents first.
  const depth = (d: any): number => { let n = 0; for (let p = d; p && ids.has(p.parent_id) && n < 256; p = docs.find((x) => x._id === p.parent_id), n++); return n; };
  docs.sort((a, b) => depth(a) - depth(b));
  const roots: { id: string; name: string }[] = [];
  for (const d of docs) {
    let parent = d.parent_id as string | null;
    if (parent && !ids.has(parent) && !(await Folder.exists({ _id: parent, user_id: userId }))) parent = null;
    const name = await freeName(userId, parent, d.name);
    await Folder.collection.updateOne({ _id: d._id } as any, { $set: { parent_id: parent, name, name_key: nameKey(name) }, $unset: { deleted_at: '', trash_operation: '', trash_purge_at: '' } });
    if (!ids.has(d.parent_id)) roots.push({ id: d._id, name });
  }
  return roots;
}

export default router;
