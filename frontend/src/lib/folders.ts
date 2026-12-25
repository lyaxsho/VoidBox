/**
 * folders.ts — the folder tree (nested folders), shared by every screen.
 *
 * Server: backend/src/folders.ts + extract.ts. Folders are a flat list with parent_id; this module
 * keeps one cached copy, lets components subscribe (useFolders), and wraps every folder call.
 * A drop's folder is UserFile.folder_id (null / missing = top level, "My Drops").
 */
import { useSyncExternalStore } from 'react';
import { onLeaveAccount, sameAccount } from './account';
import { BASE_URL, authHeader, getDownloadToken } from './api';

export interface FolderNode {
  id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
  /** Drops directly inside (not in subfolders), not trashed. */
  drops: number;
  bytes: number;
  /** When a drop was last added to it or moved in, directly; null when it holds none. An older server leaves it out. */
  changed_at?: string | null;
  subfolders: number;
  /** Working share links to this folder. */
  links?: number;
  /** Phase 6: starred folders sort first; colour/icon are preset names (FOLDER_COLORS / FOLDER_ICONS). */
  starred?: boolean;
  color?: FolderColor;
  icon?: FolderIcon;
  /** Files in it (and in its subfolders) are encrypted in the browser: lib/vault. */
  encrypted?: boolean;
}

export type FolderColor = 'default' | 'mist' | 'sky' | 'sage' | 'sand' | 'ember' | 'rose' | 'graphite';
export type FolderIcon = '' | 'brief' | 'cap' | 'camera' | 'music' | 'code' | 'heart' | 'plane' | 'home' | 'book' | 'film' | 'receipt' | 'game' | 'lock';
/** Folder art tint per preset (muted so it sits on black and on light). Order = the picker's order. */
export const FOLDER_COLORS: { id: FolderColor; label: string; hex: string }[] = [
  { id: 'default', label: 'Default', hex: '#aaa1bc' }, { id: 'mist', label: 'Mist', hex: '#b2b8c0' },
  { id: 'sky', label: 'Sky', hex: '#93abc5' }, { id: 'sage', label: 'Sage', hex: '#a0b69c' },
  { id: 'sand', label: 'Sand', hex: '#c4b391' }, { id: 'ember', label: 'Ember', hex: '#c59f87' },
  { id: 'rose', label: 'Rose', hex: '#c39ca9' }, { id: 'graphite', label: 'Graphite', hex: '#85858c' },
];
export const FOLDER_ICONS: FolderIcon[] = ['', 'brief', 'cap', 'camera', 'music', 'code', 'heart', 'plane', 'home', 'book', 'film', 'receipt', 'game', 'lock'];
export const folderHex = (c?: string) => (FOLDER_COLORS.find((x) => x.id === c) ?? FOLDER_COLORS[0]).hex;

export class FolderApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public body?: any) { super(message); }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { ...authHeader(), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new FolderApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code, data);
  return data as T;
}

// ── Store ──────────────────────────────────────────────────────────────────────────────────────

type State = { folders: FolderNode[]; loaded: boolean; loading: boolean; error: string | null };
let state: State = { folders: [], loaded: false, loading: false, error: null };
const listeners = new Set<() => void>();
const emit = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

let inflight: Promise<FolderNode[]> | null = null;
/** Goes up with every change made here: a list asked for before the last one is old, and is asked for again. */
let changes = 0;
/** Fetch the tree (deduplicated: callers in the same moment share one request). */
export function refreshFolders(): Promise<FolderNode[]> {
  if (inflight) return inflight;
  if (!authHeader().Authorization) { emit({ folders: [], loaded: true }); return Promise.resolve([]); }
  emit({ loading: true });
  const same = sameAccount();
  const ask = async (): Promise<{ folders: FolderNode[] }> => { const at = changes, r = await call<{ folders: FolderNode[] }>('GET', '/folders'); return at === changes || !same() ? r : ask(); };
  const run: Promise<FolderNode[]> = ask()
    .then((r) => { if (!same()) return []; emit({ folders: r.folders, loaded: true, loading: false, error: null }); return r.folders; })
    .catch((e) => { if (same()) emit({ loading: false, error: e.message }); throw e; })
    .finally(() => { if (inflight === run) inflight = null; });
  return (inflight = run);
}
/** Sign-out: forget everything. */
export function clearFolders() { inflight = null; setUploadFolder(null); emit({ folders: [], loaded: false, loading: false, error: null }); }
onLeaveAccount(clearFolders);

