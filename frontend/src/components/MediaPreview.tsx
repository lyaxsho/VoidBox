import { LiquidGlass } from './VaultSurfaces';
import PulseHeart from './approved/PulseHeart/PulseHeart';
import { IconAction } from './approved/controls';
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { FileItem } from '../types';
import { ArrowLeft, Link as LinkIcon, Download, QrCode, X, Plus, Copy, FileText } from './icons';
import { PlayerMenu, SubtitleOverlay, codecLabel, usePlayerEngine } from './PlayerTracks';

/** V2-PreviewMedia board: big player, details column, tabs, media info and jump-to frames. */

interface Props {
  file: FileItem;
  src: string;
  fileName: string;
  mimetype?: string;
  size?: number;
  addedText: string;
  expiresText: string;
  shareUrl: string;
  isSecure: boolean;
  /** Who can open it (AccessLine). */
  accessLine: React.ReactNode;
  /** Owner only: opens the Share dialog. Others get Copy link. */
  onShare?: () => void;
  canEdit: boolean;
  saving: boolean;
  downloading: boolean;
  downloadProgress: number;
  backLabel: string;
  onBack: () => void;
  onOpenFolder?: (folder: string) => void;
  onStar: () => void;
  onTags: (tags: string[]) => void;
  onCopyLink: () => void;
  onShowQR: () => void;
  onDownload: () => void;
  onChangeExpiry?: () => void;
  /** Rendered under Media info while the expiry editor is open. */
  expiryEditor?: React.ReactNode;
  /** Extra rows for the ••• menu (move to folder, delete). */
  moreMenu?: React.ReactNode;
  sizeText: string;
}

const fmt = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const RATES = [1, 1.25, 1.5, 2];
const ib = 'w-11 h-11 rounded-[14px] border border-black/12 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.04] flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.08]';
const panel = 'rounded-[18px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012]';

