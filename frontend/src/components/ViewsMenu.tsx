// My Drops "Views" menu (docs/organization-mockups §2): smart views, saved searches, top tags,
// and "Save this search…". Glass menu like the View menu; arrow keys move between items.
// The chip row scrolls sideways below `lg` and would clip the menu, so there it is a portal:
// a bottom sheet on phones, a popup under the button on tablets.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import './modals.css';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel, focusSoon } from './ModalKit';
import { Bookmark, ChevronDown, Clock, Duplicate, Plus, Tag, Trash2, Views, Weight, X } from './icons';
import { SMART_VIEWS, deleteSavedSearch, saveSearch, type SavedQuery, type SavedSearch, type SmartView } from '../lib/organize';

export type ViewsPick = { smart: SmartView } | { saved: SavedSearch } | { tag: string };

const SMART_ICON: Record<SmartView, React.ComponentType<{ size?: number }>> = {
  recent: Clock, large: Weight, old: Clock, duplicates: Duplicate, untagged: Tag,
};

type Place = 'sheet' | 'popup' | 'inline';
const PHONE = '(max-width: 639.98px)', DESKTOP = '(min-width: 1024px)';
const placeNow = (): Place => window.matchMedia(PHONE).matches ? 'sheet' : window.matchMedia(DESKTOP).matches ? 'inline' : 'popup';
function usePlace(): Place {
  const [place, setPlace] = useState(placeNow);
  useEffect(() => {
    const queries = [PHONE, DESKTOP].map((q) => window.matchMedia(q));
    const sync = () => setPlace(placeNow());
    queries.forEach((q) => q.addEventListener('change', sync));
    return () => queries.forEach((q) => q.removeEventListener('change', sync));
  }, []);
  return place;
}

const item = 'flex w-full min-w-0 items-center gap-3 rounded-[10px] px-2.5 py-2 max-sm:min-h-[44px] text-left text-[13.5px] max-sm:text-[14.5px] text-black/80 dark:text-white/85 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus:bg-black/[0.05] dark:focus:bg-white/[0.08] focus:outline-none';
const head = 'px-2.5 pb-1 pt-2 text-[11px] uppercase tracking-[0.12em] text-black/45 dark:text-white/45';

