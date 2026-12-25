import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import PulseHeart from './approved/PulseHeart/PulseHeart';
import { IconAction } from './approved/controls';
import { LiquidGlass } from './VaultSurfaces';
import { ArrowLeft, Link as LinkIcon, QrCode, Copy, Pencil, Trash2 as Trash, Plus, X, Check } from './icons';
import { ExtractIcon } from './ExtractDialog';
import RenameNotes from './RenameNotes';
import { nameProblem, tidyName, typeChange } from '../lib/fileName';

/** Shared header, action row and tabs for every preview page (video and all other types). */

export const ib = 'w-11 h-11 rounded-[14px] border border-black/12 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.04] flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.08]';
export const panel = 'rounded-[18px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012]';
/** Big black/white button of the action row. */
export const primaryBtn = 'h-[50px] min-w-0 px-5 max-[359px]:px-3 max-[359px]:gap-1.5 sm:px-[26px] rounded-2xl flex items-center justify-center gap-2.5 bg-black text-white dark:bg-white dark:text-black font-semibold text-[15px] disabled:opacity-60';
export const secondaryBtn = `${ib} !w-auto !h-[50px] min-w-0 px-4 sm:px-5 gap-2.5 max-[359px]:px-3 max-[359px]:gap-1.5 text-[15px] disabled:opacity-60`;

/**
 * Closes a popover on Escape and on a press outside anything matching `inside`.
 * Uses pointerdown + composedPath(): a click handler inside the popover may re-render the clicked
 * button away, and closest() on a detached node finds nothing (that closed the player menu on "Speed").
 */
export function useDismiss(open: boolean, onClose: (reason: 'escape' | 'outside') => void, inside: string) {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const hit = e.composedPath().some((n) => n instanceof Element && n.matches(inside));
      if (!hit) cb.current('outside');
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); cb.current('escape'); } };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, inside]);
}

export function PreviewHeader(p: {
  backLabel: string;
  onBack: () => void;
  /** Folder path of the file ("muj/Sem 5", no leading slash); '' / undefined = top level. */
  folder?: string;
  /** Called with a path prefix ("muj" or "muj/Sem 5"). */
  onOpenFolder?: (folder: string) => void;
  fileName: string;
  canStar: boolean;
  starred: boolean;
  saving: boolean;
  onStar: () => void;
  /** Owner: opens the Share dialog. Others: copies the link. */
  onShare: () => void;
  shareLabel: string;
}) {
  const muted = 'text-black/52 dark:text-white/52';
  return (
    <header className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
      <IconAction type="button" onClick={p.onBack} aria-label={`Back to ${p.backLabel}`} className={`${ib} !rounded-full flex-none`}><ArrowLeft size={17} /></IconAction>
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1 flex items-center gap-2 sm:gap-3.5 text-[15px]">
        <button type="button" onClick={p.onBack} className={`${muted} hover:text-black dark:hover:text-white whitespace-nowrap`}>{p.backLabel}</button>
        {/* `folder` is the folder's path ("muj/Sem 5"): one crumb per level, each opens that level. */}
        {p.folder && p.onOpenFolder && p.folder.split('/').filter(Boolean).map((name, i, parts) => (
          <React.Fragment key={i}>
            <span className={`${muted} ${i < parts.length - 1 ? 'max-sm:hidden' : ''}`} aria-hidden="true">/</span>
            <button type="button" onClick={() => p.onOpenFolder!(parts.slice(0, i + 1).join('/'))}
              className={`${muted} hover:text-black dark:hover:text-white truncate min-w-0 ${i < parts.length - 1 ? 'max-sm:hidden' : ''}`}>{name}</button>
          </React.Fragment>
        ))}
        {/* Phones show the name as the page title below; the crumb only crowds the bar. */}
        <span className={`${muted} max-sm:hidden`} aria-hidden="true">/</span>
        <strong className="font-medium truncate min-w-0 max-sm:hidden" aria-current="page">{p.fileName}</strong>
      </nav>
      {p.canStar && (
        <span className="flex-none vb-header-star">
          <PulseHeart icon="star" liked={p.starred} showCount={false} size={18}
            likedColor="#bba9e5" disabled={p.saving} onChange={p.onStar} label={p.starred ? 'Remove star' : 'Star file'} />
        </span>
      )}
      <button type="button" onClick={p.onShare} className={`${ib} !w-auto flex-none px-3.5 sm:px-[18px] gap-2 sm:gap-2.5 text-[14px] whitespace-nowrap`}><LinkIcon size={16} /> {p.shareLabel}</button>
    </header>
  );
}

const item = 'w-full flex items-center gap-2 px-3 h-9 rounded-xl text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus-visible:bg-black/[0.05] dark:focus-visible:bg-white/[0.08] disabled:opacity-50';

