import type { FileItem } from '../types';
import { isLive } from './folderCopy';
import { isEncrypted } from './vault';

export type MediaKind = 'all' | 'photos' | 'videos';
export const isVideo = (f: Pick<FileItem, 'mimetype'>) => !!f.mimetype?.startsWith('video/');
export const isPhoto = (f: Pick<FileItem, 'mimetype'>) => !!f.mimetype?.startsWith('image/');
const added = (f: FileItem) => new Date(f.created_at || f.uploadedAt || 0).getTime();

export type MediaSort = 'added' | 'name' | 'size' | 'type';
const compare: Record<MediaSort, (a: FileItem, b: FileItem) => number> = {
  added: (a, b) => added(a) - added(b),
  name: (a, b) => (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' }),
  size: (a, b) => (a.size || 0) - (b.size || 0),
  type: (a, b) => (a.mimetype || '').localeCompare(b.mimetype || ''),
};

/** What the Media page shows, newest first unless told otherwise: photos and videos that haven't expired. Encrypted ones stay
 *  in their folders, also while those are unlocked. Files that sort the same stay newest first. */
export function mediaFiles(files: FileItem[], kind: MediaKind, sort: MediaSort = 'added', dir: 'asc' | 'desc' = 'desc'): FileItem[] {
  const wanted = kind === 'photos' ? isPhoto : kind === 'videos' ? isVideo : (f: FileItem) => isPhoto(f) || isVideo(f);
  return files.filter((f) => wanted(f) && !isEncrypted(f) && !f.shared_with_me && isLive(f))
    .sort((a, b) => (dir === 'asc' ? 1 : -1) * compare[sort](a, b) || added(b) - added(a));
}

export const monthKey = (f: FileItem) => { const x = new Date(added(f)); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; };
/** In the order of a list sorted by date. `at` is where the month starts in that list. */
export function byMonth(list: FileItem[]): { key: string; at: number; files: FileItem[] }[] {
  const out: { key: string; at: number; files: FileItem[] }[] = [];
  list.forEach((f, at) => {
    const key = monthKey(f);
    if (out[out.length - 1]?.key !== key) out.push({ key, at, files: [] });
    out[out.length - 1].files.push(f);
  });
  return out;
}
