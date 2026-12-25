// What My Drops and Media do with one file or with several picked ones.
import type { useToast } from '../components/Toast';
import { formatSize } from '../components/DropsList';
import { openSetShare, openShareDialog } from '../components/ShareDialog';
import type { FileItem } from '../types';
import { shareOrCopy } from './api';
import { shownName } from './fileName';
import { startDownload, startZip } from './transfers';
import { isEncrypted } from './vault';

type Toast = ReturnType<typeof useToast>;
export const slugOf = (f: FileItem) => f.slug || f.id;

/** Opens the Share dialog: for one file, or one link to several. Encrypted files and other people's are left out of such a
 *  link. Undefined when there is nothing to share. */
export function shareFiles(files: FileItem[]): (() => void) | undefined {
  const own = files.filter((f) => !f.shared_with_me);
  if (files.length === 1) return own.length ? () => openShareDialog({ slug: slugOf(files[0]), name: shownName(files[0]), storage_mode: files[0].storage_mode }) : undefined;
  const open = own.filter((f) => !isEncrypted(f));
  return open.length ? () => openSetShare({ files: open.map((f) => ({ slug: slugOf(f), name: shownName(f), size: f.size, mimetype: f.mimetype })), leftOut: files.length - open.length }) : undefined;
}

/** Whether the file's own address opens for whoever gets it. Copying one that doesn't would send people to a closed door: Share… is offered instead. */
export const linkOpens = (f: FileItem) => !!f.shared_with_me || !f.access || (f.access === 'link' && !isEncrypted(f));

export async function copyFileLink(f: FileItem, toast: Toast) {
  const r = await shareOrCopy({ title: shownName(f) || 'VoidBox file', text: 'Shared via VoidBox', url: `${window.location.origin}/file/${slugOf(f)}` });
  if (r === 'copied') toast.success('Link copied'); else if (r === 'failed') toast.error('Could not copy the link');
}

export const downloadFile = (f: FileItem) => startDownload({ name: f.name || 'File', size: f.size, slug: slugOf(f) });
/** One file as it is; several, or folders, as one ZIP, because browsers block a page that starts several downloads. */
export function downloadFiles(files: FileItem[], folders: string[], toast: Toast) {
  if (files.length === 1 && !folders.length) return void downloadFile(files[0]);
  void startZip({ slugs: files.map(slugOf), folders }).then((zip) => {
    toast.info(`Downloading ${zip.files} ${zip.files === 1 ? 'file' : 'files'} as ${zip.name} · ${formatSize(zip.bytes)}`, 5000);
    if (zip.locked) toast.error(`${zip.locked} encrypted ${zip.locked === 1 ? 'file isn’t' : 'files aren’t'} in the ZIP. Download ${zip.locked === 1 ? 'it' : 'them'} one by one.`);
  }, (e) => toast.error(e instanceof Error ? e.message : 'Could not start the download.'));
}
