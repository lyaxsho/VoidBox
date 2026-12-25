/**
 * My Drops folder navigation (Phase 3 mockup sections 1, 7, 8):
 * - FolderBreadcrumb: Home / My Drops / … / current; every crumb is a link and a drop target
 *   (data-drop-folder for hooks/useLibraryDrag). Deep paths fold the middle into "…".
 * - FolderPathBar: Ctrl+L editable path with autocomplete.
 * - MobileFolderHeader + PathSheet: back chevron + folder name; tap the name for the path sheet.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { createPortal } from 'react-dom';
import Glass from './Glass';
import { AlertTriangle, Check, ChevronDown, ChevronLeft, Copy, FolderOpen, Home, MoreHorizontal, Pencil } from './icons';
import { FolderGlyph } from './MoveDialog';
import { useFolders, type FolderNode } from '../lib/folders';
import { folderCount } from '../lib/folderCopy';

/** Deeper than this many folders, the middle crumbs fold into "…". */
const MAX_LEVELS = 4;

export function FolderBreadcrumb({ currentId, onOpen, onHome, onEditPath, dragOver, dragging }: {
  currentId: string | null;
  onOpen: (id: string | null) => void;
  onHome: () => void;
  /** Double-click opens the editable path (same as Ctrl+L). */
  onEditPath?: () => void;
  /** Folder id under a drag (from useLibraryDrag): hovering "…" while dragging opens it. */
  dragOver?: string | null;
  dragging?: boolean;
}) {
  const tree = useFolders();
  const path = tree.pathTo(currentId);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const collapse = path.length > MAX_LEVELS;
  const hidden = collapse ? path.slice(0, -2) : [];
  const shown = collapse ? path.slice(-2) : path;
  // Dragging over "…" opens it and keeps it open for the rest of that drag.
  const [dragReveal, setDragReveal] = useState(false);
  useEffect(() => { if (dragOver === '__more__') setDragReveal(true); }, [dragOver]);
  useEffect(() => { if (!dragging) setDragReveal(false); }, [dragging]);
  const menuOpen = collapse && (moreOpen || dragReveal);
  useEffect(() => {
    if (!moreOpen) return;
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('[data-crumb-more]')) setMoreOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMoreOpen(false); moreRef.current?.focus(); } };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [moreOpen]);
  const link = 'vb-crumb py-0.5 hover:text-black dark:hover:text-white';
  const sep = <span aria-hidden="true" className="opacity-70"> / </span>;
  const crumb = (f: FolderNode) => (
    <button key={f.id} type="button" onClick={() => onOpen(f.id)} data-drop-folder={f.id} data-drop-label={f.name}
      className={`${link} min-w-0 max-w-[14rem] truncate`} title={f.name}>{f.name}</button>
  );
  const current = path[path.length - 1];
  return (
    <nav aria-label="Breadcrumb" onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button')) onEditPath?.(); }}
      className="relative flex min-w-0 items-center whitespace-pre text-[14px] text-black/50 dark:text-white/52">
      {!collapse && <><button type="button" onClick={onHome} className={link}>Home</button>{sep}</>}
      {currentId ? <button type="button" onClick={() => onOpen(null)} data-drop-folder="" data-drop-label="My Drops" className={link}>My Drops</button>
        : <span aria-current="page">My Drops</span>}
      {collapse && <>{sep}
        <span className="relative" data-crumb-more>
          <button ref={moreRef} type="button" aria-label="Show hidden folders" aria-haspopup="menu" aria-expanded={menuOpen}
            data-drop-folder="__more__" onClick={() => setMoreOpen((v) => !v)}
            className={`vb-crumb inline-grid h-6 w-7 place-items-center align-middle ${menuOpen ? 'bg-[#cfc9ff]/[0.14] text-black dark:text-white' : 'bg-black/[0.05] dark:bg-white/[0.06]'}`}>
            <MoreHorizontal size={16} />
          </button>
          {menuOpen && (
            <div role="menu" className="vb-drop-surface absolute left-0 top-8 z-40 w-[230px] rounded-[14px] p-1.5 text-black dark:text-white">
              {hidden.map((f) => (
                <button key={f.id} role="menuitem" type="button" data-drop-folder={f.id} data-drop-label={f.name}
                  onClick={() => { setMoreOpen(false); onOpen(f.id); }}
                  className="vb-crumb flex h-9 w-full items-center gap-2.5 px-2.5 text-left text-[13.5px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]">
                  <FolderGlyph size={16} /><span className="truncate">{f.name}</span>
                </button>
              ))}
            </div>
          )}
        </span></>}
      {shown.slice(0, -1).map((f) => <React.Fragment key={f.id}>{sep}{crumb(f)}</React.Fragment>)}
      {current && <>{sep}<span aria-current="page" className="min-w-0 truncate" title={current.name}>{current.name}</span></>}
    </nav>
  );
}