export default function ViewsMenu({ counts, saved, tags, activeLabel, onPick, onClear, currentQuery, describe }: {
  counts: Record<SmartView, number>;
  saved: SavedSearch[];
  /** Most used tags, most first (8 at most). */
  tags: string[];
  /** Set when a smart view / saved search / tag is on: shown as its own chip with × to clear. */
  activeLabel: { label: string; count: number; saved?: boolean } | null;
  onPick: (p: ViewsPick) => void;
  onClear: () => void;
  /** What "Save this search" would keep right now (search text, chip, tags, folder, sort, smart view). */
  currentQuery: SavedQuery;
  /** Short human list of what the current query keeps, for the save dialog. */
  describe: string[];
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  /** The saved search whose bin was pressed: its row asks before deleting. */
  const [asking, setAsking] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const askingRef = useRef<string | null>(null);
  askingRef.current = asking;
  const focusItem = (id: string) => requestAnimationFrame(() => (menu.current?.querySelector<HTMLElement>(`[data-saved="${id}"]`) ?? menu.current?.querySelector<HTMLElement>('[role="menuitem"]'))?.focus());
  const ask = (id: string) => { setFailed(false); setAsking(id); };
  const keep = () => { const id = askingRef.current; setAsking(null); if (id) focusItem(id); };
  const remove = async (id: string) => {
    try { await deleteSavedSearch(id); setAsking(null); focusItem(id); }
    catch { setFailed(true); }
  };
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  /** The menu's own box: outside `root` when it is a portal. */
  const menu = useRef<HTMLDivElement>(null);
  const place = usePlace();
  const reduce = useReducedMotion();
  useEffect(() => { if (!open) setAsking(null); }, [open]);
  useEffect(() => {
    if (!open) return;
    // The sheet closes from its backdrop's click instead, so the tap can't land on a file underneath.
    const down = (e: PointerEvent) => { if (place !== 'sheet' && !root.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (askingRef.current) { keep(); return; } setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    const frame = requestAnimationFrame(() => { if (!askingRef.current) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); });
    return () => { cancelAnimationFrame(frame); document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open, place]);
  // Bottom sheet: hide the floating tab bar, like the player's sheet.
  useEffect(() => {
    if (!open || place !== 'sheet') return;
    document.documentElement.classList.add('vb-sheet-open');
    return () => document.documentElement.classList.remove('vb-sheet-open');
  }, [open, place]);
  // Tablet popup: stays under the button while the page or the chip row scrolls.
  useLayoutEffect(() => {
    if (!open || place !== 'popup') return;
    const put = () => {
      const el = menu.current, at = btn.current?.getBoundingClientRect();
      if (!el || !at) return;
      const { clientWidth, clientHeight } = document.documentElement;
      if (at.bottom < 0 || at.top > clientHeight || at.right < 0 || at.left > clientWidth) { setOpen(false); return; }
      const below = clientHeight - at.bottom - 16, above = at.top - 16;
      const under = below >= Math.min(el.scrollHeight, 560) || below >= above;
      el.style.maxHeight = `${Math.max(120, Math.min(560, under ? below : above))}px`;
      el.style.left = `${Math.max(8, Math.min(at.left, clientWidth - el.offsetWidth - 8))}px`;
      el.style.top = `${under ? at.bottom + 8 : Math.max(8, at.top - el.offsetHeight - 8)}px`;
    };
    put();
    window.addEventListener('scroll', put, true);
    window.addEventListener('resize', put);
    return () => { window.removeEventListener('scroll', put, true); window.removeEventListener('resize', put); };
  }, [open, place]);
  /** Portals sit at the end of <body>, so Tab goes round inside the menu instead of leaving the page. */
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !menu.current) return;
    e.preventDefault();
    const all = Array.from(menu.current.querySelectorAll<HTMLElement>('button'));
    const step = e.shiftKey ? all.length - 1 : 1;
    let i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) i = e.shiftKey ? 0 : all.length - 1;
    for (let n = 0; n < all.length; n++) { i = (i + step) % all.length; if (all[i].tabIndex >= 0) { all[i].focus(); return; } }
  };
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const els = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    els[(i + (e.key === 'ArrowDown' ? 1 : els.length - 1)) % els.length]?.focus();
  };
  const pick = (p: ViewsPick) => { onPick(p); setOpen(false); btn.current?.focus(); };
  const chip = 'h-10 lg:h-[38px] shrink-0 px-[15px] rounded-full border text-[13.5px] whitespace-nowrap inline-flex items-center gap-2 transition-colors';
  const on = 'border-[#cfc9ff]/50 bg-gradient-to-b from-[#cfc9ff]/[0.22] to-[#cfc9ff]/[0.06] text-black dark:text-white';
  const off = 'border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] text-black/75 dark:text-white/75 hover:text-black dark:hover:text-white';
  const items = (
    <>
      <div className={head}>Smart views</div>
      {SMART_VIEWS.map((v) => {
        const I = SMART_ICON[v.id];
        return (
          <button key={v.id} type="button" role="menuitem" tabIndex={-1} className={item} onClick={() => pick({ smart: v.id })} title={v.sub} aria-label={`${v.label}, ${v.sub}, ${counts[v.id]}`}>
            <I size={16} /><span className="min-w-0 flex-1 truncate">{v.label}<span className="text-black/45 dark:text-white/45"> · {v.sub}</span></span>
            <span className="text-[11.5px] tabular-nums text-black/45 dark:text-white/45">{counts[v.id]}</span>
          </button>
        );
      })}
      {saved.length > 0 && <>
        <div role="separator" className="my-1 h-px bg-black/[0.08] dark:bg-white/[0.1]" />
        <div className={head}>Saved searches</div>
        {saved.map((s) => asking === s.id ? (
          <div key={`ask-${s.id}`} role="group" aria-label={`Delete saved search ${s.name}?`} className="flex items-center gap-2 rounded-[10px] bg-black/[0.05] px-2.5 py-2 text-[13.5px] text-black/80 dark:bg-white/[0.08] dark:text-white/85">
            <span className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]"><span className="line-clamp-2">Delete “{s.name}”?</span>
              <span className="block text-[12px] text-black/50 dark:text-white/50" role={failed ? 'alert' : undefined}>{failed ? 'Couldn’t delete it. Try again.' : 'Your files stay.'}</span></span>
            <button type="button" autoFocus onClick={keep} className="h-8 max-sm:h-11 flex-none rounded-[10px] border border-black/15 px-3 text-[12.5px] font-medium hover:bg-black/[0.04] dark:border-white/[0.14] dark:hover:bg-white/[0.06]">Keep</button>
            <button type="button" onClick={() => void remove(s.id)} className="h-8 max-sm:h-11 flex-none rounded-[10px] bg-[#d92d20] px-3 text-[12.5px] font-medium text-white hover:bg-[#c0271b]">Delete</button>
          </div>
        ) : (
          <div key={s.id} className="group flex items-center">
            <button type="button" role="menuitem" data-saved={s.id} tabIndex={-1} className={item} onClick={() => pick({ saved: s })} title={s.name}>
              <Bookmark size={16} /><span className="min-w-0 flex-1 truncate">{s.name}</span>
            </button>
            <button type="button" aria-label={`Delete saved search ${s.name}`} title="Delete"
              onClick={() => ask(s.id)}
              className="ml-0.5 grid size-8 max-sm:size-11 flex-none place-items-center rounded-lg text-black/45 opacity-60 hover:bg-black/5 hover:text-[var(--vb-danger,#d92d20)] group-hover:opacity-100 dark:text-white/45 dark:hover:bg-white/10"><Trash2 size={14} /></button>
          </div>
        ))}
      </>}
      {tags.length > 0 && <>
        <div role="separator" className="my-1 h-px bg-black/[0.08] dark:bg-white/[0.1]" />
        <div className={head}>Tags</div>
        <div className="flex flex-wrap gap-1.5 px-2.5 pb-2 pt-1">
          {tags.map((t) => (
            <button key={t} type="button" role="menuitem" tabIndex={-1} onClick={() => pick({ tag: t })}
              className="inline-flex h-7 max-sm:h-9 max-w-full items-center rounded-full border border-black/10 px-2.5 max-sm:px-3 text-[12px] max-sm:text-[13px] text-black/70 hover:text-black focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a89de9] dark:border-white/10 dark:text-white/70 dark:hover:text-white">
              <span className="truncate">#{t}</span>
            </button>
          ))}
        </div>
      </>}
      <div role="separator" className="my-1 h-px bg-black/[0.08] dark:bg-white/[0.1]" />
      <button type="button" role="menuitem" tabIndex={-1} className={item} onClick={() => { setOpen(false); setSaving(true); }}>
        <Plus size={16} /><span className="flex-1">Save this search…</span>
      </button>
    </>
  );
  return (
    <>
      {activeLabel && (
        <span className={`${chip} ${on} max-w-[260px] pr-1.5 ${activeLabel.saved ? 'border-dashed' : ''}`}>
          {activeLabel.saved ? <Bookmark size={14} /> : <Views size={14} />}
          <span className="min-w-0 truncate" title={activeLabel.label}>{activeLabel.label}</span>
          <span className="text-[12px] text-black/45 dark:text-white/45 tabular-nums">{activeLabel.count}</span>
          <button type="button" onClick={onClear} aria-label={`Clear ${activeLabel.label}`} className="grid size-7 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"><X size={13} /></button>
        </span>
      )}
      <div ref={root} className="relative shrink-0">
        <button ref={btn} type="button" aria-haspopup={place === 'sheet' ? 'dialog' : 'menu'} aria-expanded={open} onClick={() => setOpen((o) => !o)}
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}
          className={`${chip} ${open ? on : off}`}>
          <Views size={14} />Views<ChevronDown size={13} />
        </button>
        {open && place === 'inline' && (
          <div ref={menu} role="menu" aria-label="Views" onKeyDown={move}
            className="vb-glass-strong absolute left-0 top-[calc(100%+8px)] z-50 w-[330px] max-w-[calc(100vw-2.5rem)] max-h-[min(70vh,560px)] overflow-y-auto rounded-[16px] p-1.5 shadow-[0_24px_60px_rgba(0,0,0,.45)]">
            {items}
          </div>
        )}
      </div>
      {open && place === 'popup' && createPortal(
        <div ref={menu} role="menu" aria-label="Views" onKeyDown={(e) => { trap(e); move(e); }} style={{ position: 'fixed' }}
          className="vb-glass-strong z-[1000] w-[330px] overflow-y-auto rounded-[16px] p-1.5 shadow-[0_24px_60px_rgba(0,0,0,.45)]">
          {items}
        </div>, document.body)}
      {createPortal(<AnimatePresence>{open && place === 'sheet' && (
        // Touches stay in here: My Drops listens on window for pull-to-refresh.
        <div key="views-sheet" className="fixed inset-0 z-[8000] flex items-end" onTouchStart={(e) => e.stopPropagation()}>
          <motion.div aria-hidden="true" className="absolute inset-0 touch-none bg-black/25 dark:bg-black/50" onClick={() => { setOpen(false); btn.current?.focus({ preventScroll: true }); }}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />
          <motion.div ref={menu} role="dialog" aria-modal="true" aria-labelledby="vb-views-title" onKeyDown={trap}
            initial={reduce ? { opacity: 0 } : { y: '100%' }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { y: '100%' }}
            transition={{ duration: reduce ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="vb-glass-strong flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-[24px] text-black dark:text-white">
            <header className="flex flex-none items-center justify-between pb-1 pl-5 pr-4 pt-4">
              <h2 id="vb-views-title" className="font-serif text-[26px] font-normal leading-tight tracking-[-0.015em]">Views</h2>
              <button type="button" onClick={() => { setOpen(false); btn.current?.focus({ preventScroll: true }); }} aria-label="Close" className="grid size-11 flex-none place-items-center rounded-[12px] bg-black/[0.05] hover:bg-black/[0.1] dark:bg-white/[0.06] dark:hover:bg-white/[0.12]"><X size={16} /></button>
            </header>
            <div role="menu" aria-label="Views" onKeyDown={move}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-[calc(14px+env(safe-area-inset-bottom))] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {items}
            </div>
          </motion.div>
        </div>
      )}</AnimatePresence>, document.body)}
      {saving && <SaveSearchDialog query={currentQuery} describe={describe} onClose={() => setSaving(false)} onSaved={(s) => { setSaving(false); onPick({ saved: s }); }} />}
    </>
  );
}

