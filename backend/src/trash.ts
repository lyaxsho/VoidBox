/**
 * Trash. Deleting a drop or a folder only marks it; after TRASH_DAYS (or on "Delete forever") it is really
 * removed, Telegram included. While it is in Trash only its owner can open it (sharing.ts, shareLinks.ts).
 * A deleted folder is one item: the drops that went with it share its trash_operation.
 */
import { Router, type Request, type Response } from 'express';
import { UserFile } from './models.js';
import { extractAuth } from './jwtAuth.js';
import { Folder, restoreFolders } from './folders.js';
import { clearRemovedAccounts, finishRemovedAccounts } from './accountRemoval.js';
import { deleteUserDrop } from './routes.js';
import { TRASH } from './limits.js';

const router = Router();
const DAY = 24 * 60 * 60 * 1000;
export const TRASH_DAYS = 30;
export const purgeDate = (from = Date.now()) => new Date(from + TRASH_DAYS * DAY);

const OPERATION = /^[a-f0-9-]{36}$/i;
const MAX_PICK = 2000;
/** Folder reads here use the raw collection: every Mongoose query hides deleted folders. */
const rawFolders = (q: object) => Folder.collection.find(q as any).toArray() as Promise<any[]>;

interface Pick { slugs: string[]; operations: string[] }
export function cleanPick(body: any): Pick | null {
  const list = (v: unknown, ok: (s: string) => boolean) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !ok(x))) return null;
    return [...new Set(v as string[])];
  };
  const slugs = list(body?.slugs ?? (body?.slug === undefined ? undefined : [body.slug]), (s) => s.length > 0 && s.length <= 128);
  const operations = list(body?.operations ?? (body?.operation === undefined ? undefined : [body.operation]), (s) => OPERATION.test(s));
  if (!slugs || !operations || !(slugs.length + operations.length) || slugs.length + operations.length > MAX_PICK) return null;
  return { slugs, operations };
}

const handler = (fail: string, fn: (req: Request, res: Response, userId: string) => Promise<unknown>) => async (req: Request, res: Response) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try { await fn(req, res, auth.id); } catch (err) {
    console.error('[trash]', err);
    if (!res.headersSent) res.status(500).json({ error: fail });
  }
};

// GET /mydrops/trash → {files, folders}. Drops deleted with their folder are counted in it, not listed.
router.get('/mydrops/trash', handler('Could not load Trash', async (req, res, userId) => {
  const [files, folders, live] = await Promise.all([
    // Pictures stay out of the list: each has an address of its own (/thumb/:slug).
    UserFile.aggregate([
      { $match: { user_id: userId, trashed_at: { $ne: null }, trash_purging: { $ne: true } } },
      { $sort: { trashed_at: -1, _id: 1 } },
      { $limit: TRASH.listed + 1 },
      { $set: { has_thumbnail: { $gt: [{ $strLenBytes: { $ifNull: ['$thumbnail', ''] } }, 0] } } },
      { $unset: ['thumbnail', 'enc_thumb', 'enc_slot'] },
    ]) as Promise<any[]>,
    rawFolders({ user_id: userId, deleted_at: { $exists: true } }),
    Folder.find({ user_id: userId }).select('name').lean(),
  ]);
  const more = files.length > TRASH.listed;
  if (more) files.pop();
  const names = new Map<string, string>([...folders, ...live].map((f: any) => [String(f._id), f.name]));
  const from = (id?: string | null) => (id && names.get(id)) || 'My Drops';
  const inOperation = new Map<string, any[]>();
  for (const f of folders) inOperation.set(f.trash_operation, [...(inOperation.get(f.trash_operation) ?? []), f]);
  const totals = new Map<string, { drops: number; bytes: number }>();
  const single: any[] = [];
  for (const f of files) {
    if (!inOperation.has(f.trash_operation)) { single.push({ ...f, trash_from: from(f.folder_id) }); continue; }
    const t = totals.get(f.trash_operation) ?? { drops: 0, bytes: 0 };
    t.drops++; t.bytes += f.size || 0;
    totals.set(f.trash_operation, t);
  }
  const out = [...inOperation].map(([operation, list]) => {
    const ids = new Set(list.map((f) => String(f._id)));
    const root = list.find((f) => !f.parent_id || !ids.has(f.parent_id)) ?? list[0];
    return {
      operation, id: root._id, name: root.name, color: root.color ?? 'default', icon: root.icon ?? '', encrypted: !!root.encrypted,
      drops: 0, bytes: 0, ...totals.get(operation), trashed_at: root.deleted_at, trash_purge_at: root.trash_purge_at ?? null, trash_from: from(root.parent_id),
    };
  }).sort((a, b) => +new Date(b.trashed_at) - +new Date(a.trashed_at));
  res.json({ files: single, folders: out, ...(more && { more }) });
}));

