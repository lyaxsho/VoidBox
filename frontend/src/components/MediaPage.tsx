// Media gallery (docs/media-mockups section 1): every photo and video, newest upload first,
// grouped by upload month, month scrubber on the right. It shows the list the app already has, so coming
// back needs no loading, and mounts it in batches. Picking and its actions are the ones of My Drops.
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useViewMode, isGridMode } from '../lib/viewMode';
import { MediaBadges, DropWatchBar, WatchMeter, qualityLabel } from './MediaBits';
import ViewMenu from './ViewMenu';
import { MediaSkeleton } from './Skeletons';
import { formatSize, relativeTime } from './DropsList';
import { fmtTime } from '../lib/playback';
import DropMenu from './DropMenu';
import FileRows, { type RowActions } from './FileRows';
import MediaArt from './MediaArt';
import MiddleName from './MiddleName';
import MoveDialog from './MoveDialog';
import NewFolderDialog from './NewFolderDialog';
import SelectionBar from './SelectionBar';
import SortMenu from './SortMenu';
import Tick from './Tick';
import TrashUndo, { UNDO_MS, type PendingUndo } from './TrashUndo';
import { useToast } from './Toast';
import { Download, FolderOpen, Image as ImageIcon, MoreHorizontal, Pencil, Star, Trash2, UserPlus } from './icons';
import { ago } from '../lib/dates';
import { copyFileLink, downloadFile, downloadFiles, shareFiles, slugOf } from '../lib/fileActions';
import { folderErrorMessage } from '../lib/folderCopy';
import { useFolders } from '../lib/folders';
import { byMonth, isPhoto, isVideo, mediaFiles, type MediaKind as Kind, type MediaSort } from '../lib/mediaList';
import { useListPlace } from '../lib/listPlace';
import { keepText, pickedAfter } from '../lib/picks';
import { trashDrops } from '../lib/trash';
import { useLongPress } from '../lib/useLongPress';
import { usePickKeys } from '../lib/usePickKeys';
import { useStableActions } from '../lib/useStableActions';
import { useRenderBatches } from './VaultSurfaces';
import type { FileItem } from '../types';

const Lightbox = lazy(() => import('./Lightbox'));

const KINDS: { id: Kind; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'photos', label: 'Photos' }, { id: 'videos', label: 'Videos' }];
const SORTS: Record<MediaSort, string> = { added: 'Added', name: 'Name', size: 'Size', type: 'Type' };
const sortHint = (key: MediaSort, dir: 'asc' | 'desc') => (key === 'added' ? ['Oldest first', 'Newest first'] : key === 'size' ? ['Smallest first', 'Largest first'] : ['A to Z', 'Z to A'])[dir === 'asc' ? 0 : 1];
interface Shown { kind: Kind; sort: MediaSort; dir: 'asc' | 'desc' }

const monthName = (k: string, long = true) => {
  const [y, m] = k.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, long ? { month: 'long', year: 'numeric' } : { month: 'short', year: '2-digit' });
};

/** Grid columns per View choice (desktop), phones always 3 (mockup section 8). */
const COLS: Record<string, string> = {
  xl: 'grid-cols-3 sm:grid-cols-3 lg:grid-cols-4',
  lg: 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-6',
  md: 'grid-cols-3 sm:grid-cols-6 lg:grid-cols-8',
  sm: 'grid-cols-4 sm:grid-cols-8 lg:grid-cols-12',
};

