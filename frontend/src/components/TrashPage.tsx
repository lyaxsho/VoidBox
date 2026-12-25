import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Lock, Search, Trash2, Undo, X } from './icons';
import Folder from './approved/Folder/Folder';
import DropActionsPopup, { dropActionClass } from './DropActionsPopup';
import { FolderBadge } from './FolderLookDialog';
import { TileArt, formatBytes, tileKind } from './LibraryPage';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel, focusSoon } from './ModalKit';
import { DropsSkeleton } from './Skeletons';
import { useToast } from './Toast';
import { VaultRows, useRenderBatches } from './VaultSurfaces';
import { folderHex, refreshFolders } from '../lib/folders';
import { daysLeft, getTrash, purgeTrash, restoreTrash, type TrashList, type TrashPick, type TrashedFile, type TrashedFolder } from '../lib/trash';
import { useMasonry } from '../lib/useMasonry';
import { requireVault, useVault, useVaultRows } from '../lib/vault';

const NONE: TrashedFile[] = [];
const SORTS = { recent: 'Recently deleted', ending: 'Fewest days left', name: 'Name', size: 'Largest' } as const;
type Sort = keyof typeof SORTS;
const many = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : one + 's'}`;
const list = (parts: (string | false)[]) => parts.filter(Boolean).join(', and ');
const slugOf = (f: TrashedFile) => f.slug || f.id;

function compare(sort: Sort) {
  return (a: { name: string; bytes: number; at: string; end: string | null }, b: typeof a) =>
    sort === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true })
      : sort === 'size' ? b.bytes - a.bytes
      : sort === 'ending' ? (a.end ?? '').localeCompare(b.end ?? '')
      : b.at.localeCompare(a.at);
}
const key = (x: TrashedFile | TrashedFolder) => ({ name: x.name, bytes: 'bytes' in x ? x.bytes : x.size ?? 0, at: x.trashed_at, end: x.trash_purge_at });

const Tick = ({ on, className = '' }: { on: boolean; className?: string }) => (
  <span aria-hidden="true" className={`grid h-[22px] w-[22px] flex-none place-items-center rounded-[7px] ${on ? 'bg-[#cfc9ff] text-black dark:bg-[#e2deff]' : 'border border-black/25 bg-white/70 dark:border-white/40 dark:bg-black/40'} ${className}`}>
    {on && <Check size={13} strokeWidth={2.4} />}
  </span>
);
const Left = ({ days, className }: { days: number; className: string }) => (
  <span className={`tabular whitespace-nowrap rounded-full px-[9px] text-[11.5px] font-medium leading-6 ${className} ${days <= 3 ? '!bg-[#d92d20] !text-white' : ''}`}>{many(days, 'day')} left</span>
);

/** Trash (docs/trash-mockups): same layout, tiles and selection bar as My Drops. Click selects; to open something, restore it first. */
export default function TrashPage({ onHome, onLibrary, onOpenFolder, onRestored }: {
  onHome: () => void; onLibrary: () => void; onOpenFolder: (id: string) => void; onRestored: () => void;
}) {
  const toast = useToast();
  const [data, setData] = useState<TrashList | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [sortMenu, setSortMenu] = useState<HTMLButtonElement | null>(null);
  /** Picked items: file slugs and folder operations. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const last = useRef<string | null>(null);
  const [asking, setAsking] = useState<'picked' | 'all' | null>(null);
  const [busy, setBusy] = useState(false);
  const [askError, setAskError] = useState('');
  const [aspects, setAspects] = useState<Record<string, number>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const masonry = useMasonry();
  const cancelRef = useRef<HTMLButtonElement>(null);
  // The safe answer takes focus, not the close button.
  useEffect(() => (asking ? focusSoon(() => cancelRef.current) : undefined), [asking]);

  const load = useCallback(() => getTrash().then(d => { setData(d); setError(''); }, e => setError(e instanceof Error ? e.message : 'Could not load Trash')), []);
  useEffect(() => { void load(); }, [load]);

  const vault = useVault();
  const files = useVaultRows(data?.files ?? NONE) as TrashedFile[];
  const { shownFiles, shownFolders } = useMemo(() => {
    const q = query.trim().toLowerCase(), by = compare(sort);
    const pick = <T extends TrashedFile | TrashedFolder>(rows: T[]) => rows.filter(x => !q || x.name.toLowerCase().includes(q)).sort((a, b) => by(key(a), key(b)));
    return { shownFiles: pick(files), shownFolders: pick(data?.folders ?? []) };
  }, [files, data?.folders, query, sort]);
  const order = useMemo(() => [...shownFolders.map(f => f.operation), ...shownFiles.map(slugOf)], [shownFolders, shownFiles]);
  const batches = useRenderBatches(shownFiles.length, `${query}|${sort}`, 24, 24);
  const visible = useMemo(() => shownFiles.slice(0, batches.count), [shownFiles, batches.count]);

  const toggle = (id: string, range: boolean) => {
    const from = last.current ? order.indexOf(last.current) : -1, to = order.indexOf(id);
    setPicked(old => {
      const next = new Set(old);
      if (range && from >= 0) order.slice(Math.min(from, to), Math.max(from, to) + 1).forEach(x => next.add(x));
      else if (!next.delete(id)) next.add(id);
      return next;
    });
    last.current = id;
  };
  const clear = () => setPicked(new Set());
  const chosenFolders = (data?.folders ?? []).filter(f => picked.has(f.operation));
  const chosenFiles = files.filter(f => picked.has(slugOf(f)));
  const count = chosenFolders.length + chosenFiles.length;
  const pick: TrashPick = { slugs: chosenFiles.map(slugOf), operations: chosenFolders.map(f => f.operation) };

  const drop = (gone: Set<string>) => {
    setData(d => d && { files: d.files.filter(f => !gone.has(slugOf(f))), folders: d.folders.filter(f => !gone.has(f.operation)) });
    clear();
  };
  const restore = async () => {
    if (!count || busy) return;
    setBusy(true);
    try {
      const r = await restoreTrash(pick);
      drop(picked);
      onRestored();
      void refreshFolders().catch(() => {});
      const only = count === 1 ? chosenFolders[0] : undefined;
      const root = r.folders.length === 1 ? r.folders[0] : undefined;
      const name = only ? root?.name ?? only.name : count === 1 ? chosenFiles[0].name : many(count, 'item');
      toast.success(`${name} restored`, 6000, {
        detail: only ? `${many(only.drops, 'drop')} ${only.drops === 1 ? 'is' : 'are'} back in ${only.trash_from}` : count === 1 ? `Back in ${chosenFiles[0].trash_from}` : 'Back where they were',
        action: root ? { label: 'Open folder', run: () => onOpenFolder(root.id) } : { label: 'My Drops', run: onLibrary },
      });
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not restore'); void load(); }
    finally { setBusy(false); }
  };
  const purge = async () => {
    setBusy(true); setAskError('');
    try {
      const all = asking === 'all';
      await purgeTrash(all ? { all: true } : pick);
      drop(all ? new Set([...(data?.folders ?? []).map(f => f.operation), ...files.map(slugOf)]) : picked);
      setAsking(null);
      toast.success(all ? 'Trash is empty' : `${many(count, 'item')} deleted forever`);
    } catch (e) { setAskError(e instanceof Error ? e.message : 'Could not delete these items'); }
    finally { setBusy(false); }
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    const t = e.target as HTMLElement;
    if (document.querySelector('dialog[open], [role="menu"]')) return;
    if (e.key === 'Escape' && count) { e.preventDefault(); clear(); return; }
    if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (e.key === '/' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); searchRef.current?.focus(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && order.length) { e.preventDefault(); setPicked(new Set(order)); }
    else if (e.key === 'Delete' && count) { e.preventDefault(); setAskError(''); setAsking('picked'); }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const totals = data && { folders: data.folders.length, files: files.length, drops: files.length + data.folders.reduce((n, f) => n + f.drops, 0),
    bytes: files.reduce((n, f) => n + (f.size || 0), 0) + data.folders.reduce((n, f) => n + f.bytes, 0) };
  const empty = !!totals && !totals.folders && !totals.files;
  const forever = 'This also removes them from Telegram. Nobody can get them back.';
  const question = asking === 'all' && totals ? {
    title: 'Empty Trash?', button: 'Empty Trash',
    text: `${[totals.folders > 0 && many(totals.folders, 'folder'), many(totals.drops, 'drop')].filter(Boolean).join(' and ')}, ${formatBytes(totals.bytes)}. ${forever}`,
  } : {
    title: `Delete ${many(count, 'item')} forever?`, button: 'Delete forever',
    text: `${list([
      chosenFolders.length === 1 ? `“${chosenFolders[0].name}” and the ${many(chosenFolders[0].drops, 'drop')} in it`
        : chosenFolders.length > 1 && `${many(chosenFolders.length, 'folder')} and the ${many(chosenFolders.reduce((n, f) => n + f.drops, 0), 'drop')} in them`,
      chosenFiles.length === 1 && !chosenFolders.length ? `“${chosenFiles[0].name}”` : chosenFiles.length > 0 && `${chosenFiles.length}${chosenFolders.length ? ' more' : ''} ${chosenFiles.length === 1 ? 'drop' : 'drops'}`,
    ])}. ${count === 1 && !chosenFolders.length ? 'This also removes it from Telegram. Nobody can get it back.' : forever}`,
  };

  const sorter = (
    <button type="button" aria-haspopup="menu" aria-expanded={!!sortMenu} aria-label={`Sort: ${SORTS[sort]}`} onClick={e => setSortMenu(sortMenu ? null : e.currentTarget)}
      className="flex h-10 items-center gap-2 rounded-full border border-black/10 bg-black/[0.02] px-[15px] text-[13.5px] text-black/75 dark:border-white/10 dark:bg-white/[0.02] dark:text-white/75">
      {SORTS[sort]}<ChevronDown size={13} />
    </button>
  );
  const picking = count > 0;
  const barButton = 'flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40';
  const edge = (on: boolean) => on ? 'border-[#a89de9] ring-1 ring-[#a89de9] dark:border-[#cfc9ff]/60 dark:ring-[#cfc9ff]/40'
    : 'border-black/[0.08] hover:border-black/20 dark:border-white/[0.09] dark:hover:border-white/20';

  return (
    <div className="min-h-screen px-5 pt-6 md:px-12 md:pt-9">
      <header className="mb-5 flex flex-col gap-4 sm:mb-6 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <nav aria-label="Breadcrumb" className="hidden whitespace-pre text-[14px] text-black/50 dark:text-white/52 sm:block">
            <button type="button" onClick={onHome} className="vb-crumb py-0.5 hover:text-black dark:hover:text-white">Home</button><span aria-hidden="true" className="opacity-70"> / </span><span aria-current="page">Trash</span>
          </nav>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-2">
            <h1 className="font-serif text-[36px] font-normal leading-none tracking-[-0.025em] text-black dark:text-white sm:text-[44px] md:text-[56px]">Trash</h1>
            {totals && !empty && <span className="tabular shrink-0 whitespace-nowrap rounded-full border border-black/15 px-[11px] py-1 text-[13px] dark:border-white/14">
              {[totals.folders > 0 && many(totals.folders, 'folder'), totals.files > 0 && many(totals.files, 'drop'), formatBytes(totals.bytes)].filter(Boolean).join(' · ')}</span>}
          </div>
          {!empty && <p className="text-[15px] text-black/60 dark:text-white/60"><span className="sm:hidden">Deleted forever after 30 days.</span><span className="hidden sm:inline">Items are deleted forever 30 days after you remove them.</span></p>}
        </div>
        {!empty && data && <div className="flex w-full items-center gap-2 sm:w-auto">
          <label className="flex h-[46px] min-w-0 flex-1 items-center gap-2.5 rounded-full border border-black/10 bg-black/[0.02] pl-[18px] pr-2 text-black/45 dark:border-white/10 dark:bg-white/[0.03] dark:text-white/45 sm:w-[320px] sm:flex-none">
            <Search size={17} />
            <input ref={searchRef} value={query} onChange={e => setQuery(e.target.value)} aria-label="Search Trash" placeholder="Search Trash"
              className="min-w-0 flex-1 border-0 bg-transparent text-[14px] text-black placeholder-black/45 dark:text-white dark:placeholder-white/45" />
            {query ? <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="vb-hit grid size-8 place-items-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"><X size={14} /></button>
              : <kbd className="mr-1 rounded-md border border-black/14 px-1.5 font-sans text-[11px] dark:border-white/14">/</kbd>}
          </label>
          <button type="button" onClick={() => { setAskError(''); setAsking('all'); }} className="h-[46px] shrink-0 rounded-full border border-[#d92d20]/40 px-5 text-[13.5px] font-medium text-danger hover:bg-red-500/10 dark:border-[#f04438]/40">Empty Trash</button>
        </div>}
      </header>

      {error && <div role="alert" className="mb-6 flex flex-wrap items-center gap-3 text-[14px] text-black/70 dark:text-white/70">{error}
        <button type="button" onClick={() => void load()} className="vb-glass-pill px-4 py-2 text-sm">Try again</button></div>}
      {!data && !error && <DropsSkeleton view="lg" />}
      {empty && (
        <div className="flex flex-col items-center gap-3 rounded-[20px] border border-dashed border-black/15 px-6 py-16 text-center dark:border-white/15">
          <span className="grid size-14 place-items-center rounded-[18px] border border-black/[0.08] bg-black/[0.05] dark:border-white/[0.08] dark:bg-white/[0.06]"><Trash2 size={22} /></span>
          <h2 className="font-serif text-2xl">Nothing in Trash</h2>
          <p className="max-w-[380px] text-[14px] text-black/60 dark:text-white/60">Things you delete wait here for 30 days, so you can change your mind.</p>
          <button type="button" onClick={onLibrary} className="vb-glass-pill mt-2 px-5 py-2.5 text-sm">Back to My Drops</button>
        </div>
      )}
      {data && !empty && !order.length && <p role="status" className="py-12 text-center text-[14px] text-black/60 dark:text-white/60">Nothing in Trash matches “{query.trim()}”.</p>}

      {vault.status === 'locked' && files.some(f => f.encrypted) && <p className="mb-5 flex items-center gap-2 text-[13px] text-black/60 dark:text-white/60"><Lock size={14} aria-hidden="true" />Names show after you unlock.
        <button type="button" onClick={() => void requireVault().catch(e => toast.error(e.message))} className="vb-hit-y text-[#5d52c4] underline underline-offset-4 dark:text-[#cfc9ff]">Unlock</button></p>}

      {shownFolders.length > 0 && (
        <section aria-labelledby="trash-folders" className="mb-7">
          <div className="mb-3 flex items-center justify-between gap-3"><h2 id="trash-folders" className="font-serif text-2xl">Folders</h2>{sorter}</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3 2xl:grid-cols-4">
            {shownFolders.map(f => {
              const on = picked.has(f.operation), days = daysLeft(f);
              const art = (scale: number) => <Folder size={scale} badge={f.icon && <FolderBadge icon={f.icon} size={16} />} variant="matte" color={folderHex(f.color)} paperColor="#ece6f5" tilt={0} intro={false} draggable={false} zoomOnClick={false} open={false} items={[]} />;
              return (
                <button key={f.operation} type="button" aria-pressed={on} onClick={e => toggle(f.operation, e.shiftKey)}
                  className={`relative flex min-w-0 items-center gap-4 rounded-2xl border bg-black/[0.025] p-3 text-left transition-colors hover:bg-black/[0.05] dark:bg-white/[0.025] dark:hover:bg-white/[0.05] sm:min-h-[174px] sm:gap-5 sm:p-5 ${edge(on)}`}>
                  <span aria-hidden="true" {...{ inert: '' }} className="pointer-events-none relative grid h-12 w-16 flex-none place-items-center sm:h-24 sm:w-32">
                    <span className="-translate-y-1 sm:hidden">{art(0.18)}</span><span className="hidden sm:block">{art(0.42)}</span>
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
                    <strong title={f.name} className="line-clamp-2 max-w-full text-[14px] font-medium leading-[1.35] [overflow-wrap:anywhere]">{f.name}</strong>
                    <span className="text-[12.5px] text-black/60 dark:text-white/60">{f.encrypted && <Lock size={12} aria-label="Encrypted" className="mr-1 inline-block align-[-1px]" />}{many(f.drops, 'drop')}<span className="sm:hidden"> · </span><span className={`sm:hidden ${days <= 3 ? 'text-danger' : ''}`}>{many(days, 'day')} left</span><span className="hidden sm:inline"> · was in {f.trash_from}</span></span>
                    <Left days={days} className="mt-1 hidden bg-black/[0.05] text-black/60 dark:bg-white/[0.07] dark:text-white/65 sm:inline-block" />
                  </span>
                  {picking && <Tick on={on} className="sm:absolute sm:right-3 sm:top-3" />}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {shownFiles.length > 0 && (
        <section aria-labelledby="trash-drops" className="pb-28">
          <div className="mb-3 flex items-center justify-between gap-3"><h2 id="trash-drops" className="font-serif text-2xl">Drops</h2>{!shownFolders.length && sorter}</div>
          <div ref={masonry}>
            <VaultRows animate={false} items={visible} rowKey={slugOf} grid="vb-masonry vb-size-lg" render={f => {
              const slug = slugOf(f), on = picked.has(slug), ratio = aspects[slug];
              return (
                <button type="button" aria-pressed={on} onClick={e => toggle(slug, e.shiftKey)}
                  className={`relative flex w-full flex-col rounded-[20px] border bg-black/[0.02] text-left transition-colors dark:bg-white/[0.03] ${edge(on)}`}>
                  <span style={ratio ? { aspectRatio: String(ratio) } : undefined}
                    className={`relative flex w-full items-center justify-center overflow-hidden rounded-t-[19px] border-b border-black/[0.06] bg-black/[0.03] dark:border-white/[0.06] dark:bg-[#0c0c0f] ${ratio ? '' : 'h-[112px] sm:h-[132px]'}`}>
                    {/* Encrypted files show their name while unlocked, to tell them apart, but never their picture here. */}
                    {f.encrypted ? <Lock size={24} className="text-black/45 dark:text-white/50" /> : <TileArt file={f} kind={tileKind(f)} tilt={false} onAspect={r => setAspects(a => a[slug] ? a : { ...a, [slug]: Math.min(1.9, Math.max(0.7, r)) })} />}
                    {picking && <Tick on={on} className="absolute left-2.5 top-2.5 z-[4]" />}
                    <Left days={daysLeft(f)} className="absolute right-2.5 top-2.5 z-[4] bg-black/[0.62] text-white" />
                  </span>
                  <span className="flex w-full flex-col gap-0.5 px-3 py-2.5">
                    <span className="line-clamp-2 text-[13.5px] leading-snug text-black [overflow-wrap:anywhere] dark:text-white sm:text-[14.5px]">{f.name || 'Untitled note'}</span>
                    <span className="tabular truncate text-[12px] text-black/60 dark:text-white/60 sm:text-[12.5px]">{f.encrypted && <Lock size={12} aria-label="Encrypted" className="mr-1 inline-block align-[-1px]" />}{f.type === 'note' && !f.size ? 'Note' : formatBytes(f.size || 0)}<span className="hidden sm:inline"> · was in {f.trash_from}</span></span>
                  </span>
                </button>
              );
            }} />
          </div>
          {batches.sentinel}
        </section>
      )}

      {sortMenu && <DropActionsPopup anchor={sortMenu} close={() => setSortMenu(null)}>
        {(Object.keys(SORTS) as Sort[]).map(k => <button key={k} role="menuitem" type="button" className={dropActionClass} onClick={() => { setSort(k); setSortMenu(null); }}>
          <span className="w-[14px]">{k === sort && <Check size={14} />}</span>{SORTS[k]}</button>)}
      </DropActionsPopup>}

      {createPortal(<AnimatePresence>{picking && (
        <motion.div role="toolbar" aria-label="Selected items" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.15 }}
          className="vb-drop-surface fixed left-2 right-2 top-2 z-[45] flex items-center gap-0.5 rounded-2xl p-1 text-[13px] text-black shadow-[0_16px_40px_-12px_rgba(0,0,0,.6)] dark:text-white lg:left-1/2 lg:right-auto lg:top-4 lg:-translate-x-1/2">
          <button type="button" onClick={clear} aria-label="Clear selection (Esc)" title="Clear selection (Esc)" className="grid size-10 shrink-0 place-items-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10"><X size={17} /></button>
          <span role="status" className="whitespace-nowrap px-1.5 font-semibold tabular-nums">{count} selected</span>
          <span className="min-w-2 flex-1" />
          <button type="button" disabled={busy} className={barButton} onClick={() => void restore()}><Undo size={16} />Restore</button>
          <button type="button" disabled={busy} className={`${barButton} text-danger hover:!bg-red-500/15`} title="Delete forever (Delete)" onClick={() => { setAskError(''); setAsking('picked'); }}><Trash2 size={16} /><span>Delete<span className="hidden sm:inline"> forever</span></span></button>
          <button type="button" className={barButton} title="Select all (Ctrl+A)" onClick={() => setPicked(new Set(order))}>All</button>
        </motion.div>
      )}</AnimatePresence>, document.body)}

      {asking && (
        <Modal label={question.title} onClose={() => !busy && setAsking(null)} className="vbm-dialog">
          <ModalPanel className="vbm">
            <CloseButton onClick={() => !busy && setAsking(null)} />
            <h2 className="vbm-h pr-10">{question.title}</h2>
            <p className="vbm-sub mt-2 [overflow-wrap:anywhere]">{question.text}</p>
            {askError && <FieldError>{askError}</FieldError>}
            <div className="mt-5 flex justify-end gap-2">
              <button ref={cancelRef} type="button" className="vbm-btn" disabled={busy} onClick={() => setAsking(null)}>Cancel</button>
              <button type="button" className="vbm-btn-del" disabled={busy} onClick={() => void purge()}>{busy ? 'Deleting…' : question.button}</button>
            </div>
          </ModalPanel>
        </Modal>
      )}
    </div>
  );
}
