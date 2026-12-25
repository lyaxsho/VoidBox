/** Folder wording shared by My Drops, the sidebar, the Move tree and the dashboard (Phase 3 copy table). */
import { FolderApiError, type FolderNode, folderHelpers } from './folders';
import { ago } from './dates';
import { getVault } from './vault';

/** Expired drops wait for the server's clean-up; no page shows or counts them. */
export const isLive = (f: { expiry_at?: string | Date | null }) => !f.expiry_at || new Date(f.expiry_at).getTime() > Date.now();

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "3 folders · 12 drops", only the non-zero parts; "Empty" when both are zero. */
export function countLabel(folders: number, drops: number, empty = 'Empty'): string {
  const parts = [folders ? plural(folders, 'folder') : '', drops ? plural(drops, 'drop') : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : empty;
}

/** Rename / new-folder clash. */
export const existsMessage = (name: string) =>
  `There’s already a folder named “${name}” here. Names can’t differ only by capital letters.`;

/** Friendly text for a folder API failure (409 exists → the copy-table line). */
export function folderErrorMessage(e: unknown, attemptedName?: string): string {
  if (e instanceof FolderApiError && e.code === 'exists') return existsMessage(attemptedName ?? '');
  if (e instanceof FolderApiError && e.code === 'cycle') return 'Can’t move a folder into itself.';
  return e instanceof Error ? e.message : 'Something went wrong.';
}

/** What is in an encrypted folder, its numbers included, stays behind the lock. */
export const isLocked = (f: Pick<FolderNode, 'encrypted'>) => !!f.encrypted && getVault().status !== 'open';

/** Everything under a folder (inclusive): subfolder count (excluding itself), drops, bytes and the last change. Nothing from
 *  inside locked folders is counted. */
export function subtreeTotals(folders: FolderNode[], id: string) {
  const h = folderHelpers(folders);
  const ids = h.descendants(id);
  let drops = 0, bytes = 0, changed: string | undefined;
  for (const fid of ids) {
    const f = h.byId.get(fid);
    if (!f || isLocked(f)) continue;
    drops += f.drops; bytes += f.bytes;
    if (f.changed_at && (!changed || new Date(f.changed_at) > new Date(changed))) changed = f.changed_at;
  }
  return { ids, folders: ids.size - 1, drops, bytes, changed };
}

/** A folder's label everywhere: its folders, and every drop inside it however deep. */
export const folderCount = (folders: FolderNode[], f: FolderNode) => (isLocked(f) ? 'Locked' : countLabel(f.subfolders, subtreeTotals(folders, f.id).drops));

/** A folder's card in My Drops: "13 drops · 1 folder", its size, and when it last changed ("20 days ago"). */
export function folderCard(folders: FolderNode[], f: FolderNode) {
  const t = subtreeTotals(folders, f.id), when = t.changed && ago(t.changed);
  return { count: [t.drops ? plural(t.drops, 'drop') : '', f.subfolders ? plural(f.subfolders, 'folder') : ''].filter(Boolean).join(' · ') || 'Empty', bytes: t.bytes, changed: when && (when === 'Yesterday' ? 'yesterday' : when) };
}

/** Case-insensitive name clash among a parent's children. */
export function siblingClash(children: FolderNode[], name: string, exceptId?: string) {
  const k = name.trim().normalize('NFC').toLowerCase();
  return children.find((c) => c.id !== exceptId && c.name.normalize('NFC').toLowerCase() === k);
}
