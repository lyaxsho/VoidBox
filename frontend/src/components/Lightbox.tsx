// Photo lightbox + slideshow (docs/media-mockups section 5): counter, interval menu, Shuffle, Loop,
// filmstrip, click-to-zoom 200 % with drag + minimap, details panel. Photos only.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getDownloadUrl } from '../lib/api';
import { formatSize } from './DropsList';
import { ChevronLeft, ChevronRight, X, Play, Pause, Shuffle, Repeat, Info, ArrowRight, Download, UserPlus, Image as ImageIcon } from './icons';
import ArtPlaceholder from './ArtPlaceholder';
import MediaArt from './MediaArt';
import type { FileItem } from '../types';
import { dateTime } from '../lib/dates';
import { downloadFile, shareFiles, slugOf } from '../lib/fileActions';

const INTERVALS = [2, 3, 5, 10, 20];

export default function Lightbox({ items, start, zoomed = false, onClose, onOpenFile }: { items: FileItem[]; start: number; /** Opened to look closely: 200 % at once. */ zoomed?: boolean; onClose: () => void; onOpenFile: (f: FileItem) => void }) {
  const [i, setI] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [secs, setSecs] = useState(() => Number(localStorage.getItem('vb-slide-secs')) || 5);
  const [shuffle, setShuffle] = useState(false);
  const [loop, setLoop] = useState(true);
  const [menu, setMenu] = useState(false);
  const [info, setInfo] = useState(false);
  const [zoom, setZoom] = useState(zoomed);
  const [pan, setPan] = useState({ x: 0.5, y: 0.5 });
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  /** The photo that has painted, and the one that failed; `tries` asks for it again. */
  const [ready, setReady] = useState<string>();
  const [broken, setBroken] = useState<string>();
  const [tries, setTries] = useState(0);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const order = useMemo(() => {
    const idx = items.map((_, n) => n);
    if (!shuffle) return idx;
    for (let n = idx.length - 1; n > 0; n--) { const r = Math.floor(Math.random() * (n + 1)); [idx[n], idx[r]] = [idx[r], idx[n]]; }
    return idx;
  }, [items, shuffle]);
  const f = items[i];

  const go = (d: 1 | -1) => {
    const pos = order.indexOf(i) + d;
    if (pos >= order.length || pos < 0) { if (!loop) { setPlaying(false); return; } }
    setI(order[(pos + order.length) % order.length]);
  };
  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else setZoom(false); setPan({ x: 0.5, y: 0.5 }); setDims(null); setBroken(undefined); }, [i]);
  useEffect(() => {
    if (!playing) return;
    const t = window.setTimeout(() => go(1), secs * 1000);
    return () => window.clearTimeout(t);
  }, [playing, i, secs, order, loop]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return; // the Share dialog has its own keys
      if (e.key === ' ' && (e.target as HTMLElement | null)?.closest?.('button:focus-visible')) return; // Space presses the button the keyboard is on
      if (e.key === 'Escape') { if (menu) setMenu(false); else if (zoom) setZoom(false); else onClose(); }
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === 'i') setInfo((v) => !v);
      else if (e.key === 'z') setZoom((v) => !v);
    };
    window.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = prev; };
  }); // re-bound each render: closures stay fresh
  useEffect(() => { strip.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }, [i]);
  useEffect(() => { // preload next
    const n = items[order[(order.indexOf(i) + 1) % order.length]];
    if (n) { const img = new Image(); img.src = getDownloadUrl(slugOf(n), { preview: true }); }
  }, [i, order, items]);
  if (!f) return null;

  const slug = slugOf(f), failed = broken === slug, waiting = ready !== slug && !failed;
  const share = shareFiles([f]);
  const btn = 'grid size-10 place-items-center rounded-full text-white/80 hover:text-white hover:bg-white/10 aria-pressed:bg-white aria-pressed:text-black';
  const labelled = 'inline-flex size-10 items-center justify-center gap-[7px] rounded-full text-[14px] font-medium text-white/90 hover:bg-white/10 sm:w-auto sm:px-3';
  /** Play, seconds, Shuffle and Loop: in the header, and on a phone on a row of their own. */
  const slideshow = (menuAt: string) => <>
      <button type="button" className={btn} aria-label={playing ? 'Pause slideshow' : 'Play slideshow'} onClick={() => setPlaying((p) => !p)}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
      <div className="relative">
        <button type="button" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="h-10 rounded-full px-3 text-[13px] tabular-nums text-white/80 hover:bg-white/10">{secs} s</button>
        {menu && (
          <div role="menu" className={`vb-glass-strong absolute right-0 ${menuAt} z-10 w-[170px] rounded-[14px] p-1.5 text-white`}>
            {INTERVALS.map((s) => (
              <button key={s} type="button" role="menuitemradio" aria-checked={secs === s} onClick={() => { setSecs(s); localStorage.setItem('vb-slide-secs', String(s)); setMenu(false); }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] hover:bg-white/10">Every {s} seconds{secs === s && <span>✓</span>}</button>
            ))}
          </div>
        )}
      </div>
      <button type="button" className={btn} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => setShuffle((v) => !v)}><Shuffle size={17} /></button>
      <button type="button" className={btn} aria-label="Loop" aria-pressed={loop} onClick={() => setLoop((v) => !v)}><Repeat size={17} /></button>
  </>;
  const onPointerDown = (e: React.PointerEvent) => { if (!zoom) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }; };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPan({ x: Math.min(1, Math.max(0, d.px - (e.clientX - d.x) / r.width)), y: Math.min(1, Math.max(0, d.py - (e.clientY - d.y) / r.height)) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current; drag.current = null;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return; // it was a drag
    if (!zoom) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPan({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); }
    setZoom((z) => !z);
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Photo ${order.indexOf(i) + 1} of ${items.length}: ${f.name}`} className="fixed inset-0 z-[10060] flex flex-col bg-black/95 text-white backdrop-blur-xl">
      <header className="flex items-center gap-2 px-3 sm:px-5 py-3">
        <span className="tabular-nums text-[13.5px] text-white/70">{order.indexOf(i) + 1} / {items.length}</span>
        <span className="ml-3 hidden sm:block truncate text-[14px] font-medium">{f.name}</span>
        <div className="ml-auto flex items-center gap-1">
          {share && <button type="button" className={labelled} aria-label="Share" onClick={share}><UserPlus size={18} /><span className="hidden sm:inline">Share</span></button>}
          <button type="button" className={labelled} aria-label="Download" onClick={() => downloadFile(f)}><Download size={18} /><span className="hidden sm:inline">Download</span></button>
          <span aria-hidden="true" className="mx-1.5 hidden h-[22px] w-px bg-white/[0.18] sm:block" />
          <div className="hidden items-center gap-1 sm:flex">{slideshow('top-11')}</div>
          <button type="button" className={btn} aria-label="Details" aria-pressed={info} onClick={() => setInfo((v) => !v)}><Info size={17} /></button>
          <button type="button" className={btn} aria-label="Close" onClick={onClose}><X size={19} /></button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <div className={`relative min-w-0 flex-1 overflow-hidden ${zoom ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
          {waiting && <>
            {f.thumbnail ? <img src={f.thumbnail} alt="" draggable={false} className="absolute inset-0 size-full select-none object-contain blur-[7px]" />
              : <span className="dark absolute inset-0 m-auto size-40 overflow-hidden rounded-2xl"><ArtPlaceholder file={f} waiting /></span>}
            <span role="status" className="vb-late pointer-events-none absolute bottom-[18px] left-1/2 z-[1] -translate-x-1/2 whitespace-nowrap rounded-full bg-black/[0.66] px-3.5 py-2 text-[13px]">Loading the full photo…</span>
          </>}
          {failed ? (
            <div role="alert" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} className="absolute inset-0 flex cursor-default flex-col items-center justify-center gap-3 px-16 text-center text-[15px] text-white/75">
              <ImageIcon size={34} /><b className="font-serif text-[26px] font-normal text-white">This photo didn’t load.</b><span>Your file is safe. Try again, or download it.</span>
              <div className="flex gap-2">
                <button type="button" className="h-[45px] rounded-full bg-white px-[18px] text-[14px] font-medium text-black" onClick={() => { setBroken(undefined); setTries((n) => n + 1); }}>Try again</button>
                <button type="button" className="h-[45px] rounded-full border border-white/25 px-[18px] text-[14px] font-medium text-white hover:bg-white/10" onClick={() => downloadFile(f)}>Download</button>
              </div>
            </div>
          ) : <img key={`${slug} ${tries}`} src={getDownloadUrl(slug, { preview: true })} alt={f.name} draggable={false}
            onError={() => setBroken(slug)}
            onLoad={(e) => { setReady(slug); setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }); }}
            style={zoom ? { transform: 'scale(2)', transformOrigin: `${pan.x * 100}% ${pan.y * 100}%` } : undefined}
            className={`absolute inset-0 m-auto max-h-full max-w-full select-none object-contain transition-transform duration-200 ${waiting ? 'opacity-0' : ''}`} />}
          {zoom && (
            <div aria-hidden="true" className="absolute bottom-4 right-4 h-[72px] w-[108px] overflow-hidden rounded-lg border border-white/25 bg-black/60">
              <img src={f.thumbnail ?? getDownloadUrl(slug, { preview: true })} alt="" className="size-full object-contain opacity-70" />
              <span className="absolute border border-white bg-white/10" style={{ width: '50%', height: '50%', left: `${pan.x * 50}%`, top: `${pan.y * 50}%` }} />
            </div>
          )}
          {zoom && <span className="pointer-events-none absolute left-4 top-4 rounded-md bg-black/60 px-2 py-1 text-[12px]">200 %</span>}
          {items.length > 1 && <><button type="button" aria-label="Previous photo" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={() => go(-1)} className="absolute left-3 top-1/2 -translate-y-1/2 grid size-11 place-items-center rounded-full bg-black/50 hover:bg-black/70"><ChevronLeft size={20} /></button>
          <button type="button" aria-label="Next photo" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={() => go(1)} className="absolute right-3 top-1/2 -translate-y-1/2 grid size-11 place-items-center rounded-full bg-black/50 hover:bg-black/70"><ChevronRight size={20} /></button></>}
        </div>
        {info && (
          <aside aria-label="Details" className="vb-glass-strong absolute inset-y-0 right-0 z-10 w-[300px] max-w-[85vw] overflow-y-auto p-5 text-[13.5px] sm:static">
            <h2 className="mb-4 break-words font-serif text-[22px] leading-tight">{f.name}</h2>
            <dl className="grid grid-cols-[90px_1fr] gap-y-2.5 text-white/85">
              <dt className="text-white/50">Added</dt><dd>{dateTime(f.created_at || f.uploadedAt)}</dd>
              <dt className="text-white/50">Size</dt><dd>{formatSize(f.size)}</dd>
              {dims && <><dt className="text-white/50">Pixels</dt><dd className="tabular-nums">{dims.w} × {dims.h}</dd></>}
              <dt className="text-white/50">Type</dt><dd>{f.mimetype}</dd>
            </dl>
            <button type="button" onClick={() => { onClose(); onOpenFile(f); }} className="mt-5 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-black">Open file page <ArrowRight size={14} /></button>
          </aside>
        )}
      </div>

      <div role="group" aria-label="Slideshow" className="flex items-center justify-center gap-1 pt-2 sm:hidden">{slideshow('bottom-11')}</div>
      <div ref={strip} className="dark flex gap-1.5 overflow-x-auto px-3 py-3 [scrollbar-width:none]" aria-label="Filmstrip">
        {items.map((x, n) => (
          <button key={slugOf(x)} data-i={n} type="button" aria-label={x.name} aria-current={n === i} onClick={() => setI(n)}
            className={`relative h-14 w-14 flex-none overflow-hidden rounded-md transition-opacity ${n === i ? 'ring-2 ring-white opacity-100' : 'opacity-50 hover:opacity-90'}`}>
            {Math.abs(n - i) < 40 && <MediaArt file={x} iconSize={15} />}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
