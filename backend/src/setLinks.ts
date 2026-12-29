/**
 * What a link to a folder, or to several picked files, opens (#7). The link holds only the folder's id or
 * the picked slugs; what is inside is looked up each time, so a folder link follows its folder.
 *
 * Restricted keeps its meaning: such a drop is in no link until its owner includes it, which sets it to
 * "links". Encrypted drops are never in one: only the owner's passphrase opens them.
 */
import { File, UserFile } from './models.js';
import { effectiveAccess } from './sharing.js';
import { loadTree, under, TooMany, type IFolder } from './folders.js';
import { ENC_MIME } from './vault.js';
import { FOLDERS } from './limits.js';

export interface SetSpec { folder_id?: string; slugs?: string[] }
export interface Member { slug: string; name: string; size: number; mimetype: string; type?: string; folder_id: string | null; open: boolean; /** People invited by email. */ people: number }
export interface SetContents {
  /** The folder, or null for picked files. */
  root: IFolder | null;
  /** Everything not encrypted below the root, itself included. */
  folders: IFolder[];
  /** By name. `open`: the link opens it; the others are Restricted. */
  files: Member[];
  /** How many encrypted files were left out. */
  sealed: number;
}
export const isSet = (l: SetSpec) => !!(l.folder_id || l.slugs?.length);

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const gone = (f: any) => !!f.expiry_at && new Date(f.expiry_at).getTime() <= Date.now();
const isSealed = (r: any) => !!r.enc || r.mimetype === ENC_MIME;

/** One answer per spec; null when its folder is gone or encrypted. One read of the folders and one of the drops for all. */
export async function contentsOf(userId: string, specs: SetSpec[]): Promise<(SetContents | null)[]> {
  if (!specs.length) return [];
  const tree = specs.some((s) => s.folder_id) ? await loadTree(userId) : null;
  const below = specs.map((s) => (s.folder_id && tree ? under(tree, s.folder_id) : []));
  const folderIds = [...new Set(below.flatMap((l) => l.map((f) => f._id)))], slugs = [...new Set(specs.flatMap((s) => s.slugs ?? []))];
  const fields = 'slug name size mimetype type folder_id enc';
  const read = async (where: object) => {
    const rows = await UserFile.find({ user_id: userId, trashed_at: null, ...where }).select(fields).limit(FOLDERS.zipEntries + 1).lean() as any[];
    if (rows.length > FOLDERS.zipEntries) throw new TooMany();
    return rows;
  };
  const [inside, picked] = await Promise.all([
    folderIds.length ? read({ folder_id: { $in: folderIds } }) : [], slugs.length ? read({ slug: { $in: slugs } }) : []]);
  const meta = new Map<string, any>();
  const all = [...new Set([...inside, ...picked].filter((r) => !isSealed(r)).map((r) => r.slug))];
  if (all.length) for (const f of await File.find({ slug: { $in: all } }, { slug: 1, access: 1, storage_mode: 1, expiry_at: 1, shared_with: 1 }).lean() as any[]) meta.set(f.slug, f);
  const members = (rows: any[]): Member[] => rows.filter((r) => !isSealed(r) && meta.has(r.slug) && !gone(meta.get(r.slug)))
    .map((r) => ({ slug: r.slug, name: r.name, size: r.size ?? 0, mimetype: r.mimetype ?? '', type: r.type, folder_id: r.folder_id ?? null, open: effectiveAccess(meta.get(r.slug)) !== 'restricted', people: meta.get(r.slug).shared_with?.length ?? 0 }))
    .sort((a, b) => byName.compare(a.name, b.name));
  return specs.map((s, i) => {
    if (s.folder_id) {
      const root = tree!.byId.get(s.folder_id);
      if (!root || root.encrypted) return null;
      const ids = new Set(below[i].map((f) => f._id)), rows = inside.filter((r) => ids.has(r.folder_id));
      return { root, folders: below[i].filter((f) => !f.encrypted).sort((a, b) => byName.compare(a.name, b.name)), files: members(rows), sealed: rows.filter(isSealed).length };
    }
    const want = new Set(s.slugs), rows = picked.filter((r) => want.has(r.slug));
    return { root: null, folders: [], files: members(rows), sealed: rows.filter(isSealed).length };
  });
}

/** One drop of a link, if the link opens it now: the check for every download, without reading the whole folder. */
export async function openedBy(link: SetSpec & { user_id: string }, slug: string): Promise<any | null> {
  if (!link.folder_id && !link.slugs?.includes(slug)) return null;
  const [row, file] = await Promise.all([
    UserFile.findOne({ slug, user_id: link.user_id, trashed_at: null }).select('slug name type folder_id enc mimetype thumbnail').lean() as any,
    File.findOne({ slug }).lean() as any,
  ]);
  if (!row || isSealed(row)) return null;
  if (link.folder_id) {
    const tree = await loadTree(link.user_id);
    const root = tree.byId.get(link.folder_id);
    let f = row.folder_id ? tree.byId.get(row.folder_id) : undefined;
    if (!root || root.encrypted) return null;
    for (let d = 0; f && f._id !== root._id && d < 256; d++) f = f.encrypted || !f.parent_id ? undefined : tree.byId.get(f.parent_id);
    if (f?._id !== root._id) return null;
  }
  return file && !gone(file) && effectiveAccess(file) !== 'restricted' ? { file, row } : null;
}

/** The folders a receiver sees: those with something in them for this link. A folder with only Restricted files would tell its name. */
export function shownFolders(set: SetContents): IFolder[] {
  const byId = new Map(set.folders.map((f) => [f._id, f])), keep = new Set<string>();
  for (const m of set.files) if (m.open) for (let f = m.folder_id ? byId.get(m.folder_id) : undefined; f && !keep.has(f._id); f = f.parent_id ? byId.get(f.parent_id) : undefined) keep.add(f._id);
  return set.folders.filter((f) => keep.has(f._id) && f._id !== set.root?._id);
}
