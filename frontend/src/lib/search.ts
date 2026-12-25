import type { FileItem } from '../types';
import { shownName } from './fileName.ts';
import type { FolderNode } from './folders';

type Node = Pick<FolderNode, 'id' | 'name' | 'parent_id' | 'encrypted'>;
type Found = Pick<FileItem, 'name' | 'folder_id' | 'tags'> & Partial<Pick<FileItem, 'type' | 'note'>>;

/** What was typed, ready to compare. */
export const tidyQuery = (q: string) => q.trim().toLowerCase();

/** 3 = the name starts with it, 2 = a word in it does, 1 = it is somewhere in the name, 0 = no. */
export function nameRank(name: string | undefined, q: string): 0 | 1 | 2 | 3 {
  const at = (name ?? '').toLowerCase().indexOf(q);
  if (!q || at < 0) return 0;
  if (at === 0) return 3;
  return (name ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q)) ? 2 : 1;
}

/** A drop is found by its name, its tags, or the name of the folder it is in. */
export const matches = (f: Found, q: string, folder?: { name: string }) =>
  [f.name, shownName(f), folder?.name, ...(f.tags ?? [])].some((v) => v?.toLowerCase().includes(q));

/** The folders search may name: a locked one yes, what is inside it no. */
export const namedFolders = <T extends Node>(folders: T[], byId: Map<string, Node>, open: boolean) =>
  (open ? folders : folders.filter((f) => !f.encrypted || !f.parent_id || !byId.get(f.parent_id)?.encrypted));

/** How many folders search has to leave out because they are locked. */
export const lockedCount = (folders: Node[], byId: Map<string, Node>, open: boolean) =>
  (open ? 0 : namedFolders(folders, byId, open).filter((f) => f.encrypted).length);

const time = (f: FileItem) => new Date(f.created_at || f.uploadedAt || 0).getTime();
export const newest = (files: FileItem[], n: number) => [...files].sort((a, b) => time(b) - time(a)).slice(0, n);

/** Folders, files and notes for what was typed, best match first, then newest. `files` leaves out locked and expired ones already;
 *  `inside` has the notes that hold the words in their text (by slug), whatever they are called. */
export function find<T extends Node>(typed: string, files: FileItem[], folders: T[], byId: Map<string, Node>, open: boolean, inside?: Map<string, string>) {
  const q = tidyQuery(typed);
  if (!q) return { folders: [] as T[], files: [] as FileItem[], notes: [] as FileItem[] };
  const hits = files.filter((f) => inside?.has(f.slug || f.id) || matches(f, q, f.folder_id ? byId.get(f.folder_id) : undefined))
    .sort((a, b) => nameRank(shownName(b), q) - nameRank(shownName(a), q) || time(b) - time(a));
  return {
    folders: namedFolders(folders, byId, open).filter((f) => nameRank(f.name, q))
      .sort((a, b) => nameRank(b.name, q) - nameRank(a.name, q) || a.name.localeCompare(b.name, undefined, { numeric: true })),
    files: hits.filter((f) => f.type !== 'note'),
    notes: hits.filter((f) => f.type === 'note'),
  };
}

/** Which row is chosen: the one picked, wherever later results moved it to; else the first that isn't `skip`. */
export function rowAt(ids: string[], picked: string | null, skip: string): number {
  const at = picked === null ? -1 : ids.indexOf(picked);
  return at >= 0 ? at : Math.max(0, ids.findIndex((id) => id !== skip));
}
