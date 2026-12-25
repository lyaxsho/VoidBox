import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileItem } from '../types';
import { useFolders, type FolderNode } from '../lib/folders';
import { folderCount } from '../lib/folderCopy';
import { Search, FolderOpen, X, Lock } from './icons';
import { requireVault, useVault, withoutLocked } from '../lib/vault';
import { shownName } from '../lib/fileName';
import { dropSize, fileKind } from './DropsList';

interface Props {
  files: FileItem[];
  /** @deprecated unused: folders come from lib/folders.ts. */
  folders?: string[];
  onOpenFile: (f: FileItem) => void;
  /** Folder id. */
  onOpenFolder: (id: string) => void;
  onSeeAll: () => void;
}

type Hit = { kind: 'folder'; folder: FolderNode } | { kind: 'file'; file: FileItem };

/** Dashboard search: results appear in place, nothing navigates until you pick one. */
export default function DashboardSearch({ files, onOpenFile, onOpenFolder, onSeeAll }: Props) {
  const tree = useFolders();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !t.closest('input, textarea, [contenteditable]')) { e.preventDefault(); input.current?.focus(); }
    };
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, []);

  const { status } = useVault();
  const open_ = useMemo(() => withoutLocked(files, tree.byId, status), [files, tree.byId, status]);
  const leftOut = open_.length < files.length;
  const hits = useMemo<Hit[]>(() => {
    const term = q.trim().toLowerCase();
    if (!term) return [];
    const fh: Hit[] = tree.folders.filter((f) => f.name.toLowerCase().includes(term)).slice(0, 3).map((folder) => ({ kind: 'folder', folder }));
    const files_: Hit[] = open_
      .filter((f) => [f.name, shownName(f), f.folder_id ? tree.byId.get(f.folder_id)?.name : '', ...(f.tags ?? [])].some((v) => v?.toLowerCase().includes(term)))
      .slice(0, 8 - fh.length).map((file) => ({ kind: 'file', file }));
    return [...fh, ...files_];
  }, [q, open_, tree]);

  const pick = (h: Hit) => { setOpen(false); if (h.kind === 'folder') onOpenFolder(h.folder.id); else onOpenFile(h.file); };
  const showList = open && q.trim().length > 0;

  return (
    <div ref={box} className="relative w-[300px] max-w-full">
      <label className="vb-glass h-12 w-full rounded-full flex items-center gap-2.5 pl-[18px] pr-2 text-[14px] text-black/45 dark:text-white/45">
        <Search size={17} />
        <input ref={input} type="search" value={q} placeholder="Search files, notes, folders" aria-label="Search drops"
          role="combobox" aria-expanded={showList} aria-controls="vb-dash-search" aria-autocomplete="list"
          onChange={(e) => { setQ(e.target.value); setActive(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter' && hits[active]) { e.preventDefault(); pick(hits[active]); }
            else if (e.key === 'Escape') { setQ(''); setOpen(false); }
          }}
          className="flex-1 min-w-0 bg-transparent border-0 text-black dark:text-white placeholder-black/45 dark:placeholder-white/45 [&::-webkit-search-cancel-button]:hidden" />
        {q ? (
          <button type="button" aria-label="Clear search" onClick={() => { setQ(''); input.current?.focus(); }} className="vb-hit grid size-8 place-items-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"><X size={14} /></button>
        ) : <kbd className="mr-1 text-[11px] font-sans border border-black/10 dark:border-white/15 rounded-md px-1.5">/</kbd>}
      </label>
      {showList && (
        <div id="vb-dash-search" role="listbox" className="absolute left-0 right-0 sm:left-auto top-[54px] z-30 sm:w-[360px] sm:max-w-[90vw] rounded-2xl vb-drop-surface border border-black/10 dark:border-white/12 p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,.8)]">
          {hits.length === 0 ? (
            <p className="px-3 py-3 text-[13.5px] text-black/55 dark:text-white/55">No drops match “{q.trim()}”.</p>
          ) : hits.map((h, i) => {
            const label = h.kind === 'folder' ? h.folder.name : shownName(h.file);
            const inFolder = h.kind === 'file' && h.file.folder_id ? tree.byId.get(h.file.folder_id)?.name : undefined;
            const meta = h.kind === 'folder'
              ? [tree.pathTo(h.folder.parent_id).map((f) => f.name).join(' / '), folderCount(tree.folders, h.folder)].filter(Boolean).join(' · ')
              : `${dropSize(h.file)}${inFolder ? ` · ${inFolder}` : ''}`;
            const Icon = h.kind === 'folder' ? (h.folder.encrypted ? Lock : FolderOpen) : fileKind(h.file).Icon;
            return (
              <button key={h.kind + label + i} type="button" role="option" aria-selected={i === active}
                onMouseEnter={() => setActive(i)} onClick={() => pick(h)}
                className={`w-full flex items-center gap-3 rounded-xl px-3 py-2 text-left ${i === active ? 'bg-black/[0.06] dark:bg-white/[0.08]' : ''}`}>
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-black/[0.05] dark:bg-white/[0.06]"><Icon size={15} /></span>
                <span className="min-w-0 flex flex-col"><span className="truncate text-[13.5px]">{label}</span><span className="truncate text-[12px] text-black/50 dark:text-white/50">{meta}</span></span>
              </button>
            );
          })}
          {leftOut && <button type="button" onClick={() => void requireVault().catch(() => {})} className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[13px] text-black/60 hover:bg-black/[0.05] dark:text-white/60 dark:hover:bg-white/[0.06]"><Lock size={14} />Unlock to search encrypted folders too</button>}
          <button type="button" onClick={onSeeAll} className="w-full mt-1 rounded-xl px-3 py-2 text-left text-[13px] text-black/60 dark:text-white/60 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]">Open My Drops</button>
        </div>
      )}
    </div>
  );
}
