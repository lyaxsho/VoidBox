import DropActionsPopup, { dropActionClass } from './DropActionsPopup';
import { linkOpens } from '../lib/fileActions';
import { WatchMeter } from './MediaBits';
import { VaultRows } from './VaultSurfaces';
import { IconAction } from './approved/controls';
import SpringCheck from './approved/SpringCheck/SpringCheck';
import { AccessBadge, openShareDialog } from './ShareDialog';
import React, { memo, useState } from 'react';
import { useStableActions } from '../lib/useStableActions';
import { Marked } from './NoteSnippet';
import { shownName } from '../lib/fileName';
import type { FileItem } from '../types';
import { useFolders } from '../lib/folders';
import { File as FileIcon, FileText, Film, Music, Archive, Code, Lock, Globe, Star, MoreHorizontal, Link as LinkIcon, Download, Trash2, FolderOpen, Image, Eye, ArrowRight, UserPlus, Pencil, AlertTriangle } from './icons';
import { shortDate } from '../lib/dates';

interface Props {
  files: FileItem[];
  /** @deprecated unused: folders come from lib/folders.ts. */
  folders?: string[];
  selectMode: boolean;
  selected: Set<string>;
  onToggleSelect: (slug: string) => void;
  onOpen: (f: FileItem) => void;
  onPreview: (f: FileItem) => void;
  onStar: (f: FileItem) => void;
  /** Opens the Move dialog (folder tree) for this drop. */
  onMove: (f: FileItem) => void;
  onCopyLink: (f: FileItem) => void;
  onDownload: (f: FileItem) => void;
  onDelete: (f: FileItem) => void;
  onRename?: (f: FileItem) => void;
  /** What is searched for, and the words around it in the notes that hold it (by slug). */
  find?: string;
  matches?: Map<string, string>;
}


export function fileKind(f: FileItem): { label: string; Icon: React.ComponentType<any> } {
  if (f.type === 'note') return { label: 'Note', Icon: FileText };
  const ext = (f.name || '').split('.').pop()?.toLowerCase() || '';
  const mime = f.mimetype || '';
  const label = ext && ext.length <= 5 && ext !== (f.name || '').toLowerCase() ? ext.toUpperCase() : 'File';
  if (mime.startsWith('video/')) return { label, Icon: Film };
  if (mime.startsWith('audio/')) return { label, Icon: Music };
  if (mime.startsWith('image/')) return { label, Icon: Image };
  if (['zip', 'rar', 'tar', 'gz', '7z', 'bz2'].includes(ext)) return { label, Icon: Archive };
  if (['js', 'ts', 'tsx', 'jsx', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'cs', 'rb', 'php', 'swift', 'json', 'html', 'css'].includes(ext)) return { label, Icon: Code };
  return { label, Icon: FileIcon };
}

/** Size for a drop; notes saved without a byte count read "Note" instead of "0 B". */
export function dropSize(f: { type?: string; size?: number }): string {
  return f.type === 'note' && !f.size ? 'Note' : formatSize(f.size);
}

export function formatSize(bytes = 0): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function relativeTime(iso?: string | Date): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'Just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  return shortDate(t);
}

/** "in 20 h" / "in 6 days" / "Never", plus whether it is urgent (under 12 h). */
export function expiryLabel(iso?: string | null): { text: string; urgent: boolean } {
  if (!iso) return { text: 'Never', urgent: false };
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return { text: 'Expired', urgent: true };
  const h = ms / 3_600_000;
  if (h < 1) return { text: `in ${Math.max(1, Math.round(ms / 60_000))} min`, urgent: true };
  if (h < 48) return { text: `in ${Math.round(h)} h`, urgent: h < 12 };
  return { text: `in ${Math.round(h / 24)} days`, urgent: false };
}