/** Small edit distance, for "Did you mean …?" */
function distance(a: string, b: string) {
  a = a.toLowerCase(); b = b.toLowerCase();
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/** Ctrl+L: the crumbs become an editable path. Tab completes, Enter goes, Esc cancels. */
export function FolderPathBar({ currentId, onGo, onCancel }: { currentId: string | null; onGo: (id: string | null) => void; onCancel: () => void }) {
  const tree = useFolders();
  const [value, setValue] = useState(() => tree.pathString(currentId) + (currentId ? '' : ''));
  const [active, setActive] = useState(0);
  const [error, setError] = useState<{ missing: string; parent: string; suggest?: string; suggestPath?: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  const suggestions = useMemo(() => {
    const cut = value.lastIndexOf('/');
    const parentPath = cut >= 0 ? value.slice(0, cut) : '';
    const prefix = (cut >= 0 ? value.slice(cut + 1) : value).trim().toLowerCase();
    const parent = tree.resolvePath(parentPath);
    if (parent === undefined) return [];
    const base = parentPath.replace(/\/+$/, '');
    return tree.children(parent?.id ?? null)
      .filter((f) => f.name.toLowerCase().startsWith(prefix))
      .slice(0, 6)
      .map((f) => ({ f, path: `${base.startsWith('/') ? base : '/' + base}/${f.name}`.replace(/^\/\//, '/') }));
  }, [value, tree]);
  useEffect(() => { setActive(0); }, [suggestions.length, value]);

  // Ghost completion: the rest of the first suggestion's name after what was typed.
  const first = suggestions[active];
  const ghost = first && first.path.toLowerCase().startsWith(value.toLowerCase()) ? first.path.slice(value.length) : '';

  const go = (raw: string) => {
    const hit = tree.resolvePath(raw);
    if (hit !== undefined) { onGo(hit?.id ?? null); return; }
    // Find the first missing level for the message.
    const parts = raw.split('/').map((s) => s.trim()).filter(Boolean);
    let parent = null as FolderNode | null;
    for (const part of parts) {
      const next: FolderNode | undefined = tree.children(parent?.id ?? null).find((f) => f.name.toLowerCase() === part.toLowerCase());
      if (!next) {
        const sibs = tree.children(parent?.id ?? null);
        const best = sibs.map((f) => ({ f, d: distance(part, f.name) })).sort((a, b) => a.d - b.d)[0];
        const close = best && best.d <= Math.max(2, Math.ceil(part.length / 2)) ? best.f : undefined;
        setError({ missing: part, parent: parent?.name ?? 'My Drops', suggest: close?.name, suggestPath: close ? tree.pathString(close.id) : undefined });
        return;
      }
      parent = next;
    }
  };

  return (
    <div className="relative w-full max-w-[560px]">
      <label className={`flex h-10 items-center gap-2 rounded-xl border bg-white px-3 font-mono text-[14px] text-black dark:bg-[#0a0a0a] dark:text-white ${error ? 'border-danger shadow-[0_0_0_3px_rgba(240,68,56,0.18)]' : 'border-[#a89de9] shadow-[0_0_0_3px_rgba(168,157,233,0.28)]'}`}>
        <FolderOpen size={16} className="shrink-0 opacity-70" />
        <span className="relative min-w-0 flex-1">
          {ghost && !error && <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre font-mono text-[14px]"><span className="invisible">{value}</span><span className="text-black/40 dark:text-white/40">{ghost}</span></span>}
          <input ref={input} value={value} spellCheck={false} aria-label="Folder path" role="combobox" aria-expanded={suggestions.length > 0} aria-autocomplete="list"
            aria-controls="vb-path-list" aria-invalid={!!error}
            onChange={(e) => { setValue(e.target.value); setError(null); }}
            onBlur={onCancel}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
              else if (e.key === 'Tab' && first) { e.preventDefault(); setValue(first.path); }
              else if (e.key === 'ArrowDown' && suggestions.length) { e.preventDefault(); setActive((a) => (a + 1) % suggestions.length); }
              else if (e.key === 'ArrowUp' && suggestions.length) { e.preventDefault(); setActive((a) => (a - 1 + suggestions.length) % suggestions.length); }
              else if (e.key === 'Enter') {
                e.preventDefault();
                if (tree.resolvePath(value) === undefined && first) go(first.path); else go(value);
              }
            }}
            className="relative w-full border-0 bg-transparent p-0 font-mono text-[14px] outline-none" />
        </span>
      </label>
      {error ? (
        <p role="alert" className="mt-2 flex items-center gap-1.5 text-[12.5px] text-danger">
          <AlertTriangle size={14} />No folder “{error.missing}” in {error.parent}.
          {error.suggest && <> Did you mean <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setValue(error.suggestPath!); setError(null); input.current?.focus(); }} className="underline underline-offset-2">{error.suggest}</button>?</>}
        </p>
      ) : (
        <>
          {suggestions.length > 0 && (
            <div id="vb-path-list" role="listbox" className="vb-drop-surface mt-1.5 rounded-[14px] p-1.5 text-black dark:text-white">
              {suggestions.map((s, i) => (
                <button key={s.f.id} type="button" role="option" aria-selected={i === active} onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)} onClick={() => onGo(s.f.id)}
                  className={`flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left font-mono text-[13.5px] ${i === active ? 'bg-black/[0.05] dark:bg-white/[0.07]' : ''}`}>
                  <FolderGlyph size={16} /><span className="min-w-0 flex-1 truncate">{s.path}</span>
                  <small className="ml-auto shrink-0 font-sans text-[12px] text-black/55 dark:text-white/55">{folderCount(tree.folders, s.f)}</small>
                </button>
              ))}
            </div>
          )}
          <p className="mt-2 flex gap-3.5 text-[12px] text-black/55 dark:text-white/55">
            {[['Tab', 'complete'], ['Enter', 'go'], ['Esc', 'cancel']].map(([k, v]) => (
              <span key={k}><kbd className="mr-1 rounded-[5px] border border-black/15 px-1 font-sans text-[11px] dark:border-white/15">{k}</kbd>{v}</span>
            ))}
          </p>
        </>
      )}
    </div>
  );
}

/** Phones, inside a folder: back to the parent + the folder name; tapping the name opens the path sheet. */
export function MobileFolderHeader({ currentId, onOpen, onEditPath, countText, menu, shared }: {
  currentId: string;
  onOpen: (id: string | null) => void;
  onEditPath: () => void;
  countText: string;
  menu?: React.ReactNode;
  /** After the count, when the folder has a share link. */
  shared?: React.ReactNode;
}) {
  const tree = useFolders();
  const path = tree.pathTo(currentId);
  const node = path[path.length - 1];
  const [sheet, setSheet] = useState(false);
  const parents = path.slice(0, -1).map((f) => f.name);
  return (
    <div className="sm:hidden">
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label={`Back to ${path.length > 1 ? path[path.length - 2].name : 'My Drops'}`}
          onClick={() => onOpen(node?.parent_id ?? null)}
          className="grid size-[38px] shrink-0 place-items-center rounded-full border border-black/10 bg-black/[0.02] dark:border-white/10 dark:bg-white/[0.03]">
          <ChevronLeft size={18} />
        </button>
        <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog" aria-label={`${node?.name ?? 'Folder'}: show path`}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl px-2 py-1 text-left">
          <h1 className="min-w-0 truncate font-serif text-[30px] font-normal leading-[1.1] tracking-[-0.02em] text-black dark:text-white">{node?.name ?? 'Folder'}</h1>
          <ChevronDown size={16} className="shrink-0 text-black/55 dark:text-white/55" />
        </button>
        {menu}
      </div>
      <div className="mb-3 ml-[52px] flex min-w-0 items-center text-[12.5px] text-black/55 dark:text-white/55">
        <p className="min-w-0 truncate">{['My Drops', ...parents].slice(parents.length ? 1 : 0).join(' / ')} · {countText}</p>{shared}
      </div>
      <PathSheet open={sheet} path={path} onClose={() => setSheet(false)} onOpen={(id) => { setSheet(false); onOpen(id); }}
        onCopy={() => { void navigator.clipboard?.writeText(tree.pathString(currentId)).catch(() => {}); setSheet(false); }}
        onType={() => { setSheet(false); onEditPath(); }} />
    </div>
  );
}

function PathSheet({ open, path, onClose, onOpen, onCopy, onType }: {
  open: boolean; path: FolderNode[]; onClose: () => void; onOpen: (id: string | null) => void; onCopy: () => void; onType: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [open, onClose]);
  const row = 'flex min-h-12 w-full items-center gap-3 rounded-xl px-1.5 text-left text-[15px]';
  const btn = 'inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl border border-black/15 text-[13.5px] font-medium dark:border-white/[0.14]';
  // Portaled: the page wrapper is transformed (entrance animation), which would trap a fixed sheet.
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[9000] flex items-end justify-center vb-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div role="dialog" aria-modal="true" aria-labelledby="vb-path-title" className="w-full"
            initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }} onClick={(e) => e.stopPropagation()}>
            <Glass radius={24} className="!rounded-b-none text-black dark:text-white">
              <div className="px-5 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-3.5">
                <span aria-hidden="true" className="mx-auto mb-3.5 block h-1 w-10 rounded-full bg-black/15 dark:bg-white/15" />
                <h2 id="vb-path-title" className="font-serif text-[22px] font-normal">Where you are</h2>
                <div className="mt-3">
                  <button type="button" className={row} onClick={() => onOpen(null)}><Home size={22} className="opacity-70" />My Drops</button>
                  {path.map((f, i) => {
                    const last = i === path.length - 1;
                    return (
                      <button key={f.id} type="button" aria-current={last ? 'page' : undefined} onClick={() => onOpen(f.id)}
                        className={`${row} ${last ? 'bg-[#cfc9ff]/[0.14]' : ''}`} style={{ paddingLeft: 6 + (i + 1) * 14 }}>
                        <FolderGlyph size={22} /><span className="min-w-0 flex-1 truncate">{f.name}</span>
                        {last && <Check size={18} className="text-[#5d52c4] dark:text-[#cfc9ff]" />}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3.5 flex gap-2.5">
                  <button type="button" className={btn} onClick={onCopy}><Copy size={16} />Copy path</button>
                  <button type="button" className={btn} onClick={onType}><Pencil size={16} />Type a path</button>
                </div>
              </div>
            </Glass>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>, document.body,
  );
}