/** One photo or video. Memoized: showing more of the list, or picking another, doesn't draw it again. */
const Tile = memo(function Tile({ f, extra, selected, menuAnchor, actions }: {
  f: FileItem; extra: boolean; selected: boolean; menuAnchor: HTMLButtonElement | null; actions: RowActions; minute: number;
}) {
  const slug = slugOf(f), quality = isVideo(f) && [f.media?.dur && fmtTime(f.media.dur), qualityLabel(f.media)].filter(Boolean).join(' · ');
  return (
    <div data-drop-slug={slug} className={`vb-media-tile vb-pick group relative aspect-square overflow-hidden rounded-[10px] bg-black/[0.05] dark:bg-white/[0.05] ${selected ? 'on' : ''}`}
      onPointerDown={(e) => actions.pointerDown(slug, e)} onPointerMove={actions.pointerMove} onPointerUp={actions.pointerUp} onPointerCancel={actions.pointerCancel} onContextMenu={actions.contextMenu}>
      <button type="button" className="vb-tile-open absolute inset-0 outline-none" aria-label={f.name} onMouseDown={keepText} onClick={(e) => actions.click(f, e)}>
        <MediaArt file={f} className="transition-transform duration-300 motion-safe:group-hover:scale-[1.03]" />
      </button>
      <MediaBadges file={f} extra={extra} />
      <span aria-hidden="true" className="vb-tile-info"><MiddleName name={f.name} /><small>{quality && `${quality} · `}{formatSize(f.size)} · {ago(f.created_at || f.uploadedAt)}</small></span>
      <DropWatchBar file={f} />
      <Tick over on={selected} label={`Select ${f.name}`} onPick={(e) => actions.tick(slug, e)} />
      <button type="button" data-tile-menu className="vb-tile-more vb-hit" aria-label={`More actions for ${f.name}`} aria-haspopup="menu" aria-expanded={!!menuAnchor} onClick={(e) => actions.toggleMenu(slug, e.currentTarget)}><MoreHorizontal size={17} /></button>
      {menuAnchor && <DropMenu file={f} anchor={menuAnchor} close={actions.closeMenu} selected={selected} actions={actions} />}
    </div>
  );
});

/** Details: quality and length in columns. Ctrl or Shift+click, or a long press, picks a row. */
const DetailRow = memo(function DetailRow({ f, selected, actions }: { f: FileItem; selected: boolean; actions: RowActions; minute: number }) {
  const slug = slugOf(f), cell = 'hidden md:block text-[13px] text-black/60 dark:text-white/60';
  return (
    <button data-drop-slug={slug} role="listitem" type="button" onMouseDown={keepText} onClick={(e) => actions.click(f, e)}
      onPointerDown={(e) => actions.pointerDown(slug, e)} onPointerMove={actions.pointerMove} onPointerUp={actions.pointerUp} onPointerCancel={actions.pointerCancel} onContextMenu={actions.contextMenu}
      className={`flex items-center gap-3 rounded-xl px-3 py-2 text-left md:grid md:grid-cols-[minmax(0,1fr)_90px_90px_90px_120px] md:gap-4 border-b border-black/[0.05] dark:border-white/[0.06] ${selected ? 'bg-[#6f64d6]/[0.13] dark:bg-[#cfc9ff]/[0.14]' : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'}`}>
      <span className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="relative size-9 flex-none overflow-hidden rounded-lg"><MediaArt file={f} iconSize={15} /></span>
        <span className="flex min-w-0 flex-col"><span aria-hidden="true" className="text-[14px]"><MiddleName name={f.name} /></span><span className="sr-only">{f.name}</span><WatchMeter file={f} /></span>
        {selected && <span className="sr-only">Selected</span>}
      </span>
      <span className={cell}>{qualityLabel(f.media) ?? '—'}</span>
      <span className={`${cell} tabular-nums`}>{f.media?.dur ? fmtTime(f.media.dur) : '—'}</span>
      <span className={`${cell} tabular-nums`}>{formatSize(f.size)}</span>
      <span className={cell}>{relativeTime(f.created_at || f.uploadedAt)}</span>
    </button>
  );
});

interface Props {
  /** Every drop of this account (App's list). */
  files: FileItem[];
  loading: boolean;
  error: string | null;
  /** Opening the page refreshes a list that is a while old, behind what is shown. */
  onVisit: () => void;
  onRefresh: () => void;
  /** `list`: what is on screen, in its order. */
  onOpenFile: (f: FileItem, list?: FileItem[]) => void;
  onUpdateFile: (slug: string, patch: { starred?: boolean; name?: string }) => Promise<void>;
  onUpdateMany: (slugs: string[], patch: { folder_id?: string | null; starred?: boolean }) => Promise<number>;
}