/** Drops that just went from one folder to another, or away (`to` left out): the counts change now, and the server's follow. */
export function shiftDrops(moved: { from?: string | null; to?: string | null; size?: number }[]) {
  const by = new Map<string, { drops: number; bytes: number; added: boolean }>();
  const add = (id: string | null | undefined, n: 1 | -1, size = 0) => {
    if (!id) return;
    const d = by.get(id) ?? { drops: 0, bytes: 0, added: false };
    by.set(id, { drops: d.drops + n, bytes: d.bytes + n * size, added: d.added || n > 0 });
  };
  for (const m of moved) if ((m.from ?? null) !== (m.to ?? null)) { add(m.from, -1, m.size); add(m.to, 1, m.size); }
  if (!by.size) return;
  changes++;
  const now = new Date().toISOString();
  emit({ folders: state.folders.map((f) => { const d = by.get(f.id); if (!d) return f; const drops = Math.max(0, f.drops + d.drops);
    return { ...f, drops, bytes: drops ? Math.max(0, f.bytes + d.bytes) : 0, changed_at: !drops ? null : d.added ? now : f.changed_at }; }) });
}
/** Files or whole folders went to Trash: every list on screen lets go of them at once. */
export const GONE_EVENT = 'vb-files-gone';
export const sayGone = (gone: { slugs?: string[]; folders?: string[] }) => { window.dispatchEvent(new CustomEvent(GONE_EVENT, { detail: gone })); };

export function getFoldersSnapshot(): FolderNode[] { return state.folders; }

/** Helpers over a folder list (pure: usable with any snapshot). */
export function folderHelpers(folders: FolderNode[]) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const kids = new Map<string | null, FolderNode[]>();
  for (const f of folders) { const k = kids.get(f.parent_id) ?? []; k.push(f); kids.set(f.parent_id, k); }
  for (const list of kids.values()) list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  /** Root → folder (inclusive). Unknown id → []. */
  const pathTo = (id: string | null | undefined): FolderNode[] => {
    const out: FolderNode[] = [];
    for (let f = id ? byId.get(id) : undefined, guard = 0; f && guard < 200; f = f.parent_id ? byId.get(f.parent_id) : undefined, guard++) out.unshift(f);
    return out;
  };
  /** The folder and everything below it. */
  const descendants = (id: string): Set<string> => {
    const out = new Set<string>([id]);
    const stack = [id];
    while (stack.length) for (const c of kids.get(stack.pop()!) ?? []) { out.add(c.id); stack.push(c.id); }
    return out;
  };
  /** "/muj/Sem 5/Labs" ↔ id (case-insensitive), for the Ctrl+L path bar. */
  const pathString = (id: string | null | undefined) => '/' + pathTo(id).map((f) => f.name).join('/');
  const resolvePath = (p: string): FolderNode | null | undefined => {
    const parts = p.split('/').map((s) => s.trim()).filter(Boolean);
    let parent: string | null = null; let node: FolderNode | null = null;
    for (const part of parts) {
      node = (kids.get(parent) ?? []).find((f) => f.name.toLowerCase() === part.toLowerCase()) ?? null;
      if (!node) return undefined; // no such path
      parent = node.id;
    }
    return node; // null = top level
  };
  return { byId, children: (parentId: string | null) => kids.get(parentId) ?? [], pathTo, descendants, pathString, resolvePath };
}