// POST /mydrops/trash {slugs, operation} — move to Trash.
router.post('/mydrops/trash', handler('Could not move files to Trash', async (req, res, userId) => {
  const { slugs, operation } = req.body ?? {};
  if (!Array.isArray(slugs) || !slugs.length || slugs.length > 100 || slugs.some((s) => typeof s !== 'string' || !s || s.length > 128)
    || typeof operation !== 'string' || !OPERATION.test(operation)) return res.status(400).json({ error: 'Invalid Trash request' });
  const scope = { user_id: userId, slug: { $in: slugs } };
  await UserFile.updateMany({ ...scope, trashed_at: null }, { $set: { trashed_at: new Date(), trash_operation: operation, trash_purge_at: purgeDate() } });
  const files = await UserFile.find({ ...scope, trash_operation: operation }).select('slug -_id').lean();
  res.json({ moved: files.map((f) => f.slug), operation });
}));

// POST /mydrops/trash/restore {slug | slugs, operation | operations}
router.post('/mydrops/trash/restore', handler('Could not restore files', async (req, res, userId) => {
  const pick = cleanPick(req.body);
  if (!pick) return res.status(400).json({ error: 'Pick something to restore' });
  // Folders first, so their drops never point at a folder that isn't there.
  const folders = await restoreFolders(userId, pick.operations);
  const r = await UserFile.updateMany(
    { user_id: userId, trashed_at: { $ne: null }, trash_purging: { $ne: true }, $or: [{ slug: { $in: pick.slugs } }, { trash_operation: { $in: pick.operations } }] },
    { $unset: { trashed_at: 1, trash_operation: 1, trash_purge_at: 1 } },
  );
  // Restored into a folder that was deleted meanwhile: back to the top level.
  const live = await Folder.find({ user_id: userId }).distinct('_id');
  await UserFile.updateMany({ user_id: userId, trashed_at: null, folder_id: { $nin: [null, ...live] } }, { $set: { folder_id: null } });
  res.json({ restored: r.modifiedCount, folders });
}));

// POST /mydrops/trash/purge {slugs, operations} or {all: true} — delete forever. It leaves Trash at once;
// the bytes follow in the background, because many Telegram deletes take a while.
router.post('/mydrops/trash/purge', handler('Could not delete these items', async (req, res, userId) => {
  const all = req.body?.all === true;
  const pick = all ? null : cleanPick(req.body);
  if (!all && !pick) return res.status(400).json({ error: 'Pick something to delete' });
  const mine = { user_id: userId, trashed_at: { $ne: null }, trash_purging: { $ne: true } };
  const r = await UserFile.updateMany(pick ? { ...mine, $or: [{ slug: { $in: pick.slugs } }, { trash_operation: { $in: pick.operations } }] } : mine,
    { $set: { trash_purging: true, trash_purge_at: new Date() } });
  const f = await Folder.collection.deleteMany({ user_id: userId, deleted_at: { $exists: true }, ...(pick && { trash_operation: { $in: pick.operations } }) } as any);
  res.json({ deleted: r.modifiedCount, folders: f.deletedCount });
  void sweepTrash();
}));

router.delete('/mydrops/trash/:slug', handler('Could not permanently delete file', async (req, res, userId) => {
  const claim = await UserFile.findOneAndUpdate(
    { user_id: userId, slug: req.params.slug, trashed_at: { $ne: null }, trash_purging: { $ne: true } },
    { $set: { trash_purging: true, trash_purge_at: new Date() } });
  if (!claim) return res.status(404).json({ error: 'File unavailable in Trash' });
  res.json({ success: true });
  void sweepTrash();
}));

/** Trash from before the 30-day rule gets its 30 days from now, never less than what the app promises. */
export async function startTrashClock(): Promise<void> {
  const trash_purge_at = purgeDate();
  await UserFile.updateMany({ trashed_at: { $ne: null }, trash_purge_at: { $exists: false } }, { $set: { trash_purge_at } });
  await Folder.collection.updateMany({ deleted_at: { $exists: true }, trash_purge_at: { $exists: false } } as any, { $set: { trash_purge_at } });
}

const RETRY_MS = 15 * 60 * 1000;
const nextTry = new Map<string, number>();
let sweeping: Promise<void> | null = null;
let again = false;
/** Remove what is due: past its 30 days, or deleted forever (also after a restart mid-way). One at a time. */
export function sweepTrash(): Promise<void> {
  if (sweeping) { again = true; return sweeping; }
  sweeping = (async () => {
    do { again = false; await sweepOnce(); } while (again);
  })().catch((err) => console.error('[trash] sweep failed:', err)).finally(() => { sweeping = null; });
  return sweeping;
}
async function sweepOnce() {
  await clearRemovedAccounts();
  const now = new Date();
  await UserFile.updateMany({ trashed_at: { $ne: null }, trash_purge_at: { $lte: now }, trash_purging: { $ne: true } }, { $set: { trash_purging: true } });
  await Folder.collection.deleteMany({ deleted_at: { $exists: true }, trash_purge_at: { $lte: now } } as any);
  const rows = await UserFile.find({ trash_purging: true }).select('slug user_id').lean();
  for (const { slug, user_id } of rows) {
    if ((nextTry.get(slug) ?? 0) > Date.now()) continue;
    const r = await deleteUserDrop(slug, { id: user_id }, true).catch((err) => { console.error(`[trash] ${slug}:`, err?.message); return { ok: false }; });
    if (r.ok) nextTry.delete(slug); else nextTry.set(slug, Date.now() + RETRY_MS);
  }
  await finishRemovedAccounts();
}

export default router;
