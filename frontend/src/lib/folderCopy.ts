/** Folder wording shared by My Drops, the sidebar, the Move tree and the dashboard (Phase 3 copy table). */
import { FolderApiError, type FolderNode, folderHelpers } from './folders';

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

/** Everything under a folder (inclusive): subfolder count (excluding itself), drops and bytes. */
export function subtreeTotals(folders: FolderNode[], id: string) {
  const h = folderHelpers(folders);
  const ids = h.descendants(id);
  let drops = 0, bytes = 0;
  for (const fid of ids) { const f = h.byId.get(fid); if (f) { drops += f.drops; bytes += f.bytes; } }
  return { ids, folders: ids.size - 1, drops, bytes };
}

/** A folder's label everywhere: its folders, and every drop inside it however deep. */
export const folderCount = (folders: FolderNode[], f: FolderNode) => countLabel(f.subfolders, subtreeTotals(folders, f.id).drops);

/** Case-insensitive name clash among a parent's children. */
export function siblingClash(children: FolderNode[], name: string, exceptId?: string) {
  const k = name.trim().normalize('NFC').toLowerCase();
  return children.find((c) => c.id !== exceptId && c.name.normalize('NFC').toLowerCase() === k);
}