function SaveSearchDialog({ query, describe, onClose, onSaved }: { query: SavedQuery; describe: string[]; onClose: () => void; onSaved: (s: SavedSearch) => void }) {
  const [name, setName] = useState(query.q?.trim() ? query.q.trim().slice(0, 80) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);
  // <dialog> focuses its first button (Close); the name is what you type first.
  useEffect(() => { focusSoon(() => field.current); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError('Give it a name.'); return; }
    setBusy(true); setError('');
    try { onSaved(await saveSearch(name.trim(), query)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save'); }
    finally { setBusy(false); }
  };
  return (
    <Modal label="Save this search" onClose={onClose} className="vbm-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <form className="vbm-stack" onSubmit={(e) => void submit(e)}>
          <div className="pr-10">
            <h2 className="vbm-h">Save this search</h2>
            <p className="vbm-sub mt-1">You’ll find it under Views in My Drops.</p>
          </div>
          <div>
            <label className="vbm-label" htmlFor="vb-save-search">Name</label>
            <div className="vbm-field" data-invalid={!!error}>
              <input ref={field} id="vb-save-search" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Lab PDFs this semester" />
            </div>
            {error && <FieldError>{error}</FieldError>}
          </div>
          <div>
            <span className="vbm-label">What it keeps</span>
            <div className="flex flex-wrap gap-1.5">
              {describe.length ? describe.map((d) => (
                <span key={d} className="inline-flex h-[22px] max-w-full items-center rounded-full border px-2 text-[11.5px] font-medium" style={{ borderColor: 'var(--vbm-line)', color: 'var(--vbm-muted)' }}>
                  <span className="truncate">{d}</span>
                </span>
              )) : <span className="vbm-row-t2">Everything in My Drops (no filters yet)</span>}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="vbm-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="vbm-btn vbl-go" disabled={busy}>{busy ? 'Saving…' : 'Save search'}</button>
          </div>
        </form>
      </ModalPanel>
    </Modal>
  );
}