const RowMenu: React.FC<{ file: FileItem; onClose: () => void; anchor: HTMLButtonElement } & Pick<Props, 'onOpen' | 'onPreview' | 'onStar' | 'onMove' | 'onCopyLink' | 'onDownload' | 'onDelete' | 'onRename'>> = ({ file, onClose, anchor, onOpen, onPreview, onStar, onMove, onCopyLink, onDownload, onDelete, onRename }) => {
  const item = dropActionClass;
  const run = (fn: () => void) => () => { fn(); onClose(); };
  return (
    <DropActionsPopup anchor={anchor} close={onClose}>
        <>
          <button role="menuitem" className={item} onClick={run(() => onPreview(file))}><Eye size={15} />Quick preview <kbd aria-hidden="true" className="ml-auto text-xs opacity-60">Space</kbd></button>
          <button role="menuitem" className={item} onClick={run(() => onOpen(file))}><ArrowRight size={15} />Open</button>
          {!file.shared_with_me && <button role="menuitem" className={item} onClick={run(() => onStar(file))}><Star size={16} />{file.starred ? 'Remove star' : 'Star'}</button>}
          {!file.shared_with_me && onRename && <button role="menuitem" className={item} onClick={run(() => onRename(file))}><Pencil size={16} />Rename</button>}
          {!file.shared_with_me && <button role="menuitem" className={item} onClick={run(() => onMove(file))}><FolderOpen size={16} />Move to…</button>}
          {!file.shared_with_me && <button role="menuitem" className={item} onClick={run(() => openShareDialog({ slug: file.slug || file.id, name: shownName(file), storage_mode: file.storage_mode }))}><UserPlus size={16} />Share…</button>}
          {linkOpens(file) && <button role="menuitem" className={item} onClick={run(() => onCopyLink(file))}><LinkIcon size={16} />Copy link</button>}
          <button role="menuitem" className={item} onClick={run(() => onDownload(file))}><Download size={16} />Download</button>
          {!file.shared_with_me && <div className="h-px my-1 bg-black/[0.07] dark:bg-white/[0.08]" />}
          {!file.shared_with_me && <button role="menuitem" className={`${item} !text-danger`} onClick={run(() => onDelete(file))}><Trash2 size={16} />Move to Trash</button>}
        </>
    </DropActionsPopup>
  );
};

type RowActions = {
  toggleSelect: (slug: string) => void;
  open: (f: FileItem) => void;
  preview: (f: FileItem) => void;
  star: (f: FileItem) => void;
  move: (f: FileItem) => void;
  copyLink: (f: FileItem) => void;
  download: (f: FileItem) => void;
  remove: (f: FileItem) => void;
  rename: (f: FileItem) => void;
  toggleMenu: (slug: string, anchor: HTMLButtonElement) => void;
  closeMenu: () => void;
};

/** One row. Memoized: selecting or starring a file re-renders only that row, not the whole list. */
const DropRow = memo(function DropRow({ find, match, f, isSel, selectMode, menuAnchor, folderName, folderPath, canRename, actions }: {
  find?: string; match?: string; f: FileItem; isSel: boolean; selectMode: boolean; menuAnchor: HTMLButtonElement | null; folderName?: string; folderPath?: string; canRename: boolean; actions: RowActions;
}) {
  const slug = f.slug || f.id;
  const { label, Icon } = fileKind(f);
  const exp = expiryLabel(f.expiry_at);
  const openOrSelect = (event: React.MouseEvent) => {
    if (selectMode || event.ctrlKey || event.metaKey || event.shiftKey) actions.toggleSelect(slug);
    else actions.open(f);
  };
  return (
    <div
      data-drop-slug={slug} data-drop-name={shownName(f)}
      onClick={openOrSelect}
      className={`group relative flex md:grid md:grid-cols-[28px_minmax(0,2.6fr)_80px_110px_110px_110px_90px_110px_36px] items-center gap-4 px-4 py-3 rounded-2xl cursor-pointer text-[14px] border ${
        isSel ? 'bg-black/[0.05] dark:bg-white/[0.07] border-black/10 dark:border-white/15' : 'border-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.045] hover:border-black/[0.06] dark:hover:border-white/[0.08]'
      }`}
    >
      <span onClick={(event) => event.stopPropagation()}>
        <SpringCheck label="" checked={isSel} ariaLabel={isSel ? 'Deselect file' : 'Select file'} strike="none"
          boxSize={19} color="#9d91c0" onChange={() => actions.toggleSelect(slug)} />
      </span>
      <span className="flex items-center gap-3.5 min-w-0 flex-1 md:flex-none">
        <span className="w-10 h-10 flex-none rounded-xl flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08] text-black dark:text-white">
          <Icon size={18} />
        </span>
        <span className="flex flex-col min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <button type="button" data-drop-handle="" aria-keyshortcuts="Space" className="min-w-0 truncate text-left font-medium text-black dark:text-white hover:underline underline-offset-4"
              onClick={(e) => { e.stopPropagation(); openOrSelect(e); }}>{shownName(f)}</button>
            {f.starred && <Star size={13} className="flex-none fill-current text-black dark:text-white" aria-label="Starred" />}
          </span>
          <span className="text-xs text-neutral-600 dark:text-neutral-400 truncate" title={folderPath}>
            {f.shared_with_me ? `Shared by ${f.owner_name || 'someone'}` : folderName || (f.type === 'note' ? 'Note' : 'My Drops')}
            {f.tg_missing && <span className="text-black dark:text-white" title="Its message was deleted in Telegram, so the file can't be opened"> · <AlertTriangle size={11} className="inline -mt-0.5" /> Deleted in Telegram</span>}
            <span className="md:hidden"> · {dropSize(f)} · {relativeTime(f.created_at || f.uploadedAt)}</span>
          </span>
          {match && <span className="vv-sub"><Marked text={match} find={find} /></span>}
          <WatchMeter file={f} />
        </span>
      </span>
      <span className="hidden md:block"><span className="text-xs px-2.5 py-1 rounded-full border border-black/10 dark:border-white/12 text-black/70 dark:text-white/75">{label}</span></span>
      <span className="hidden md:block"><AccessBadge file={f} /></span>
      <span className="hidden md:flex items-center gap-2 text-black/75 dark:text-white/80">
        {f.storage_mode === 'secure' ? <Lock size={14} /> : <Globe size={14} />}
        {f.storage_mode === 'secure' ? 'Secure' : 'Standard'}
      </span>
      <span className="hidden md:block">
        {exp.urgent ? (
          <span className="text-xs px-2.5 py-1 rounded-full bg-black text-white dark:bg-white dark:text-black tabular">{exp.text}</span>
        ) : (
          <span className="text-neutral-600 dark:text-neutral-400 tabular">{exp.text}</span>
        )}
      </span>
      <span className="hidden md:block text-black/70 dark:text-white/70 tabular">{dropSize(f)}</span>
      <span className="hidden md:block text-neutral-600 dark:text-neutral-400">{relativeTime(f.created_at || f.uploadedAt)}</span>
      <span className="relative flex justify-end">
        <IconAction
          type="button"
          aria-label="More actions" aria-haspopup="menu" aria-expanded={!!menuAnchor}
          onClick={(e) => { e.stopPropagation(); actions.toggleMenu(slug, e.currentTarget); }}
          className="w-9 h-9 rounded-full flex items-center justify-center text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
        >
          <MoreHorizontal size={18} />
        </IconAction>
        {menuAnchor && (
          <RowMenu file={f} anchor={menuAnchor} onClose={actions.closeMenu} onOpen={actions.open}
            onPreview={actions.preview} onStar={actions.star} onMove={actions.move} onCopyLink={actions.copyLink} onDownload={actions.download} onDelete={actions.remove} onRename={canRename ? actions.rename : undefined} />
        )}
      </span>
    </div>
  );
});

