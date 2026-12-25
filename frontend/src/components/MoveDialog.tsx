import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Glass from './Glass';
import { Check, ChevronDown, ChevronRight, FolderPlus, Home, X } from './icons';
import { createFolder, useFolders } from '../lib/folders';
import { existsMessage, folderErrorMessage } from '../lib/folderCopy';

/** Small filled folder glyph used in tree rows (matches the mockup's `fsvg`). */
export function FolderGlyph({ size = 18, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path d="M3 7a2 2 0 012-2h4.2l2 2.2H19a2 2 0 012 2V18a2 2 0 01-2 2H5a2 2 0 01-2-2z" fill="#aaa1bc" />
      <path d="M3 10a1.5 1.5 0 011.5-1.5h15A1.5 1.5 0 0121 10v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" fill="#c3bad6" />
    </svg>
  );
}

/**
 * Folder tree picker (Move dialog, Extract dialog).
 *
 * - `value`: picked folder id; `null` = My Drops (top level); `undefined` = nothing picked yet.
 * - `onChange(id)`: called when a row is picked (and with the new id after "New folder here").
 * - `currentId`: where the items are now. Marked "Current" and not pickable. The path to it starts open.
 * - `disabledIds`: rows that can't be picked (e.g. a moving folder and everything under it).
 * - `disabledHint`: shown on hover/focus of a disabled row (default "Can’t move into itself").
 * - `creating` / `onCreateDone`: show an inline name field inside the picked folder; Enter creates
 *   it (then picks it via onChange), Esc cancels. `onCreateDone` fires either way.
 */
export interface FolderTreePickerProps {
  value: string | null | undefined;
  onChange: (id: string | null) => void;
  currentId?: string | null;
  disabledIds?: Iterable<string>;
  disabledHint?: string;
  creating?: boolean;
  onCreateDone?: () => void;
  className?: string;
}