/** The ⋯ menu of the action row. Owner-only rows appear when their handler is given. */
export function MoreMenu(p: {
  onCopyLink: () => void;
  onShowQR: () => void;
  onRename?: () => void;
  /** Owner, .zip / .tar / .tar.gz / .tgz: opens the Extract dialog. */
  onExtract?: () => void;
  folders?: string[];
  folder?: string;
  onMove?: (folder: string) => void;
  onTrash?: () => void;
  saving?: boolean;
  trashing?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  useDismiss(open, (reason) => { setOpen(false); if (reason === 'escape') btn.current?.focus(); }, '[data-preview-more]');
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <div className="relative flex-none" data-preview-more>
      <button ref={btn} type="button" onClick={() => setOpen((v) => !v)} aria-label="More actions" aria-haspopup="menu" aria-expanded={open}
        className={`${ib} !w-[50px] !h-[50px] tracking-[1px]`}>•••</button>
      <AnimatePresence>
        {open && (
          <motion.div role="menu" aria-label="More actions" initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}
            className="absolute right-0 top-[58px] z-30 w-60 max-w-[calc(100vw-40px)] rounded-2xl vb-liquid-host p-1.5 text-[13.5px]">
            <LiquidGlass radius={16} strong />
            <button role="menuitem" type="button" onClick={pick(p.onCopyLink)} className={item}><Copy size={15} /> Copy link</button>
            <button role="menuitem" type="button" onClick={pick(p.onShowQR)} className={item}><QrCode size={15} /> QR code</button>
            {p.onRename && <button role="menuitem" type="button" onClick={pick(p.onRename)} className={item}><Pencil size={15} /> Rename</button>}
            {p.onExtract && <button role="menuitem" type="button" onClick={pick(p.onExtract)} className={item}><ExtractIcon size={15} /> Extract…</button>}
            {p.onMove && (
              <label className="block px-3 pt-2 pb-1.5 text-[12px] text-black/55 dark:text-white/55">Move to folder
                <select aria-label="Move to folder" className="vb-field mt-1 !h-9 !text-[13px]" disabled={p.saving} value={p.folder ?? ''}
                  onChange={(e) => { const folder = e.target.value; setOpen(false); p.onMove!(folder); }}>
                  <option value="">No folder</option>
                  {(p.folders ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </label>
            )}
            {p.onTrash && <>
              <div className="mx-2 my-1 h-px bg-black/[0.08] dark:bg-white/[0.1]" />
              <button role="menuitem" type="button" disabled={p.trashing} onClick={pick(p.onTrash)} className={`${item} text-[#c2413a] dark:text-[#ff8a80]`}><Trash size={15} /> {p.trashing ? 'Moving…' : 'Move to Trash'}</button>
            </>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Inline rename: Enter saves, Esc cancels. The name before the extension starts selected. */
export function RenameField({ name, onSave, onCancel }: { name: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(name);
  const problem = nameProblem(value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current; if (!el) return;
    el.focus();
    const dot = name.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : name.length);
  }, [name]);
  const submit = () => {
    if (nameProblem(value)) return;
    const next = tidyName(value);
    if (!next || next === name) onCancel(); else onSave(next);
  };
  return (
    <form className="flex flex-wrap items-center gap-2 min-w-0" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input ref={input} value={value} aria-label="New file name" aria-describedby="vb-rename-notes" aria-invalid={!!problem} onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}
        className="vb-field flex-1 min-w-0 !h-12 !text-[17px]" />
      <button type="submit" disabled={!!problem} aria-label={typeChange(name, value) ? 'Rename anyway' : 'Save name'} className={`${ib} flex-none disabled:opacity-40`}><Check size={17} /></button>
      <button type="button" aria-label="Cancel rename" onClick={onCancel} className={`${ib} flex-none`}><X size={16} /></button>
      <div className="w-full empty:hidden"><RenameNotes from={name} to={value} id="vb-rename-notes" /></div>
    </form>
  );
}

/** Long names (over 60 characters) are set smaller and cut at three lines, with the rest one click away. */
export function PreviewTitle({ name }: { name: string }) {
  const long = name.length > 60;
  const [full, setFull] = useState(false);
  const [cut, setCut] = useState(false);
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => setFull(false), [name]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !long || full) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 2);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [name, long, full]);
  return (
    <div className="min-w-0">
      <h1 ref={ref} title={long ? name : undefined} className={`font-serif font-normal tracking-[-0.02em] [overflow-wrap:anywhere] ${long ? `text-[24px] sm:text-[26px] leading-[1.18] ${full ? '' : 'line-clamp-3'}` : 'text-[30px] sm:text-[34px] xl:text-[40px] leading-[1.08]'}`}>{name}</h1>
      {long && (cut || full) && (
        <button type="button" aria-expanded={full} onClick={() => setFull((f) => !f)} className="mt-1.5 text-[13px] font-medium text-[#5d52c4] dark:text-[#cfc9ff] hover:underline">{full ? 'Show less' : 'Show full name'}</button>
      )}
    </div>
  );
}

export function TagsEditor({ tags, saving, onTags }: { tags: string[]; saving: boolean; onTags: (tags: string[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (v && !tags.includes(v)) onTags([...tags, v].slice(0, 12));
    setDraft(''); setAdding(false);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {tags.map((t) => (
        <IconAction key={t} type="button" disabled={saving} onClick={() => onTags(tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`}
          className="h-8 px-3.5 rounded-full border border-black/14 dark:border-white/14 text-[13.5px] inline-flex items-center gap-1.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">{t}<X size={11} className="opacity-50" /></IconAction>
      ))}
      {adding ? (
        <input autoFocus value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} onBlur={add}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { e.stopPropagation(); setDraft(''); setAdding(false); } }}
          aria-label="New tag" className="h-8 w-28 px-3 rounded-full border border-dashed border-black/25 dark:border-white/25 bg-transparent text-[13.5px]" />
      ) : tags.length < 12 && (
        <IconAction type="button" onClick={() => setAdding(true)} aria-label="Add tag" className="vb-hit w-8 h-8 rounded-full border border-dashed border-black/25 dark:border-white/25 flex items-center justify-center"><Plus size={14} /></IconAction>
      )}
    </div>
  );
}

export type PreviewTab = 'details' | 'notes' | 'sharing';

export function SectionTabs({ tab, onTab, notes }: { tab: PreviewTab; onTab: (t: PreviewTab) => void; notes: number }) {
  return (
    <nav aria-label="Sections" role="tablist" className="flex gap-[26px] sm:gap-[30px] border-b border-black/[0.08] dark:border-white/[0.08] text-[15px]">
      {/* No note on this drop: no Notes tab (it only said "No note"). */}
      {([['details', 'Details'], ...(notes > 0 ? [['notes', 'Note']] as const : []), ['sharing', 'Sharing']] as const).map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}
          className={`relative py-3 px-0.5 whitespace-nowrap ${tab === id ? 'text-black dark:text-white' : 'text-black/52 dark:text-white/52 hover:text-black dark:hover:text-white'}`}>
          {label}
          {tab === id && <motion.span layoutId="vb-preview-tab" className="absolute inset-x-0 -bottom-px h-0.5 bg-black dark:bg-white" transition={{ type: 'spring', stiffness: 170, damping: 20 }} />}
        </button>
      ))}
    </nav>
  );
}

/** Label/value rows of the Details tab. `action` renders after the value (e.g. "Change" for Deletes). */
export function InfoList({ rows }: { rows: { label: string; value: React.ReactNode; action?: React.ReactNode }[] }) {
  return (
    <dl className="mt-2.5">
      {rows.map(({ label, value, action }) => (
        <div key={label} className="grid grid-cols-[100px_minmax(0,1fr)] sm:grid-cols-[110px_minmax(0,1fr)] py-2 text-[14.5px]">
          <dt className="text-black/52 dark:text-white/52">{label}</dt>
          <dd className="flex flex-wrap items-center gap-x-2.5 min-w-0 [overflow-wrap:anywhere]">{value}{action}</dd>
        </div>
      ))}
    </dl>
  );
}

export function NotesPanel({ notes }: { notes?: string }) {
  return (
    <section className="max-w-[640px]">
      {notes
        ? <p className="text-[15px] leading-[1.6] text-black/80 dark:text-white/80 whitespace-pre-wrap break-words">{notes}</p>
        : <p className="text-[15px] text-black/52 dark:text-white/52">No note on this drop. Notes are added when you upload.</p>}
    </section>
  );
}

export function SharingPanel(p: { shareUrl: string; onCopyLink: () => void; accessLine: React.ReactNode; onShare?: () => void; onShowQR: () => void }) {
  return (
    <section className="max-w-[560px] flex flex-col gap-3">
      <div className="h-12 rounded-[15px] border border-black/[0.09] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.04] flex items-center gap-2.5 pl-3.5 pr-1.5 text-[14px] min-w-0">
        <LinkIcon size={16} className="flex-none text-black/55 dark:text-white/55" />
        <span className="flex-1 min-w-0 truncate" title={p.shareUrl}>{p.shareUrl.replace(/^https?:\/\//, '')}</span>
        <button type="button" onClick={p.onCopyLink} className="h-9 px-3.5 rounded-[11px] bg-black text-white dark:bg-white dark:text-black text-[13px] font-semibold flex-none">Copy</button>
      </div>
      {p.accessLine}
      <span className="flex flex-wrap gap-2">
        {p.onShare && <button type="button" onClick={p.onShare} className={`${ib} !w-auto px-4 gap-2 text-[14px]`}><LinkIcon size={16} /> Manage access</button>}
        <button type="button" onClick={p.onShowQR} className={`${ib} !w-auto px-4 gap-2 text-[14px]`}><QrCode size={16} /> Show QR code</button>
      </span>
    </section>
  );
}