/** The nearest folder, this one or one above it, that has a working share link. Encrypted folders are in none. */
export function sharedAbove(folders: FolderNode[], id: string | null | undefined): FolderNode | undefined {
  const path = folderHelpers(folders).pathTo(id);
  return path.some((f) => f.encrypted) ? undefined : path.reverse().find((f) => (f.links ?? 0) > 0);
}

let kept: { folders: FolderNode[]; helpers: ReturnType<typeof folderHelpers> } | undefined;
/** The same helpers for the same list. A new `byId` on every render re-ran whatever depends on it, also searches on the server. */
export function sameHelpers(folders: FolderNode[]) {
  if (kept?.folders !== folders) kept = { folders, helpers: folderHelpers(folders) };
  return kept.helpers;
}

/** Subscribe to the folder tree. Loads it on first use. */
export function useFolders() {
  const snap = useSyncExternalStore(subscribe, () => state, () => state);
  if (!snap.loaded && !snap.loading && !inflight && authHeader().Authorization) queueMicrotask(() => { if (!state.loaded) void refreshFolders().catch(() => {}); });
  return { ...snap, ...sameHelpers(snap.folders), refresh: refreshFolders };
}

// ── Calls ──────────────────────────────────────────────────────────────────────────────────────

export type OnConflict = 'error' | 'keep_both' | 'reuse';
export async function createFolder(name: string, parentId: string | null, onConflict: OnConflict = 'error', encrypted = false) {
  const r = await call<{ folder: { id: string; parent_id: string | null; name: string }; reused?: boolean }>('POST', '/folders', { name, parent_id: parentId, on_conflict: onConflict, ...(encrypted && { encrypted }) });
  void refreshFolders().catch(() => {});
  return r.folder;
}
export async function renameFolder(id: string, name: string) {
  const r = await call<{ folder: { id: string; name: string } }>('PATCH', `/folders/${encodeURIComponent(id)}`, { name });
  void refreshFolders().catch(() => {});
  return r.folder;
}
/** Star / colour / icon. Updates the cached tree at once and rolls back if the server says no. */
export async function setFolderLook(id: string, look: { starred?: boolean; color?: FolderColor; icon?: FolderIcon }) {
  const before = state.folders;
  emit({ folders: state.folders.map((f) => (f.id === id ? { ...f, ...look } : f)) });
  try {
    await call('PATCH', `/folders/${encodeURIComponent(id)}`, look);
  } catch (e) { emit({ folders: before }); throw e; }
}
/** Move a folder under another (null = top level). Throws code 'cycle' or 'exists'. */
export async function moveFolder(id: string, parentId: string | null) {
  const r = await call<{ folder: { id: string } }>('PATCH', `/folders/${encodeURIComponent(id)}`, { parent_id: parentId });
  changes++;
  emit({ folders: state.folders.map((f) => (f.id === id ? { ...f, parent_id: parentId } : f)) });
  void refreshFolders().catch(() => {});
  return r.folder;
}
/** Delete a folder and its subfolders; every drop inside goes to Trash (undo with the operation id). */
export async function deleteFolder(id: string) {
  const r = await call<{ folders_deleted: number; trashed: number; operation: string }>('DELETE', `/folders/${encodeURIComponent(id)}`);
  const gone = folderHelpers(state.folders).descendants(id);
  changes++;
  emit({ folders: state.folders.filter((f) => !gone.has(f.id)) });
  sayGone({ folders: [...gone] });
  void refreshFolders().catch(() => {});
  return r;
}

