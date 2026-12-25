import type { FileItem } from '../types';
import { isLive } from './folderCopy';
import { isEncrypted } from './vault';

export type MediaKind = 'all' | 'photos' | 'videos';
export const isVideo = (f: Pick<FileItem, 'mimetype'>) => !!f.mimetype?.startsWith('video/');
export const isPhoto = (f: Pick<FileItem, 'mimetype'>) => !!f.mimetype?.startsWith('image/');
const added = (f: FileItem) => new Date(f.created_at || f.uploadedAt || 0).getTime();

/** What the Media page shows, newest first: photos and videos that haven't expired. Encrypted ones stay in their
 *  folders, also while those are unlocked. */
export function mediaFiles(files: FileItem[], kind: MediaKind): FileItem[] {
  const wanted = kind === 'photos' ? isPhoto : kind === 'videos' ? isVideo : (f: FileItem) => isPhoto(f) || isVideo(f);
  return files.filter((f) => wanted(f) && !isEncrypted(f) && !f.shared_with_me && isLive(f)).sort((a, b) => added(b) - added(a));
}

export const monthKey = (f: FileItem) => { const x = new Date(added(f)); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; };
/** Newest month first, for a list that is newest first. `at` is where the month starts in that list. */
export function byMonth(list: FileItem[]): { key: string; at: number; files: FileItem[] }[] {
  const out: { key: string; at: number; files: FileItem[] }[] = [];
  list.forEach((f, at) => {
    const key = monthKey(f);
    if (out[out.length - 1]?.key !== key) out.push({ key, at, files: [] });
    out[out.length - 1].files.push(f);
  });
  return out;
}