export default function MediaPage({ files, loading, error, onVisit, onRefresh, onOpenFile, onUpdateFile, onUpdateMany }: Props) {
  useEffect(onVisit, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toast = useToast(), tree = useFolders();
  const place = useListPlace<Shown>('media', !loading);
  const [{ kind, sort, dir }, setShown] = useState<Shown>(place.back?.state ?? { kind: 'all', sort: 'added', dir: 'desc' });
  const [view, setView] = useViewMode('media');
  /** The photos as they were when the viewer opened: a refresh meanwhile doesn't change the one on screen. */
  const [lightbox, setLightbox] = useState<{ photos: FileItem[]; start: number } | null>(null);
  const items = useMemo(() => mediaFiles(files, kind, sort, dir), [files, kind, sort, dir]);
  const order = useMemo(() => items.map(slugOf), [items]);
  const months = useMemo(() => (sort === 'added' ? byMonth(items) : []), [items, sort]);
  const total = items.length;
  const batches = useRenderBatches(total, `${kind}|${view}|${sort}|${dir}`, 60, 60, Math.max(60, place.back?.shown ?? 0));
  /** "5 min ago" stays true. */
  const [minute, setMinute] = useState(0);
  useEffect(() => { const id = setInterval(() => setMinute((m) => m + 1), 60_000); return () => clearInterval(id); }, []);

  const [marked, setMarked] = useState<Set<string>>(new Set());
  const last = useRef<string | null>(null);
  /** What is picked and still here: a file that went away meanwhile no longer counts. */
  const chosen = useMemo(() => (marked.size ? items.filter((f) => marked.has(slugOf(f))) : []), [items, marked]);
  const picking = chosen.length > 0;
  const pick = (slug: string, range = false) => { const from = last.current; setMarked((old) => pickedAfter(old, order, from, slug, range)); last.current = slug; };
  const clear = () => { setMarked(new Set()); last.current = null; };
  const pickAll = () => setMarked(new Set(order));
  const pickMonth = (slugs: string[], off: boolean) => setMarked((old) => { const next = new Set(old); for (const s of slugs) if (off) next.delete(s); else next.add(s); return next; });

  const [menu, setMenu] = useState<{ key: string; anchor: HTMLButtonElement } | null>(null);
  const [renaming, setRenaming] = useState<FileItem | null>(null);
  const [moving, setMoving] = useState<FileItem[] | null>(null);
  const [undo, setUndo] = useState<PendingUndo | null>(null);
  const [trashing, setTrashing] = useState(false);
  const failed = (e: unknown) => toast.error(e instanceof Error ? e.message : 'Some files could not be updated');
  const trash = async (list: FileItem[]) => {
    if (trashing || !list.length) return;
    setTrashing(true);
    try {
      const data = await trashDrops(list.map(slugOf)), gone = new Set(data.moved);
      setMarked((old) => new Set([...old].filter((s) => !gone.has(s))));
      setUndo({ operation: data.operation, count: data.moved.length, expiresAt: Date.now() + UNDO_MS, detail: data.moved.length === 1 ? list.find((f) => gone.has(slugOf(f)))?.name : undefined });
      onRefresh();
      if (data.error) toast.error(`${list.length - data.moved.length} files could not be moved to Trash. Try again.`);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not move files to Trash'); } finally { setTrashing(false); }
  };
  const star = (list: FileItem[]) => { const on = !list.every((f) => f.starred); void onUpdateMany(list.filter((f) => !!f.starred !== on).map(slugOf), { starred: on }).catch(failed); };
  const folderName = (id: string | null) => (id ? tree.byId.get(id)?.name ?? 'folder' : 'My Drops');
  const move = async (target: string | null) => {
    const list = (moving ?? []).filter((f) => (f.folder_id ?? null) !== target);
    let moved = 0;
    try { if (list.length) moved = await onUpdateMany(list.map(slugOf), { folder_id: target }); } catch (e) { throw new Error(folderErrorMessage(e)); }
    if (moved) toast.success(`${moved} ${moved === 1 ? 'item' : 'items'} moved to ${folderName(target)}`);
    clear();
  };
  const homes = new Set((moving ?? []).map((f) => f.folder_id ?? null)), home = homes.size === 1 ? [...homes][0] : undefined;
  const single = moving?.length === 1 ? moving[0] : undefined;

  const longPress = useLongPress((slug) => pick(slug));
  const actions = useStableActions<RowActions>({
    click: (f, e) => {
      if (longPress.swallow()) return;
      if (picking || e.ctrlKey || e.metaKey || e.shiftKey) return pick(slugOf(f), e.shiftKey);
      actions.open(f);
    },
    open: (f) => {
      if (isPhoto(f)) { const photos = items.filter(isPhoto); return setLightbox({ photos, start: photos.indexOf(f) }); }
      place.leave(batches.count, { kind, sort, dir });
      onOpenFile(f, items);
    },
    tick: (slug, e) => pick(slug, e.shiftKey),
    toggleMenu: (key, anchor) => setMenu((m) => (m?.key === key ? null : { key, anchor })),
    closeMenu: () => setMenu(null),
    share: (f) => shareFiles([f])?.(),
    copyLink: (f) => void copyFileLink(f, toast),
    download: downloadFile,
    star: (f) => void onUpdateFile(slugOf(f), { starred: !f.starred }).catch(failed),
    rename: setRenaming,
    move: (slug) => setMoving(items.filter((f) => slugOf(f) === slug)),
    toggleSelected: (slug) => pick(slug),
    trash: (f) => void trash([f]),
    pointerDown: longPress.pointerDown, pointerMove: longPress.pointerMove, pointerUp: longPress.pointerUp, pointerCancel: longPress.pointerCancel, contextMenu: longPress.contextMenu,
  });
  const share = picking ? shareFiles(chosen) : undefined, one = chosen.length === 1 ? chosen[0] : undefined;
  usePickKeys({ picking, clear, all: pickAll, trash: () => void trash(chosen), rename: one && (() => setRenaming(one)) });

  /** A month further down than what is mounted: mount up to it first. */
  const [jump, setJump] = useState<string | null>(null);
  const jumpTo = (m: (typeof months)[number]) => { batches.reach(m.at + m.files.length + 60); setJump(m.key); };
  useEffect(() => {
    if (!jump) return;
    const el = document.getElementById(`vb-month-${jump}`);
    if (el) { el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); setJump(null); }
  }, [jump, batches.count]);

  const tiles = (list: FileItem[]) => (
    <div className={`grid gap-1.5 sm:gap-2 ${COLS[view]}`}>
      {list.map((f) => { const slug = slugOf(f); return <Tile key={slug} f={f} extra={view === 'xl'} selected={marked.has(slug)} menuAnchor={menu?.key === slug ? menu.anchor : null} minute={minute} actions={actions} />; })}
    </div>
  );
  const chip = (on: boolean) => `h-10 px-4 rounded-full text-[13.5px] font-medium transition-colors ${on ? 'bg-black text-white dark:bg-white dark:text-black' : 'text-black/65 dark:text-white/65 hover:text-black dark:hover:text-white'}`;

  return (
    <section className="relative px-5 md:px-12 py-6 xl:py-10">
      <div className="max-w-[1180px] mx-auto flex flex-col gap-6 lg:pr-16">
        <header className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <h1 className="font-serif font-normal text-[40px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Media</h1>
            <p className="text-[15px] text-black/55 dark:text-white/55 tabular-nums">{total ? `${total} ${kind === 'photos' ? 'photos' : kind === 'videos' ? 'videos' : 'photos and videos'}${sort === 'added' ? `, ${dir === 'desc' ? 'newest' : 'oldest'} upload first` : ''}.` : loading ? <span aria-label="Loading" className="vb-skel inline-block h-3.5 w-56 rounded-full align-middle" /> : ' '}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Show" className="vb-glass-pill flex items-center gap-1 p-1">
              {KINDS.map((k) => <button key={k.id} role="tab" aria-selected={kind === k.id} type="button" className={chip(kind === k.id)} onClick={() => { setShown({ kind: k.id, sort, dir }); clear(); }}>{k.label}</button>)}
            </div>
            <div className="ml-auto flex items-center gap-2">
              <SortMenu labels={SORTS} value={sort} dir={dir} hint={sortHint} className="vb-glass-pill inline-flex h-[42px] items-center gap-1.5 px-3.5 text-[13.5px] font-medium text-black/80 dark:text-white/85 hover:text-black dark:hover:text-white"
                onChoose={(key) => setShown({ kind, sort: key, dir: key === sort ? (dir === 'asc' ? 'desc' : 'asc') : key === 'name' || key === 'type' ? 'asc' : 'desc' })} />
              <ViewMenu value={view} onChange={setView} />
            </div>
          </div>
        </header>

        {error && (
          <div role="alert" className="flex items-center gap-3 text-[14px] text-black/70 dark:text-white/70">
            {error}<button type="button" className="vb-glass-pill h-9 px-4 font-semibold" onClick={onRefresh}>Retry</button>
          </div>
        )}

        {loading && !error && <MediaSkeleton view={view} cols={COLS[view] ?? COLS.lg} />}

        {!loading && !error && items.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-24 text-center">
            <ImageIcon size={34} className="text-black/35 dark:text-white/35" />
            <h2 className="font-serif text-[28px]">No {kind === 'videos' ? 'videos' : kind === 'photos' ? 'photos' : 'photos or videos'} yet.</h2>
            <p className="max-w-[380px] text-[14.5px] text-black/55 dark:text-white/55">Upload pictures or videos and they show up here, grouped by the month you added them.</p>
          </div>
        )}

        {isGridMode(view) && months.filter((g) => g.at < batches.count).map((g) => {
          const all = g.files.every((f) => marked.has(slugOf(f)));
          return (
            <section key={g.key} id={`vb-month-${g.key}`} className="scroll-mt-6 flex flex-col gap-3">
              <h2 className="flex min-h-8 items-center gap-2.5 text-[17px] font-medium">{monthName(g.key)}<span className="text-[13px] font-normal text-black/60 dark:text-white/60 tabular-nums">{g.files.length}</span>
                <button type="button" className="vb-month-pick" aria-label={`${all ? 'Deselect' : 'Select'} all in ${monthName(g.key)}`} onClick={() => pickMonth(g.files.map(slugOf), all)}>{all ? 'Deselect all' : 'Select all'}</button></h2>
              {tiles(g.files.slice(0, batches.count - g.at))}
            </section>
          );
        })}
        {isGridMode(view) && sort !== 'added' && total > 0 && tiles(items.slice(0, batches.count))}
        {view === 'list' && total > 0 && <FileRows pictures files={items.slice(0, batches.count)} selected={marked} menu={menu} minute={minute} actions={actions} />}
        {view === 'details' && total > 0 && (
          <div role="list" className="flex flex-col">
            <div className="hidden md:grid grid-cols-[minmax(0,1fr)_90px_90px_90px_120px] gap-4 px-3 pb-2 text-[12px] text-black/45 dark:text-white/45">
              <span>Name</span><span>Quality</span><span>Length</span><span>Size</span><span>Added</span>
            </div>
            {items.slice(0, batches.count).map((f) => <DetailRow key={slugOf(f)} f={f} selected={marked.has(slugOf(f))} minute={minute} actions={actions} />)}
          </div>
        )}

        {batches.sentinel}
      </div>

      {months.length > 1 && isGridMode(view) && (
        <nav aria-label="Jump to month" className="hidden lg:flex fixed right-5 top-1/2 -translate-y-1/2 z-20 max-h-[70vh] flex-col gap-0.5 overflow-y-auto vb-glass-pill rounded-[18px] p-1.5 [scrollbar-width:none]">
          {months.map((m) => (
            <button key={m.key} type="button" onClick={() => jumpTo(m)} title={`${monthName(m.key)} · ${m.files.length}`}
              className="rounded-lg px-2 py-1 text-[11.5px] text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] tabular-nums whitespace-nowrap">
              {monthName(m.key, false)}
            </button>
          ))}
        </nav>
      )}

      <SelectionBar label="Selected photos and videos" count={chosen.length} total={total} allPicked={chosen.length === total} onAll={pickAll} onClear={clear} actions={picking ? [
        share && { label: 'Share', Icon: UserPlus, run: share },
        { label: 'Download', Icon: Download, run: () => downloadFiles(chosen, [], toast) },
        { label: 'Move', Icon: FolderOpen, run: () => setMoving(chosen) },
        { label: 'Star', Icon: Star, run: () => star(chosen) },
        one && { label: 'Rename', hotkey: 'F2', Icon: Pencil, run: () => setRenaming(one) },
        { label: 'Move to Trash', short: 'Trash', hotkey: 'Delete', Icon: Trash2, run: () => void trash(chosen), danger: true, disabled: trashing },
      ] : []} />
      {createPortal(<>
        {renaming && <NewFolderDialog open initialName={renaming.name} title="Rename" submitLabel="Rename" selectBaseName onClose={() => setRenaming(null)}
          onCreate={async (name) => { if (name !== renaming.name) { await onUpdateFile(slugOf(renaming), { name }); toast.success('Renamed'); } }} />}
        <MoveDialog open={!!moving} title={single ? `Move “${single.name}”` : `Move ${moving?.length ?? 0} items`} subtitle={home === undefined ? undefined : `${single ? 'Currently in' : 'From'} ${folderName(home)}`}
          currentId={home} onClose={() => setMoving(null)} onMove={move} />
        {undo && <TrashUndo undo={undo} onDone={(op) => setUndo((u) => (u?.operation === op ? null : u))} onRestored={onRefresh} />}
      </>, document.body)}

      {lightbox && (
        <Suspense fallback={null}>
          <Lightbox items={lightbox.photos} start={lightbox.start} onClose={() => setLightbox(null)} onOpenFile={(f) => onOpenFile(f, items)} />
        </Suspense>
      )}
    </section>
  );
}