/** Table-like list of drops (desktop); collapses to name + meta on small screens. */
const DropsList: React.FC<Props> = (p) => {
  const [menu, setMenu] = useState<{ slug: string; anchor: HTMLButtonElement } | null>(null);
  const tree = useFolders();
  const actions = useStableActions<RowActions>({
    toggleSelect: p.onToggleSelect, open: p.onOpen, preview: p.onPreview, star: p.onStar, move: p.onMove,
    copyLink: p.onCopyLink, download: p.onDownload, remove: p.onDelete, rename: (f) => p.onRename?.(f),
    toggleMenu: (slug, anchor) => setMenu(current => current?.slug === slug ? null : { slug, anchor }),
    closeMenu: () => setMenu(null),
  });
  return (
    <div className="overflow-x-auto -mx-2 px-2 pb-24">
      <div className="min-w-0 md:min-w-[860px] flex flex-col gap-1">
        <div className="hidden md:grid grid-cols-[28px_minmax(0,2.6fr)_80px_110px_110px_110px_90px_110px_36px] items-center gap-4 px-4 py-2 text-[12.5px] text-neutral-600 dark:text-neutral-400">
          <span /><span>Name</span><span>Type</span><span>Access</span><span>Stored</span><span>Deletes</span><span>Size</span><span>Added</span><span />
        </div>
        <VaultRows items={p.files} rowKey={f => f.slug || f.id} render={f => {
          const slug = f.slug || f.id;
          return <DropRow key={slug} f={f} isSel={p.selected.has(slug)} selectMode={p.selectMode}
            menuAnchor={menu?.slug === slug ? menu.anchor : null} find={p.matches?.has(slug) ? p.find : undefined} match={p.matches?.get(slug)}
            folderName={f.folder_id ? tree.byId.get(f.folder_id)?.name : undefined}
            folderPath={f.folder_id ? ['My Drops', ...tree.pathTo(f.folder_id).map((x) => x.name)].join(' / ') : undefined} canRename={!!p.onRename} actions={actions} />;
        }} />
      </div>
    </div>
  );
};

export default DropsList;