export type TreeMode = 'check' | 'keep_both' | 'merge';
export interface TreeCheck { exists: boolean; existing: { id: string; name: string } | null; suggested: string }
export interface TreeResult { root_id: string; root_name: string; map: Record<string, string>; existing: Record<string, string[]> }
/** Folder upload: `dirs` are paths relative to the picked folder ("Day 1", "Day 1/Raw"). */
export function checkFolderTree(parentId: string | null, root: string) {
  return call<TreeCheck>('POST', '/folders/tree', { parent_id: parentId, root, dirs: [], mode: 'check' });
}
export async function createFolderTree(parentId: string | null, root: string, dirs: string[], mode: 'keep_both' | 'merge') {
  const r = await call<TreeResult>('POST', '/folders/tree', { parent_id: parentId, root, dirs, mode });
  void refreshFolders().catch(() => {});
  return r;
}

/** Folder as a streamed ZIP (download-only token in the URL, like file downloads). */
export function folderZipUrl(id: string): string {
  const t = getDownloadToken();
  return `${BASE_URL}/folders/${encodeURIComponent(id)}/zip${t ? `?token=${encodeURIComponent(t)}` : ''}`;
}

/** Several drops and folders as one ZIP: the server takes the list, the browser downloads the ticket. */
export const createZip = (slugs: string[], folders: string[]) =>
  call<{ id: string; name: string; files: number; bytes: number; locked: number }>('POST', '/zip', { slugs, folders });
export function zipUrl(id: string): string {
  const t = getDownloadToken();
  return `${BASE_URL}/zip/${encodeURIComponent(id)}${t ? `?token=${encodeURIComponent(t)}` : ''}`;
}

/** Move a drop to a folder (null = top level). */
export function moveDropToFolder(slug: string, folderId: string | null) {
  return call<{ file: any }>('PATCH', `/mydrops/${encodeURIComponent(slug)}`, { folder_id: folderId });
}

// ── Archives ───────────────────────────────────────────────────────────────────────────────────

// The folder open in My Drops is where the next upload goes: files dropped, pasted or picked from there must
// not land in My Drops, least of all unencrypted when that folder is an encrypted one.
let uploadFolder: string | null = null;
/** Where the upload page keeps its folder across a reload (this tab only). */
export const UPLOAD_FOLDER_KEY = 'vb-upload-folder-id';
const UPLOAD_FOLDER_EVENT = 'vb-upload-target';
export const getUploadFolder = () => uploadFolder;
export function setUploadFolder(id: string | null) {
  if (id === uploadFolder) return;
  uploadFolder = id;
  try { if (id) sessionStorage.setItem(UPLOAD_FOLDER_KEY, id); else sessionStorage.removeItem(UPLOAD_FOLDER_KEY); } catch { /* blocked */ }
  window.dispatchEvent(new CustomEvent(UPLOAD_FOLDER_EVENT, { detail: id }));
}
export function onUploadFolder(fn: (id: string | null) => void) {
  const on = (e: Event) => fn((e as CustomEvent<string | null>).detail);
  window.addEventListener(UPLOAD_FOLDER_EVENT, on);
  return () => window.removeEventListener(UPLOAD_FOLDER_EVENT, on);
}

export const EXTRACTABLE = /\.(zip|tar|tar\.gz|tgz)$/i;
export interface ExtractJob {
  id: string; slug: string; archive: string; kind: 'zip' | 'tar' | 'tgz';
  state: 'running' | 'done' | 'failed';
  folder_id: string | null; folder_name: string | null;
  total: number | null; done: number; bytes: number;
  skipped: { path: string; reason: string }[]; skipped_count: number;
  error?: string; limit_reached?: boolean;
}
/** Start extracting a ZIP/TAR/TAR.GZ drop into `destFolderId` (null = top level). */
export async function extractArchive(slug: string, destFolderId: string | null, newFolder: boolean) {
  const r = await call<{ job: ExtractJob }>('POST', `/mydrops/${encodeURIComponent(slug)}/extract`, { dest_folder_id: destFolderId, new_folder: newFolder });
  return r.job;
}
export async function getExtractJob(id: string) {
  return (await call<{ job: ExtractJob }>('GET', `/extract-jobs/${encodeURIComponent(id)}`)).job;
}