/** Grabs a still at each time with a hidden video. Cross-origin frames need CORS; on failure tiles stay as gradients. */
function useFrames(src: string, times: number[]) {
  const [frames, setFrames] = useState<(string | null)[]>([]);
  const key = times.map((t) => t.toFixed(1)).join(',');
  useEffect(() => {
    if (!times.length) return;
    let dead = false;
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous';
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
    v.src = src;
    const canvas = document.createElement('canvas');
    const out: (string | null)[] = [];
    const grab = (i: number) => {
      if (dead || i >= times.length) { v.removeAttribute('src'); v.load(); return; }
      const onSeek = () => {
        v.removeEventListener('seeked', onSeek);
        try {
          canvas.width = 320; canvas.height = Math.round(320 * (v.videoHeight || 9) / (v.videoWidth || 16));
          canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
          out[i] = canvas.toDataURL('image/jpeg', 0.7);
        } catch { out[i] = null; }
        if (!dead) setFrames([...out]);
        grab(i + 1);
      };
      v.addEventListener('seeked', onSeek);
      v.currentTime = Math.min(times[i] + 0.05, Math.max(0, (v.duration || 0) - 0.1));
    };
    v.addEventListener('loadeddata', () => grab(0), { once: true });
    v.addEventListener('error', () => { if (!dead) setFrames([]); }, { once: true });
    return () => { dead = true; v.removeAttribute('src'); v.load(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, key]);
  return frames;
}

const MediaPreview: React.FC<Props> = (p) => {
  const { file } = p;
  const boxRef = useRef<HTMLDivElement>(null);
  const vRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [rate, setRate] = useState(1);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const slug = file.slug || file.id;
  // Audio tracks, subtitles and converted playback (PlayerTracks.tsx): plays natively when it can.
  const engine = usePlayerEngine(slug, p.src);
  const activeSrc = engine.src;
  const [menuOpen, setMenuOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  /** Keep playing after a converted stream restarts (seek, audio switch, picture fallback). */
  const resumeRef = useRef(false);
  const absTime = () => engine.timeOffset + (vRef.current?.currentTime || 0);
  // A picture the browser can't decode (HEVC on most desktop Chrome/Firefox) still "loads": its width
  // stays 0, or no frames arrive while sound plays. Then switch to the live H.264 stream, which starts
  // within seconds. Browsers that can decode it just play it, like before.
  const pictureFails = () => {
    if (engine.picture !== 'native') { setFailed(true); return; }
    resumeRef.current = !vRef.current?.paused;
    engine.fallbackPicture(absTime());
  };
  const checkFrames = (v: HTMLVideoElement) => {
    window.setTimeout(() => {
      const q = (v as HTMLVideoElement & { getVideoPlaybackQuality?: () => VideoPlaybackQuality }).getVideoPlaybackQuality?.();
      if (!v.paused && v.currentTime > 0.8 && q && q.totalVideoFrames === 0 && engine.picture === 'native') { resumeRef.current = true; pictureFails(); }
    }, 1500);
  };
  useEffect(() => { setFailed(false); }, [activeSrc]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('[data-player-menu],[data-player-gear]')) setMenuOpen(false); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);
  const totalDur = engine.tracks?.duration || dur;
  const unplayable = failed;
  const [tab, setTab] = useState<'details' | 'notes' | 'sharing'>('details');
  const [moreOpen, setMoreOpen] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const ext = (p.fileName.split('.').pop() || 'video').toUpperCase();
  const tags = file.tags ?? [];
  const jumpTimes = totalDur > 0 ? [0, 0.25, 0.5, 0.75].map((f) => f * totalDur) : [];
  // Jump-to stills need the original file (seekable); skip them while a converted stream plays.
  const frames = useFrames(p.src, engine.converted ? [] : jumpTimes);

  useEffect(() => {
    if (!moreOpen) return;
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('[data-media-more]')) setMoreOpen(false); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [moreOpen]);

  const toggle = () => { const v = vRef.current; if (!v) return; if (v.paused) void v.play().catch(() => {}); else v.pause(); };
  const seek = (t: number, play = false) => {
    const v = vRef.current; if (!v) return;
    const to = Math.max(0, Math.min(t, totalDur || t));
    if (engine.converted) {
      // A converted stream can't seek: restart it at the new time.
      resumeRef.current = play || !v.paused;
      setCur(to);
      engine.restartAt(to);
      return;
    }
    v.currentTime = to;
    if (play) void v.play().catch(() => {});
  };
  const fullscreen = () => {
    const el = boxRef.current; if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen(); else void el.requestFullscreen?.();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(cur + 5); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(cur - 5); }
    else if (e.key === 'f') fullscreen();
    else if (e.key === 'c') engine.toggleSubs();
    else if (e.key === 'A' && engine.tracks && engine.tracks.audio.length > 1) {
      const list = engine.tracks.audio;
      const i = list.findIndex((a) => a.n === engine.audio);
      resumeRef.current = !vRef.current?.paused;
      engine.pickAudio(list[(i + 1) % list.length].n, absTime());
    }
  };
  const addTag = () => {
    const v = tagDraft.trim();
    if (v && !tags.includes(v)) p.onTags([...tags, v].slice(0, 12));
    setTagDraft(''); setAddingTag(false);
  };
  const pct = totalDur ? Math.min(100, (cur / totalDur) * 100) : 0;
  const activeJump = jumpTimes.reduce((best, t, i) => (cur + 0.01 >= t ? i : best), 0);
  const quality = dims ? (dims.h >= 2100 ? '4K' : `${dims.h}p`) : null;

  return (
    <div className="max-w-[1280px] mx-auto flex flex-col gap-6">
      <header className="flex items-center gap-3.5">
        <IconAction type="button" onClick={p.onBack} aria-label={`Back to ${p.backLabel}`} className={`${ib} !rounded-full`}><ArrowLeft size={17} /></IconAction>
        <nav aria-label="Breadcrumb" className="min-w-0 flex items-center gap-3.5 text-[15px]">
          <button type="button" onClick={p.onBack} className="text-black/52 dark:text-white/52 hover:text-black dark:hover:text-white whitespace-nowrap">{p.backLabel}</button>
          {file.folder && p.onOpenFolder && <><span className="text-black/52 dark:text-white/52" aria-hidden="true">/</span><button type="button" onClick={() => p.onOpenFolder!(file.folder!)} className="text-black/52 dark:text-white/52 hover:text-black dark:hover:text-white">{file.folder}</button></>}
          <span className="text-black/52 dark:text-white/52" aria-hidden="true">/</span>
          <strong className="font-medium truncate" aria-current="page">{p.fileName}</strong>
        </nav>
        <div className="flex-1" />
        {p.canEdit && (
          <PulseHeart icon="star" liked={!!file.starred} showCount={false} size={18}
            likedColor="#bba9e5" disabled={p.saving} onChange={p.onStar} label={file.starred ? 'Remove star' : 'Star file'} />
        )}
        <button type="button" onClick={p.onShare ?? p.onCopyLink} className={`${ib} !w-auto px-[18px] gap-2.5 text-[14px]`}><LinkIcon size={16} /> {p.onShare ? 'Share' : 'Copy link'}</button>
      </header>

      <section className="flex flex-col lg:flex-row gap-8 items-start">
        <div
          ref={boxRef}
          tabIndex={0}
          onKeyDown={onKey}
          aria-label={`Video player, ${p.fileName}`}
          className="group relative w-full lg:flex-[1.45] min-w-0 h-[300px] sm:h-[420px] rounded-[26px] overflow-hidden border border-black/10 dark:border-white/10 bg-[radial-gradient(90%_80%_at_72%_30%,rgba(234,231,255,.9)_0%,rgba(140,130,210,.4)_9%,#1e1c2c_32%,#060609_70%)] [&:fullscreen]:rounded-none"
        >
          <video
            ref={vRef}
            src={activeSrc}
            preload="metadata"
            playsInline
            onClick={toggle}
            onPlay={(e) => { setPlaying(true); checkFrames(e.currentTarget); }}
            onPause={() => setPlaying(false)}
            onWaiting={() => setWaiting(true)}
            onPlaying={() => setWaiting(false)}
            onTimeUpdate={(e) => setCur(engine.timeOffset + e.currentTarget.currentTime)}
            onProgress={(e) => { const b = e.currentTarget.buffered; if (b.length) setBuffered(engine.timeOffset + b.end(b.length - 1)); }}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (Number.isFinite(v.duration)) setDur((d) => (engine.converted ? d || v.duration : v.duration));
              if (!v.videoWidth) { pictureFails(); return; }
              setDims({ w: v.videoWidth, h: v.videoHeight });
              if (resumeRef.current) { resumeRef.current = false; void v.play().catch(() => {}); }
            }}
            // Containers/codecs the browser can't open at all (AVI, WMV, some MKV) go to the live converter too.
            onError={() => pictureFails()}
            className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-300 ${dims ? 'opacity-100 bg-black' : 'opacity-0'}`}
          />
          {(quality || ext) && (
            <span className="absolute right-4 top-4 flex gap-1.5 text-[12px] text-white pointer-events-none">
              {engine.converted && <span title="Converted on the fly so this browser can play it. Download keeps the original." className="px-2 py-1 rounded-lg bg-black/50 border border-white/20">Converted</span>}
              {quality && <span className="px-2 py-1 rounded-lg bg-black/50 border border-white/20">{quality}</span>}
              <span className="px-2 py-1 rounded-lg bg-black/50 border border-white/20">{ext}</span>
            </span>
          )}
          {unplayable && (
            <div role="status" className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-3 bg-black/55 px-6 text-center text-white">
              <p className="max-w-[440px] text-[15px] leading-relaxed text-white/85">This video can’t play in the browser. Download it to watch, or open the link on your phone.</p>
              <button type="button" onClick={p.onDownload} className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-[14px] font-semibold text-black"><Download size={16} /> Download</button>
            </div>
          )}
          {engine.converted && waiting && !unplayable && (
            <div role="status" className="pointer-events-none absolute left-4 top-4 z-[3] flex items-center gap-2 rounded-xl border border-white/15 bg-black/60 px-3 py-2 text-[12.5px] text-white backdrop-blur">
              <span className="size-3.5 animate-spin rounded-full border-2 border-white/25 border-t-white" aria-hidden="true" />
              {engine.picture === 'h264' ? 'Converting this video for your browser…' : 'Converting audio…'}{cur > 1 ? ` starting at ${fmt(cur)}` : ''}
            </div>
          )}
          {engine.notice && (
            <div role="status" className="absolute left-4 right-4 top-4 z-[4] flex items-start gap-2.5 rounded-xl border border-white/15 bg-[rgba(12,12,16,.75)] px-3 py-2.5 text-[12.5px] text-white backdrop-blur">
              <span className="flex-1"><b className="font-medium">This audio can’t play in your browser.</b> It’s {codecLabel(engine.notice)}. VoidBox is playing a converted stereo track.</span>
              <button type="button" className="h-7 flex-none rounded-lg border border-white/25 px-2.5 font-medium" onClick={() => { resumeRef.current = !vRef.current?.paused; engine.useOriginalAudio(absTime()); }}>Use original</button>
              <button type="button" aria-label="Dismiss" className="h-7 w-7 flex-none rounded-lg grid place-items-center text-white/70 hover:text-white" onClick={engine.dismissNotice}><X size={14} /></button>
            </div>
          )}
          <SubtitleOverlay cues={engine.cues} time={cur} />
          {menuOpen && <PlayerMenu engine={{ ...engine, pickAudio: (n, at) => { resumeRef.current = !vRef.current?.paused; engine.pickAudio(n, at); } }}
            rate={rate} onRate={(r) => { setRate(r); if (vRef.current) vRef.current.playbackRate = r; }} onClose={() => setMenuOpen(false)} getTime={absTime} />}
          <AnimatePresence>
            {!playing && !unplayable && (
              <motion.button
                type="button"
                aria-label="Play"
                onClick={toggle}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.08 }}
                transition={{ type: 'spring', stiffness: 170, damping: 20 }}
                className="absolute left-1/2 top-[45%] -translate-x-1/2 -translate-y-1/2 w-[76px] h-[76px] rounded-full border border-white/35 bg-white/[0.14] backdrop-blur-[14px] flex items-center justify-center text-white hover:bg-white/[0.22]"
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
              </motion.button>
            )}
          </AnimatePresence>
          <div className={`absolute inset-x-0 bottom-0 px-5 py-4 flex items-center gap-4 text-[13.5px] text-white vb-liquid-host vb-video-glass transition-opacity duration-300 ${playing ? 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100' : 'opacity-100'}`}>
            <LiquidGlass radius={14} />
            <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className="w-7 h-7 flex items-center justify-center">
              {playing
                ? <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
                : <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>}
            </button>
            <span className="tabular whitespace-nowrap">{fmt(cur)} / {fmt(totalDur)}</span>
            <div className="relative flex-1 h-4 flex items-center">
              <div className="absolute inset-x-0 h-1 rounded-full bg-white/20" />
              <div className="absolute left-0 h-1 rounded-full bg-white/30" style={{ width: `${totalDur ? Math.min(100, (buffered / totalDur) * 100) : 0}%` }} />
              <div className="absolute left-0 h-1 rounded-full bg-white/60" style={{ width: `${pct}%` }} />
              <span className="absolute w-3 h-3 -ml-1.5 rounded-full bg-white shadow pointer-events-none" style={{ left: `${pct}%` }} />
              <input type="range" min={0} max={totalDur || 0} step={0.1} value={Math.min(cur, totalDur || cur)} onChange={(e) => seek(Number(e.target.value))}
                aria-label="Seek" aria-valuetext={`${fmt(cur)} of ${fmt(totalDur)}`} className="absolute inset-0 w-full opacity-0 cursor-pointer" />
            </div>
            <button type="button" aria-label={`Playback speed ${rate}x`} onClick={() => {
              const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
              setRate(next); if (vRef.current) vRef.current.playbackRate = next;
            }} className="tabular min-w-[34px]">{rate}x</button>
            <button type="button" onClick={engine.toggleSubs} aria-label={engine.subs.kind === 'off' ? 'Turn subtitles on (C)' : 'Turn subtitles off (C)'} aria-pressed={engine.subs.kind !== 'off'}
              className={`relative w-8 h-8 rounded-[9px] flex items-center justify-center ${engine.subs.kind !== 'off' ? 'bg-white/[0.18]' : ''}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10.5 10.2a2.2 2.2 0 100 3.6M17 10.2a2.2 2.2 0 100 3.6" /></svg>
              {engine.subs.kind !== 'off' && <span className="absolute right-[3px] top-[4px] h-1.5 w-1.5 rounded-full bg-[#cfc9ff]" aria-hidden="true" />}
            </button>
            <button type="button" data-player-gear onClick={() => setMenuOpen((o) => !o)} aria-label="Playback settings" aria-haspopup="dialog" aria-expanded={menuOpen}
              className={`w-8 h-8 rounded-[9px] flex items-center justify-center ${menuOpen ? 'bg-white/[0.18]' : ''}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /></svg>
            </button>
            <button type="button" onClick={fullscreen} aria-label="Full screen" className="w-7 h-7 flex items-center justify-center">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
            </button>
          </div>
        </div>

        <div className="w-full lg:flex-1 min-w-0 flex flex-col gap-[18px] lg:pt-2.5">
          <h1 className="font-serif font-normal text-[34px] xl:text-[42px] leading-[1.08] tracking-[-0.02em] [overflow-wrap:anywhere]">{p.fileName}</h1>
          <span className="text-[14.5px] text-black/52 dark:text-white/52 flex flex-wrap gap-3.5 tabular">
            {ext}<span aria-hidden="true">·</span>{p.sizeText}<span aria-hidden="true">·</span>{p.addedText}
          </span>
          {file.notes && <p className="text-[15px] leading-[1.55] text-black/75 dark:text-white/75 whitespace-pre-wrap break-words">Your note: {file.notes}</p>}
          {p.canEdit && (
            <div className="flex flex-wrap gap-2">
              {tags.map((t) => (
                <IconAction key={t} type="button" disabled={p.saving} onClick={() => p.onTags(tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`}
                  className="h-8 px-3.5 rounded-full border border-black/14 dark:border-white/14 text-[13.5px] inline-flex items-center gap-1.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">{t}<X size={11} className="opacity-50" /></IconAction>
              ))}
              {addingTag ? (
                <input autoFocus value={tagDraft} maxLength={60} onChange={(e) => setTagDraft(e.target.value)} onBlur={addTag}
                  onKeyDown={(e) => { if (e.key === 'Enter') addTag(); if (e.key === 'Escape') { setTagDraft(''); setAddingTag(false); } }}
                  aria-label="New tag" className="h-8 w-28 px-3 rounded-full border border-dashed border-black/25 dark:border-white/25 bg-transparent text-[13.5px]" />
              ) : (
                <IconAction type="button" onClick={() => setAddingTag(true)} aria-label="Add tag" className="w-8 h-8 rounded-full border border-dashed border-black/25 dark:border-white/25 flex items-center justify-center"><Plus size={14} /></IconAction>
              )}
            </div>
          )}
          <div className="flex gap-2.5 mt-1.5">
            <button type="button" onClick={() => { boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); toggle(); }}
              className="h-[50px] px-[26px] rounded-2xl flex items-center gap-2.5 bg-black text-white dark:bg-white dark:text-black font-semibold text-[15px]">
              {playing
                ? <><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>Pause</>
                : <><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>Play</>}
            </button>
            <button type="button" onClick={p.onDownload} disabled={p.downloading} className={`${ib} !w-auto !h-[50px] px-5 gap-2.5 text-[15px] disabled:opacity-60`}>
              <Download size={17} /> {p.downloading ? (p.downloadProgress > 0 ? `${p.downloadProgress}%` : 'Starting…') : 'Download'}
            </button>
            <div className="relative" data-media-more>
              <button type="button" onClick={() => setMoreOpen((v) => !v)} aria-label="More actions" aria-haspopup="menu" aria-expanded={moreOpen} className={`${ib} !w-[50px] !h-[50px] tracking-[1px]`}>•••</button>
              <AnimatePresence>
                {moreOpen && (
                  <motion.div role="menu" initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}
                    className="absolute right-0 top-[58px] z-30 w-56 rounded-2xl vb-liquid-host p-1.5 text-[13.5px]">
                    <LiquidGlass radius={16} strong />
                    <button role="menuitem" type="button" onClick={() => { setMoreOpen(false); p.onShowQR(); }} className="w-full flex items-center gap-2 px-3 h-9 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"><QrCode size={15} /> QR code</button>
                    <button role="menuitem" type="button" onClick={() => { setMoreOpen(false); p.onCopyLink(); }} className="w-full flex items-center gap-2 px-3 h-9 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"><Copy size={15} /> Copy link</button>
                    {p.moreMenu}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </section>

      <nav aria-label="Sections" role="tablist" className="flex gap-[30px] border-b border-black/[0.08] dark:border-white/[0.08] text-[15px]">
        {([['details', 'Details'], ['notes', `Notes (${file.notes ? 1 : 0})`], ['sharing', 'Sharing']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`relative py-3 px-0.5 ${tab === id ? 'text-black dark:text-white' : 'text-black/52 dark:text-white/52 hover:text-black dark:hover:text-white'}`}>
            {label}
            {tab === id && <motion.span layoutId="vb-media-tab" className="absolute inset-x-0 -bottom-px h-0.5 bg-black dark:bg-white" transition={{ type: 'spring', stiffness: 170, damping: 20 }} />}
          </button>
        ))}
      </nav>

      {tab === 'details' && (
        <section className="grid gap-9 md:grid-cols-[340px_minmax(0,1fr)]">
          <div>
            <strong className="font-medium text-[16px]">Media info</strong>
            <dl className="mt-2.5">
              {([
                ['Type', `Video (${ext})`],
                ['Size', p.sizeText],
                ['Resolution', dims ? `${dims.w} × ${dims.h}` : '—'],
                ['Duration', dur ? fmt(dur) : '—'],
                ['Stored', p.isSecure ? 'Secure, your Telegram' : 'Standard, VoidBox’s channel'],
                ['Expires', p.expiresText],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="grid grid-cols-[110px_1fr] py-2 text-[14.5px]">
                  <dt className="text-black/52 dark:text-white/52">{k}</dt>
                  <dd className="flex items-center gap-2.5 min-w-0">{v}
                    {k === 'Expires' && p.onChangeExpiry && <button type="button" onClick={p.onChangeExpiry} className="text-[13.5px] text-[#8f86e6] dark:text-[#cfc9ff] hover:underline">Change</button>}
                  </dd>
                </div>
              ))}
            </dl>
            {p.expiryEditor}
          </div>
          <div className="flex flex-col gap-3.5">
            <strong className="font-medium text-[16px]">Jump to</strong>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(jumpTimes.length ? jumpTimes : [0, 0, 0, 0]).map((t, i) => (
                <button key={i} type="button" disabled={!dur} onClick={() => seek(t, true)} aria-label={`Play from ${fmt(t)}`}
                  className={`relative h-[112px] rounded-[14px] overflow-hidden border transition-colors ${i === activeJump && dur ? 'border-[1.5px] border-black dark:border-white' : 'border-black/10 dark:border-white/10 hover:border-black/30 dark:hover:border-white/30'} bg-[radial-gradient(70%_90%_at_70%_30%,rgba(234,231,255,.55),#15131e_45%,#060609)]`}>
                  {frames[i] && <img src={frames[i]!} alt="" className="absolute inset-0 w-full h-full object-cover" />}
                  <span className="absolute right-2 bottom-2 text-[11.5px] px-[7px] py-0.5 rounded-md bg-black/60 text-white tabular">{dur ? fmt(t) : '--:--'}</span>
                </button>
              ))}
            </div>
            {file.notes && (
              <div className={`${panel} px-4 py-3.5 flex items-center gap-3.5`}>
                <FileText size={18} />
                <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <strong className="font-medium text-[14.5px]">Your note</strong>
                  <span className="text-[13px] text-black/52 dark:text-white/52 line-clamp-2">{file.notes}</span>
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      {tab === 'notes' && (
        <section className="max-w-[640px]">
          {file.notes
            ? <p className="text-[15px] leading-[1.6] text-black/80 dark:text-white/80 whitespace-pre-wrap break-words">{file.notes}</p>
            : <p className="text-[15px] text-black/52 dark:text-white/52">No note on this drop. Notes are added when you upload.</p>}
        </section>
      )}

      {tab === 'sharing' && (
        <section className="max-w-[560px] flex flex-col gap-3">
          <div className="h-12 rounded-[15px] border border-black/[0.09] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.04] flex items-center gap-2.5 pl-3.5 pr-1.5 text-[14px]">
            <LinkIcon size={16} className="flex-none text-black/55 dark:text-white/55" />
            <span className="flex-1 min-w-0 truncate" title={p.shareUrl}>{p.shareUrl.replace(/^https?:\/\//, '')}</span>
            <button type="button" onClick={p.onCopyLink} className="h-9 px-3.5 rounded-[11px] bg-black text-white dark:bg-white dark:text-black text-[13px] font-semibold">Copy</button>
          </div>
          {p.accessLine}
          <span className="flex flex-wrap gap-2">
            {p.onShare && <button type="button" onClick={p.onShare} className={`${ib} !w-auto px-4 gap-2 text-[14px]`}><LinkIcon size={16} /> Manage access</button>}
            <button type="button" onClick={p.onShowQR} className={`${ib} !w-auto px-4 gap-2 text-[14px]`}><QrCode size={16} /> Show QR code</button>
          </span>
        </section>
      )}
    </div>
  );
};

export default MediaPreview;