export function FolderTreePicker({ value, onChange, currentId, disabledIds, disabledHint = 'Can’t move into itself', creating, onCreateDone, className = '' }: FolderTreePickerProps) {
  const tree = useFolders();
  const disabled = useMemo(() => new Set(disabledIds ?? []), [disabledIds]);
  // Open by default: the path to the current folder and to the picked one.
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !tree.loaded) return;
    seeded.current = true;
    const ids = new Set<string>();
    for (const f of tree.pathTo(currentId ?? null)) ids.add(f.id);
    for (const f of tree.pathTo(value ?? null)) ids.add(f.id);
    setOpen(ids);
  }, [tree.loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // Creating inside a folder opens it.
  useEffect(() => { if (creating && value) setOpen((s) => new Set(s).add(value)); }, [creating, value]);

  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const rowBase = 'group flex min-h-10 w-full items-center gap-2 rounded-[11px] pr-2.5 text-left text-[14px]';
  const indent = (depth: number) => ({ paddingLeft: 10 + depth * 24 });

  const renderRow = (id: string | null, name: string, depth: number, hasKids: boolean) => {
    const key = id ?? '__root__';
    const isCurrent = (currentId ?? null) === id && currentId !== undefined;
    const isDisabled = id !== null && disabled.has(id);
    const isOn = value !== undefined && (value ?? null) === id && !isDisabled && !isCurrent;
    const expanded = id === null || open.has(id);
    return (
      <div key={key} role="treeitem" aria-level={depth + 1} aria-expanded={hasKids ? expanded : undefined} aria-selected={isOn}
        aria-disabled={isDisabled || isCurrent || undefined}
        title={isDisabled ? disabledHint : undefined}
        className={`${rowBase} ${isOn ? 'bg-[#cfc9ff]/[0.14] shadow-[inset_0_0_0_1px_rgba(207,201,255,0.45)] text-black dark:text-white' : ''} ${isDisabled ? 'opacity-40' : isCurrent ? '' : 'hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'}`}
        style={indent(depth)}>
        <button type="button" tabIndex={-1} aria-label={hasKids ? (expanded ? `Collapse ${name}` : `Expand ${name}`) : undefined}
          disabled={!hasKids || id === null} onClick={() => id && toggle(id)}
          className="grid size-[18px] shrink-0 place-items-center text-black/40 dark:text-white/40">
          {hasKids ? (expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
        </button>
        <button type="button" disabled={isDisabled || isCurrent} onClick={() => onChange(id)}
          onDoubleClick={() => id && hasKids && toggle(id)}
          className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default">
          {id === null ? <Home size={18} className="shrink-0 opacity-70" /> : <FolderGlyph />}
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {isCurrent && <span className="rounded-full border border-black/[0.08] px-2 text-[11.5px] text-black/55 dark:border-white/[0.08] dark:text-white/55">Current</span>}
          {isDisabled && <span className="hidden text-[12px] text-black/55 group-hover:inline group-focus-within:inline dark:text-white/55">{disabledHint}</span>}
          {isOn && <Check size={16} className="shrink-0 text-[#5d52c4] dark:text-[#cfc9ff]" />}
        </button>
      </div>
    );
  };

  const renderLevel = (parentId: string | null, depth: number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    if (creating && (value ?? null) === parentId) {
      out.push(<NewFolderRow key="__new__" parentId={parentId} depth={depth} siblings={tree.children(parentId).map((c) => c.name)}
        onDone={(id) => { if (id) onChange(id); onCreateDone?.(); }} />);
    }
    for (const f of tree.children(parentId)) {
      const kids = tree.children(f.id).length > 0;
      out.push(renderRow(f.id, f.name, depth, kids));
      if (kids && open.has(f.id)) out.push(...renderLevel(f.id, depth + 1));
    }
    return out;
  };

  return (
    <div role="tree" aria-label="Folders" className={`rounded-2xl border border-black/[0.08] p-1.5 dark:border-white/[0.08] ${className}`}>
      {renderRow(null, 'My Drops', 0, tree.children(null).length > 0)}
      {renderLevel(null, 1)}
      {!tree.loaded && <p className="px-3 py-2 text-[13px] text-black/50 dark:text-white/50">Loading folders…</p>}
    </div>
  );
}

function NewFolderRow({ parentId, depth, siblings, onDone }: { parentId: string | null; depth: number; siblings: string[]; onDone: (id: string | null) => void }) {
  const [name, setName] = useState('New folder');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = async () => {
    const v = name.trim();
    if (!v) { onDone(null); return; }
    if (siblings.some((s) => s.toLowerCase() === v.toLowerCase())) { setError(existsMessage(v)); return; }
    setBusy(true);
    try { const f = await createFolder(v, parentId); onDone(f.id); }
    catch (e) { setError(folderErrorMessage(e, v)); setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-1 rounded-[11px] bg-[#cfc9ff]/[0.14] py-1.5 pr-2.5 shadow-[inset_0_0_0_1px_rgba(207,201,255,0.45)]" style={{ paddingLeft: 10 + depth * 24 }}>
      <div className="flex items-center gap-2">
        <span className="size-[18px] shrink-0" /><FolderGlyph />
        <input ref={ref} value={name} disabled={busy} maxLength={120} aria-label="New folder name" aria-invalid={!!error}
          onChange={(e) => { setName(e.target.value); setError(''); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); void commit(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onDone(null); }
          }}
          className="h-[30px] min-w-0 flex-1 rounded-[10px] border border-[#a89de9] bg-white px-2 text-[13.5px] text-black shadow-[0_0_0_3px_rgba(168,157,233,0.28)] dark:bg-[#0a0a0a] dark:text-white" />
      </div>
      {error && <span role="alert" className="pl-[52px] text-[12px] text-danger">{error}</span>}
    </div>
  );
}

interface Props {
  open: boolean;
  /** Dialog title, e.g. “Move “dsaass2.pdf”” or “Move 2 items”. */
  title: string;
  /** Second line, e.g. “Currently in Labs”. */
  subtitle?: string;
  /** Folder the items are in now (null = My Drops); undefined when they come from different folders. */
  currentId?: string | null;
  /** Folders that can't be the destination (moving folders and their subfolders). */
  disabledIds?: Iterable<string>;
  onClose: () => void;
  /** Resolve to close, throw to show the error. null = My Drops. */
  onMove: (folderId: string | null) => Promise<void>;
}

/** "Move to…" as a folder tree (Phase 3 mockup, section 6). Bottom sheet on phones. */
const MoveDialog: React.FC<Props> = ({ open, title, subtitle, currentId, disabledIds, onClose, onMove }) => {
  const tree = useFolders();
  const [target, setTarget] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const disabled = useMemo(() => new Set(disabledIds ?? []), [disabledIds]);

  useEffect(() => {
    if (!open) return;
    setError(''); setBusy(false); setCreating(false);
    // Nothing picked at first: "Move here" stays off until the user chooses somewhere else.
    setTarget(undefined);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !creating) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, creating]);

  const where = target === undefined ? '' : ['My Drops', ...tree.pathTo(target).map((f) => f.name)].join(' / ');
  const isHere = target !== undefined && currentId !== undefined && (target ?? null) === (currentId ?? null);
  const canMove = target !== undefined && !busy && !creating && !isHere && !(target && disabled.has(target));
  // "New folder here" with nothing picked creates at the top level; if it's cancelled, unpick again.
  const forcedRoot = useRef(false);
  const go = async () => {
    if (!canMove) return;
    setBusy(true); setError('');
    try { await onMove(target ?? null); onClose(); }
    catch (e) { setError(folderErrorMessage(e)); }
    finally { setBusy(false); }
  };
  const ghost = 'inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-black/15 px-3.5 text-[13.5px] font-medium hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:hover:bg-white/[0.06]';

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[9000] flex items-end sm:items-center justify-center sm:p-6 vb-scrim"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={onClose}>
          <motion.div role="dialog" aria-modal="true" aria-labelledby="vb-move-title"
            initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()} className="w-full sm:max-w-[460px]">
            <Glass radius={24} className="text-black dark:text-white max-sm:!rounded-b-none">
              <div className="relative p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] flex flex-col">
                <span aria-hidden="true" className="mx-auto -mt-2 mb-3.5 h-1 w-10 rounded-full bg-black/15 dark:bg-white/15 sm:hidden" />
                <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 hidden size-10 place-items-center rounded-[10px] bg-black/[0.05] text-black/60 dark:bg-white/[0.06] dark:text-white/60 sm:grid"><X size={16} /></button>
                <h2 id="vb-move-title" className="pr-10 font-serif text-[24px] font-normal leading-[1.15] tracking-[-0.015em]">
                  <span className="block truncate">{title}</span>
                  {subtitle && <small className="mt-1 block font-sans text-[13px] tracking-normal text-black/58 dark:text-white/58">{subtitle}</small>}
                </h2>
                <FolderTreePicker className="mt-3.5 max-h-[46dvh] overflow-y-auto" value={target} onChange={setTarget}
                  currentId={currentId} disabledIds={disabled} creating={creating}
                  onCreateDone={() => { setCreating(false); if (forcedRoot.current) setTarget((t) => (t === null ? undefined : t)); forcedRoot.current = false; }} />
                <p className="mt-3 min-h-[19px] text-[12.5px] text-black/58 dark:text-white/58">
                  {target !== undefined && !isHere && <>Moving to <b className="font-medium text-black dark:text-white">{where}</b></>}
                </p>
                {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
                <div className="mt-4 flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center">
                  <button type="button" className={ghost} disabled={creating || busy} onClick={() => { if (target === undefined) { forcedRoot.current = true; setTarget(null); } setCreating(true); }}>
                    <FolderPlus size={16} />New folder here
                  </button>
                  <span className="hidden flex-1 sm:block" />
                  <button type="button" className={`${ghost} max-sm:hidden`} onClick={onClose}>Cancel</button>
                  <button type="button" disabled={!canMove} onClick={() => void go()}
                    className="vb-primary h-11 justify-center rounded-full px-5 text-[14px] font-semibold disabled:opacity-50 max-sm:w-full">
                    {busy ? 'Moving…' : 'Move here'}
                  </button>
                </div>
              </div>
            </Glass>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default MoveDialog;
