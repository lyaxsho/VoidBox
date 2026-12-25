import { BASE_URL, thumbUrl } from './api';
import type { FileItem } from '../types';
import { sayGone, type FolderIcon } from './folders';

export async function trashRequest<T>(path = '', body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  const token = localStorage.getItem('voidbox_token');
  const response = await fetch(BASE_URL + '/mydrops/trash' + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'Trash request failed');
  return result as T;
}

interface InTrash { trashed_at: string; trash_purge_at: string | null; trash_from: string }
export type TrashedFile = FileItem & InTrash;
export interface TrashedFolder extends InTrash {
  /** The delete it went with: restoring or deleting it covers everything inside. */
  operation: string; id: string; name: string; color: string; icon: FolderIcon; encrypted: boolean; drops: number; bytes: number;
}
export interface TrashList { files: TrashedFile[]; folders: TrashedFolder[] }
export interface TrashPick { slugs: string[]; operations: string[] }

/** Cards show the stored picture, like in My Drops. An encrypted file has none here. */
export const getTrash = async (): Promise<TrashList> => {
  const list = await trashRequest<{ files: (TrashedFile & { has_thumbnail?: boolean })[]; folders: TrashedFolder[] }>('?lite=1');
  return { ...list, files: list.files.map((f) => (f.has_thumbnail && !f.thumbnail ? { ...f, thumbnail: thumbUrl(f.slug || f.id) } : f)) };
};
export const restoreTrash = (pick: Partial<TrashPick>) => trashRequest<{ restored: number; folders: { id: string; name: string }[] }>('/restore', pick);
export const purgeTrash = (pick: TrashPick | { all: true }) => trashRequest<{ deleted: number }>('/purge', pick);

/** Whole days left, never below 1 while it is still there. */
export const daysLeft = (item: InTrash, now = Date.now()) =>
  Math.max(1, Math.ceil(((item.trash_purge_at ? new Date(item.trash_purge_at).getTime() : now) - now) / 86_400_000));

/** The most the server takes in one request. */
const TRASH_STEP = 100;
/** Moves files to Trash, any number of them, under one operation: one Undo brings all of them back. `error` when only part of them went. */
export async function trashDrops(slugs: string[]): Promise<{ operation: string; moved: string[]; error?: unknown }> {
  const operation = crypto.randomUUID(), moved: string[] = [];
  for (let i = 0; i < slugs.length; i += TRASH_STEP) {
    try {
      const went = (await trashRequest<{ moved: string[] }>('', { slugs: slugs.slice(i, i + TRASH_STEP), operation })).moved;
      moved.push(...went);
      sayGone({ slugs: went });
    } catch (error) {
      if (!moved.length) throw error;
      return { operation, moved: [...new Set(moved)], error };
    }
  }
  if (!moved.length) throw new Error('No files moved to Trash');
  return { operation, moved: [...new Set(moved)] };
}
