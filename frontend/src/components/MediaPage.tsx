// Media gallery (docs/media-mockups section 1): every photo and video, newest upload first,
// grouped by upload month, 128 per page (backend GET /gallery), month scrubber on the right.
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BASE_URL, authHeader, getDownloadToken } from '../lib/api';
import { getCachedPreviewUrl, getVideoPoster } from '../lib/previewCache';
import { useViewMode, isGridMode } from '../lib/viewMode';
import { MediaBadges, DropWatchBar } from './MediaBits';
import ViewMenu from './ViewMenu';
import { MediaSkeleton } from './Skeletons';
import { formatSize, relativeTime } from './DropsList';
import { WatchMeter, qualityLabel } from './MediaBits';
import { fmtTime } from '../lib/playback';
import { Image as ImageIcon, Play } from './icons';
import type { FileItem } from '../types';

const Lightbox = lazy(() => import('./Lightbox'));

type Kind = 'all' | 'photos' | 'videos';
type Row = FileItem & { slug: string; has_thumbnail?: boolean };
const KINDS: { id: Kind; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'photos', label: 'Photos' }, { id: 'videos', label: 'Videos' }];

function tzOffset() {
  const m = -new Date().getTimezoneOffset();
  const a = Math.abs(m);
  return `${m < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
const monthKey = (d: string | Date) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; };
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

function Tile({ f, onOpen, extra, still }: { f: Row; onOpen: () => void; extra: boolean; still?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const Root = (still ? 'span' : 'button') as 'button';
  const isVideo = !!f.mimetype?.startsWith('video/');
  const dl = getDownloadToken();
  const stored = f.has_thumbnail ? `${BASE_URL}/thumb/${encodeURIComponent(f.slug)}${dl ? `?token=${encodeURIComponent(dl)}` : ''}` : undefined;
  const [src, setSrc] = useState<string | undefined>(stored);
  // Shimmer until the poster/image is known (or known to be missing) and until it has painted.
  const willFetch = !stored && (isVideo || (f.size || 0) <= 8 * 1024 * 1024);
  const [settled, setSettled] = useState(!willFetch);
  const [painted, setPainted] = useState<string>();
  useEffect(() => {
    if (stored || !ref.current) return;
    let live = true;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const job = isVideo ? getVideoPoster(f.slug) : (f.size || 0) <= 8 * 1024 * 1024 ? getCachedPreviewUrl(f.slug) : Promise.resolve(undefined);
      void job.then((u) => { if (live && u) setSrc(u); }).catch(() => {}).finally(() => { if (live) setSettled(true); });
    }, { rootMargin: '300px' });
    io.observe(ref.current);
    return () => { live = false; io.disconnect(); };
  }, [f.slug, f.size, isVideo, stored]);
  return (
    <Root ref={ref as React.RefObject<HTMLButtonElement>} {...(still ? { 'aria-hidden': true } : { type: 'button' as const, onClick: onOpen, 'aria-label': f.name, title: f.name })}
      className="group relative block aspect-square overflow-hidden rounded-[10px] bg-black/[0.05] dark:bg-white/[0.05] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black dark:focus-visible:outline-white">
      {((src && painted !== src) || (!src && !settled)) && <span aria-hidden="true" className="vb-skel absolute inset-0" />}
      {src ? <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onLoad={() => setPainted(src)} onError={() => setPainted(src)} className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        : !settled ? null : <span className="absolute inset-0 grid place-items-center text-black/30 dark:text-white/30">{isVideo ? <Play size={22} /> : <ImageIcon size={22} />}</span>}
      {!still && isVideo && <><MediaBadges file={f} extra={extra} /><DropWatchBar file={f} /></>}
    </Root>
  );
}

interface Props { onOpenFile: (f: FileItem) => void }

export default function MediaPage({ onOpenFile }: Props) {
  const [kind, setKind] = useState<Kind>('all');
  const [items, setItems] = useState<Row[]>([]);
  const [months, setMonths] = useState<{ month: string; count: number }[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [view, setView] = useViewMode();
  const [lightbox, setLightbox] = useState<number | null>(null);
  const reqId = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  const load = useCallback(async (reset: boolean) => {
    const id = ++reqId.current;
    setLoading(true); setError(null);
    try {
      const q = new URLSearchParams({ kind, limit: '128', tz: tzOffset() });
      if (!reset && cursor) q.set('cursor', cursor);
      const r = await fetch(`${BASE_URL}/gallery?${q}`, { headers: authHeader() });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not load media.');
      const j = await r.json();
      if (id !== reqId.current) return;
      const rows: Row[] = (j.items || []).map((x: any) => ({ ...x, id: x.slug, uploadedAt: new Date(x.created_at) }));
      setItems((old) => (reset ? rows : [...old, ...rows]));
      if (j.months) setMonths(j.months);
      setCursor(j.next_cursor); setDone(!j.next_cursor);
    } catch (e: any) {
      if (id === reqId.current) setError(e?.message || 'Could not load media.');
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [kind, cursor]);

  useEffect(() => { setItems([]); setCursor(null); setDone(false); void load(true); }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = sentinel.current;
    if (!el || done || loading || error) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) void load(false); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [done, loading, error, load]);

  const groups = useMemo(() => {
    const out: { key: string; rows: { f: Row; i: number }[] }[] = [];
    items.forEach((f, i) => {
      const k = monthKey(f.created_at || f.uploadedAt);
      if (out[out.length - 1]?.key !== k) out.push({ key: k, rows: [] });
      out[out.length - 1].rows.push({ f, i });
    });
    return out;
  }, [items]);
  const countOf = useMemo(() => new Map(months.map((m) => [m.month, m.count])), [months]);
  const total = months.reduce((a, m) => a + m.count, 0);
  const photos = useMemo(() => items.filter((f) => f.mimetype?.startsWith('image/')), [items]);

  const open = (f: Row) => {
    if (f.mimetype?.startsWith('image/')) setLightbox(photos.indexOf(f));
    else onOpenFile(f);
  };
  const jumpTo = (k: string) => {
    const el = document.getElementById(`vb-month-${k}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else if (!done) void load(false); // not loaded yet: fetch the next page, user can tap again
  };

  const chip = (on: boolean) => `h-9 px-4 rounded-full text-[13.5px] font-medium transition-colors ${on ? 'bg-black text-white dark:bg-white dark:text-black' : 'text-black/65 dark:text-white/65 hover:text-black dark:hover:text-white'}`;

  return (
    <section className="relative px-5 md:px-12 py-6 xl:py-10">
      <div className="max-w-[1180px] mx-auto flex flex-col gap-6 lg:pr-16">
        <header className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1.5">
            <h1 className="font-serif font-normal text-[40px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Media</h1>
            <p className="text-[15px] text-black/55 dark:text-white/55 tabular-nums">{total ? `${total} ${kind === 'photos' ? 'photos' : kind === 'videos' ? 'videos' : 'photos and videos'}, newest upload first.` : loading ? <span aria-label="Loading" className="vb-skel inline-block h-3.5 w-56 rounded-full align-middle" /> : ' '}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div role="tablist" aria-label="Show" className="vb-glass-pill flex items-center gap-1 p-1">
              {KINDS.map((k) => <button key={k.id} role="tab" aria-selected={kind === k.id} type="button" className={chip(kind === k.id)} onClick={() => setKind(k.id)}>{k.label}</button>)}
            </div>
            <ViewMenu value={view} onChange={setView} />
          </div>
        </header>

        {error && (
          <div role="alert" className="flex items-center gap-3 text-[14px] text-black/70 dark:text-white/70">
            {error}<button type="button" className="vb-glass-pill h-9 px-4 font-semibold" onClick={() => void load(items.length === 0)}>Retry</button>
          </div>
        )}

        {loading && items.length === 0 && !error && <MediaSkeleton view={view} cols={COLS[view] ?? COLS.lg} />}

        {!loading && !error && items.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-24 text-center">
            <ImageIcon size={34} className="text-black/35 dark:text-white/35" />
            <h2 className="font-serif text-[28px]">No {kind === 'videos' ? 'videos' : kind === 'photos' ? 'photos' : 'photos or videos'} yet.</h2>
            <p className="max-w-[380px] text-[14.5px] text-black/55 dark:text-white/55">Upload pictures or videos and they show up here, grouped by the month you added them.</p>
          </div>
        )}

        {isGridMode(view) ? groups.map((g) => (
          <section key={g.key} id={`vb-month-${g.key}`} className="scroll-mt-6 flex flex-col gap-3">
            <h2 className="flex items-baseline gap-2.5 text-[17px] font-medium">{monthName(g.key)}<span className="text-[13px] font-normal text-black/45 dark:text-white/45 tabular-nums">{countOf.get(g.key) ?? g.rows.length}</span></h2>
            <div className={`grid gap-1.5 sm:gap-2 ${COLS[view]}`}>
              {g.rows.map(({ f }) => <Tile key={f.slug} f={f} extra={view === 'xl'} onOpen={() => open(f)} />)}
            </div>
          </section>
        )) : items.length > 0 && (
          <div role="list" className={view === 'list' ? 'grid gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-3' : 'flex flex-col'}>
            {view === 'details' && (
              <div className="hidden md:grid grid-cols-[minmax(0,1fr)_90px_90px_90px_120px] gap-4 px-3 pb-2 text-[12px] text-black/45 dark:text-white/45">
                <span>Name</span><span>Quality</span><span>Length</span><span>Size</span><span>Added</span>
              </div>
            )}
            {items.map((f) => (
              <button key={f.slug} role="listitem" type="button" onClick={() => open(f)}
                className={`flex items-center gap-3 rounded-xl px-3 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06] ${view === 'details' ? 'py-2 md:grid md:grid-cols-[minmax(0,1fr)_90px_90px_90px_120px] md:gap-4 border-b border-black/[0.05] dark:border-white/[0.06]' : 'py-1.5'}`}>
                <span className="flex min-w-0 items-center gap-3">
                  <span className="relative size-9 flex-none overflow-hidden rounded-lg [&>span]:size-full [&>span]:rounded-lg"><Tile f={f} extra={false} still onOpen={() => {}} /></span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[14px]">{f.name}</span>
                    {view === 'details' && <WatchMeter file={f} />}
                  </span>
                </span>
                {view === 'details' && <>
                  <span className="hidden md:block text-[13px] text-black/60 dark:text-white/60">{qualityLabel(f.media) ?? '—'}</span>
                  <span className="hidden md:block text-[13px] text-black/60 dark:text-white/60 tabular-nums">{f.media?.dur ? fmtTime(f.media.dur) : '—'}</span>
                  <span className="hidden md:block text-[13px] text-black/60 dark:text-white/60 tabular-nums">{formatSize(f.size)}</span>
                  <span className="hidden md:block text-[13px] text-black/60 dark:text-white/60">{relativeTime(f.created_at || f.uploadedAt)}</span>
                </>}
              </button>
            ))}
          </div>
        )}

        <div ref={sentinel} aria-hidden="true" className="h-8" />
        {loading && items.length > 0 && (isGridMode(view)
          ? <div role="status" aria-label="Loading more" className={`grid gap-1.5 sm:gap-2 ${COLS[view]}`}>{Array.from({ length: 12 }, (_, i) => <span key={i} className="vb-skel block aspect-square rounded-[10px]" />)}</div>
          : <p className="text-center text-[13px] text-black/45 dark:text-white/45">Loading the next 128…</p>)}
      </div>

      {months.length > 1 && isGridMode(view) && (
        <nav aria-label="Jump to month" className="hidden lg:flex fixed right-5 top-1/2 -translate-y-1/2 z-20 max-h-[70vh] flex-col gap-0.5 overflow-y-auto vb-glass-pill rounded-[18px] p-1.5 [scrollbar-width:none]">
          {months.map((m) => (
            <button key={m.month} type="button" onClick={() => jumpTo(m.month)} title={`${monthName(m.month)} · ${m.count}`}
              className="rounded-lg px-2 py-1 text-[11.5px] text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] tabular-nums whitespace-nowrap">
              {monthName(m.month, false)}
            </button>
          ))}
        </nav>
      )}

      {lightbox != null && lightbox >= 0 && (
        <Suspense fallback={null}>
          <Lightbox items={photos} start={lightbox} onClose={() => setLightbox(null)} onOpenFile={onOpenFile} />
        </Suspense>
      )}
    </section>
  );
}
