/**
 * folderUpload.ts — turn a picked or dropped folder into { root name, files with relative paths, dirs }.
 *
 * Sources: <input webkitdirectory> (File.webkitRelativePath = "Trip 2026/Day 1/a.jpg") and drag-and-drop
 * (DataTransferItem.webkitGetAsEntry(), read recursively). System files are left out and counted;
 * the server (POST /folders/tree) then creates every directory once and maps path → folder id.
 */

/** Same cap as the server (backend/src/folders.ts MAX_TREE_ITEMS). */
export const MAX_FOLDER_ITEMS = 10_000;

const SKIP_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
const SKIP_DIRS = new Set(['.git', 'node_modules', '__macosx']);

export interface FolderFile { file: File; /** Directory relative to the root ('' = the root itself). */ dir: string }
export interface CollectedFolder {
  name: string;
  files: FolderFile[];
  /** Every directory relative to the root, empty ones too ('' not included). */
  dirs: string[];
  /** Relative paths left out (system files and folders). */
  skipped: string[];
}

/** Mirrors the server's cleanFolderName, so relative dirs match the keys of the tree map. */
export function cleanSegment(v: string): string {
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/[/\\]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
}
export const cleanDir = (dir: string) => dir.split('/').map(cleanSegment).filter(Boolean).join('/');

/** Why a path segment is left out, or null. `isDir` for directory names. */
function skipReason(name: string, isDir: boolean): boolean {
  const n = name.toLowerCase();
  return isDir ? SKIP_DIRS.has(n) : SKIP_FILES.has(n) || n.startsWith('._');
}

class Builder {
  folders = new Map<string, CollectedFolder>();
  /** What each folder's lists hold already. */
  private known = new Map<CollectedFolder, { dirs: Set<string>; skipped: Set<string> }>();
  private once(f: CollectedFolder, list: 'dirs' | 'skipped', v: string) {
    let k = this.known.get(f);
    if (!k) this.known.set(f, k = { dirs: new Set(), skipped: new Set() });
    if (!k[list].has(v)) { k[list].add(v); f[list].push(v); }
  }
  get(root: string) {
    let f = this.folders.get(root);
    if (!f) { f = { name: root, files: [], dirs: [], skipped: [] }; this.folders.set(root, f); }
    return f;
  }
  /** `parts` = root/…/file name. */
  addFile(parts: string[], file: File) {
    const root = this.get(parts[0]);
    const inner = parts.slice(1, -1);
    const bad = inner.findIndex((p) => skipReason(p, true));
    if (bad >= 0 || skipReason(parts[parts.length - 1], false)) {
      // A skipped folder counts once ("node_modules/"), not once per file inside it.
      const label = bad >= 0 ? inner.slice(0, bad + 1).join('/') + '/' : parts.slice(1).join('/');
      return this.once(root, 'skipped', label);
    }
    root.files.push({ file, dir: inner.join('/') });
    for (let i = 1; i <= inner.length; i++) {
      this.once(root, 'dirs', inner.slice(0, i).join('/'));
    }
  }
  addDir(parts: string[]) {
    const root = this.get(parts[0]);
    const inner = parts.slice(1);
    if (!inner.length) return;
    const bad = inner.findIndex((p) => skipReason(p, true));
    if (bad >= 0) {
      const label = inner.slice(0, bad + 1).join('/') + '/';
      return this.once(root, 'skipped', label);
    }
    this.once(root, 'dirs', inner.join('/'));
  }
  list() { return [...this.folders.values()]; }
}

/** Files from <input webkitdirectory> (or any files carrying webkitRelativePath). */
export function collectFromRelativePaths(files: File[]): CollectedFolder[] {
  const b = new Builder();
  let seen = 0;
  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rel.split('/').filter(Boolean);
    if (parts.length < 2) continue;
    b.addFile(parts, file);
    if (!parts.slice(1, -1).some((p) => skipReason(p, true)) && ++seen > MAX_FOLDER_ITEMS) break;
  }
  return seen > MAX_FOLDER_ITEMS ? capped(b.list()) : b.list();
}

/** Reading stopped early: the caller can say "more than 10,000". */
const capped = (list: CollectedFolder[]) => { for (const f of list) (f as CollectedFolder & { capped?: boolean }).capped = true; return list; };

// ── Drag and drop ────────────────────────────────────────────────────────────────────────────

/** Minimal FileSystemEntry shapes (the DOM lib types vary between TS versions). */
interface FsEntry { isFile: boolean; isDirectory: boolean; name: string }
interface FsFileEntry extends FsEntry { file(ok: (f: File) => void, err?: (e: unknown) => void): void }
interface FsDirEntry extends FsEntry { createReader(): { readEntries(ok: (e: FsEntry[]) => void, err?: (e: unknown) => void): void } }

/**
 * Read the dropped items synchronously (the DataTransfer is emptied once the event returns).
 * Returns null when nothing dropped is a directory, so the caller keeps its plain-file path.
 */
export function grabDroppedEntries(dt: DataTransfer | null): { dirs: FsEntry[]; files: File[] } | null {
  if (!dt?.items) return null;
  const dirs: FsEntry[] = [];
  const files: File[] = [];
  for (const item of Array.from(dt.items)) {
    if (item.kind !== 'file') continue;
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry?.();
    if (entry?.isDirectory) dirs.push(entry);
    else { const f = item.getAsFile(); if (f) files.push(f); }
  }
  return dirs.length ? { dirs, files } : null;
}

const readBatch = (dir: FsDirEntry) => {
  const reader = dir.createReader();
  return async () => new Promise<FsEntry[]>((ok, err) => reader.readEntries(ok, err));
};
const entryFile = (e: FsFileEntry) => new Promise<File>((ok, err) => e.file(ok, err));

/** Walk dropped directories. Stops reading once the cap is passed (the count still shows it). */
export async function collectFromEntries(dirs: FsEntry[], cap = MAX_FOLDER_ITEMS): Promise<CollectedFolder[]> {
  const b = new Builder();
  let seen = 0;
  const walk = async (entry: FsEntry, parts: string[]): Promise<void> => {
    if (seen > cap) return;
    if (entry.isFile) {
      seen++;
      try { b.addFile(parts, await entryFile(entry as FsFileEntry)); } catch { /* unreadable: left out */ }
      return;
    }
    b.addDir(parts);
    if (parts.length > 1 && skipReason(entry.name, true)) return; // don't descend into node_modules etc.
    seen++;
    const next = readBatch(entry as FsDirEntry);
    // readEntries returns at most ~100 entries per call: keep asking until it answers empty.
    for (;;) {
      let batch: FsEntry[];
      try { batch = await next(); } catch { break; }
      if (!batch.length) break;
      for (const child of batch) await walk(child, [...parts, child.name]);
      if (seen > cap) break;
    }
  };
  for (const d of dirs) await walk(d, [d.name]);
  return seen > cap ? capped(b.list()) : b.list();
}

/** "a.jpg" → "a (2).jpg", first name not in `taken` (lower-cased set; the new name is added). */
export function numberedName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) { taken.add(name.toLowerCase()); return name; }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i++) {
    const n = `${base} (${i})${ext}`;
    if (!taken.has(n.toLowerCase())) { taken.add(n.toLowerCase()); return n; }
  }
}

/** Item count the cap applies to: files plus folders. */
export const folderItemCount = (f: CollectedFolder) => f.files.length + f.dirs.length + 1;
