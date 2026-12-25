import StatsForNerds from './StatsForNerds';
import { LiquidGlass } from './VaultSurfaces';
import React, { useEffect, useRef, useState } from 'react';
import { getPosition, savePosition, fmtTime, refreshPlayback } from '../lib/playback';
import { codecLabel as mediaCodec, channelsLabel } from './MediaBits';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import type { FileItem } from '../types';
import { Download, X, FileText } from './icons';
import TagsEditor from './TagsEditor';
import type { KnownTag } from '../lib/tags';
import { PlayerMenu, SubtitleOverlay, codecLabel, usePlayerEngine } from './PlayerTracks';
import { InfoList, NotesPanel, SectionTabs, SharingPanel, panel, primaryBtn, secondaryBtn, useDismiss, type PreviewTab } from './PreviewChrome';

/** V2-PreviewMedia board: big player, details column, tabs, media info and jump-to frames.
 *  The page header (back, star, share) comes from FilePreviewPage, shared with every file type. */

interface Props {
  file: FileItem;
  src: string;
  fileName: string;
  /** Page title (the name, or the rename field). */
  title: React.ReactNode;
  mimetype?: string;
  size?: number;
  addedText: string;
  expiresText: string;
  shareUrl: string;
  isSecure: boolean;
  /** Who can open it (AccessLine). */
  accessLine: React.ReactNode;
  /** Owner only: opens the Share dialog. */
  onShare?: () => void;
  canEdit: boolean;
  saving: boolean;
  downloading: boolean;
  downloadProgress: number;
  knownTags: KnownTag[];
  onTags: (tags: string[]) => Promise<boolean>;
  onCopyLink: () => void;
  onShowQR: () => void;
  onDownload: () => void;
  onChangeExpiry?: () => void;
  /** Rendered under Media info while the expiry editor is open. */
  expiryEditor?: React.ReactNode;
  /** The ••• menu (MoreMenu) of the action row. */
  moreMenu: React.ReactNode;
  /** Extra Media info rows (downloads, folder). */
  extraRows?: { label: string; value: React.ReactNode }[];
  sizeText: string;
}

const fmt = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const RATES = [1, 1.25, 1.5, 2];
/** Controls hide this long after the last tap / mouse move while playing. */
const HIDE_MS = 2500;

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
  // Volume is remembered. (iPhones ignore volume from web pages; mute still works there.)
  const [volume, setVolume] = useState(() => { const v = Number(localStorage.getItem('vb-volume')); return Number.isFinite(v) && v > 0 && v <= 1 ? v : 1; });
  const [muted, setMuted] = useState(false);
  // Touch: a tap shows the controls for a few seconds; a double tap on either half skips 10 s.
  const [controlsShown, setControlsShown] = useState(true);
  const [skip, setSkip] = useState<{ side: -1 | 1; secs: number; key: number } | null>(null);
  const hideTimer = useRef(0);
  const tapRef = useRef<{ at: number; side: -1 | 1; timer: number } | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const slug = file.slug || file.id;
  // Audio tracks, subtitles and converted playback (PlayerTracks.tsx): plays natively when it can.
  const engine = usePlayerEngine(slug, p.src);
  const activeSrc = engine.src;
  const [menuOpen, setMenuOpen] = useState(false);
  const phoneSheet = usePhoneSheet(menuOpen);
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
  const gearRef = useRef<HTMLButtonElement>(null);
  /** Opens the settings menu at the Subtitles section (CC with nothing to show). */
  const [menuFocus, setMenuFocus] = useState<'subs' | null>(null);
  // pointerdown + composedPath: "Speed" re-renders the menu, so the clicked button is gone by the
  // time a click listener runs and closest() used to report an outside click.
  useDismiss(menuOpen, (reason) => { setMenuOpen(false); if (reason === 'escape') gearRef.current?.focus(); }, '[data-player-menu],[data-player-gear]');
  useEffect(() => { if (!menuOpen) setMenuFocus(null); }, [menuOpen]);
  const totalDur = engine.tracks?.duration || dur;
  const unplayable = failed;
  const [tab, setTab] = useState<PreviewTab>('details');
  const ext = (p.fileName.split('.').pop() || 'video').toUpperCase();
  const tags = file.tags ?? [];
  const jumpTimes = totalDur > 0 ? [0, 0.25, 0.5, 0.75].map((f) => f * totalDur) : [];
  // Jump-to stills need the original file (seekable); skip them while a converted stream plays.
  const frames = useFrames(p.src, engine.converted ? [] : jumpTimes);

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
  const applyVolume = (v: number, m: boolean) => {
    const el = vRef.current;
    if (el) { el.volume = v; el.muted = m; }
    setVolume(v); setMuted(m);
    if (v > 0) localStorage.setItem('vb-volume', String(v));
  };
  /** Mouse is over the control bar: keep it up (like YouTube). */
  const overBar = useRef(false);
  const controlsRef = useRef(true);
  controlsRef.current = controlsShown;
  const playingRef = useRef(false);
  playingRef.current = playing;
  // Resume (Phase 4, option A): jump to the saved spot once, with a "Start over" toast.
  const savedRef = useRef<number | null>(null);
  const resumedRef = useRef(false);
  const [resumeToast, setResumeToast] = useState<number | null>(null);
  const [stats, setStats] = useState(() => { try { return localStorage.getItem('vb-stats') === '1'; } catch { return false; } });
  const toggleStats = (on: boolean) => { setStats(on); try { localStorage.setItem('vb-stats', on ? '1' : '0'); } catch { /* ignore */ } };
  useEffect(() => {
    let live = true;
    resumedRef.current = false; savedRef.current = null;
    void getPosition(slug).then((r) => { if (live && r && !r.finished && r.position >= 5) { savedRef.current = r.position; if ((vRef.current?.readyState || 0) >= 1 && vRef.current?.videoWidth) tryResume(); } });
    return () => { live = false; };
  }, [slug]);
  const tryResume = () => {
    if (resumedRef.current || savedRef.current == null) return;
    resumedRef.current = true;
    const at = savedRef.current;
    seek(at);
    setResumeToast(at);
    window.setTimeout(() => setResumeToast((t) => (t === at ? null : t)), 6000);
  };
  // Save every 5 s while playing, on pause, and when the page goes away.
  const totalRef = useRef(0);
  totalRef.current = totalDur;
  useEffect(() => {
    if (!playing) { if (resumedRef.current || savedRef.current == null) savePosition(slug, absTime(), totalRef.current); return; }
    const id = window.setInterval(() => savePosition(slug, absTime(), totalRef.current), 5000);
    return () => window.clearInterval(id);
  }, [playing, slug]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const bye = () => { if (vRef.current && vRef.current.currentTime > 0) savePosition(slug, absTime(), totalRef.current, true); };
    window.addEventListener('pagehide', bye);
    return () => { window.removeEventListener('pagehide', bye); bye(); window.setTimeout(() => void refreshPlayback(), 400); };
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps
  const showControls = () => {
    setControlsShown(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { if (!overBar.current) setControlsShown(false); }, HIDE_MS);
  };
  const hideControls = () => { window.clearTimeout(hideTimer.current); setControlsShown(false); };
  /** CC: toggles subtitles, or opens Settings at Subtitles when the video has none. */
  const ccPress = () => {
    if (engine.subs.kind === 'off' && !engine.hasSubs) { setMenuFocus('subs'); setMenuOpen(true); showControls(); return; }
    engine.toggleSubs();
  };
  /** Play from a button that may disappear (big Play): keep keyboard focus on the player so Space works. */
  const togglePlayer = () => { boxRef.current?.focus({ preventScroll: true }); toggle(); };
  const lastPointerType = useRef('mouse');
  const onVideoPointerUp = (e: React.PointerEvent<HTMLVideoElement>) => {
    lastPointerType.current = e.pointerType;
    if (e.pointerType === 'mouse') { toggle(); return; }
    const rect = e.currentTarget.getBoundingClientRect();
    const side: -1 | 1 = e.clientX < rect.left + rect.width / 2 ? -1 : 1;
    const now = performance.now();
    const last = tapRef.current;
    if (last && now - last.at < 320 && last.side === side) {
      // Double tap (and every further quick tap): skip 10 s more, like YouTube.
      window.clearTimeout(last.timer);
      tapRef.current = { at: now, side, timer: 0 };
      seek(cur + side * 10);
      setSkip((prev) => ({ side, secs: prev && prev.side === side && now - prev.key < 900 ? prev.secs + 10 : 10, key: now }));
      return;
    }
    const timer = window.setTimeout(() => {
      tapRef.current = null;
      // A single tap toggles: shown -> hidden, hidden -> shown (read live, not from the tap's render).
      if (playingRef.current && controlsRef.current) hideControls(); else showControls();
    }, 320);
    tapRef.current = { at: now, side, timer };
  };
  useEffect(() => {
    if (!skip) return;
    const t = window.setTimeout(() => setSkip(null), 700);
    return () => window.clearTimeout(t);
  }, [skip]);
  useEffect(() => { if (playing) showControls(); else { window.clearTimeout(hideTimer.current); setControlsShown(true); } }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if ((e.target as HTMLElement).closest('[data-player-menu]')) return;
    if (e.key !== 'Escape' && e.key !== 'Tab') showControls();
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(cur + 5); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(cur - 5); }
    else if (e.key === 'f') fullscreen();
    else if (e.key === 'm') applyVolume(volume, !muted);
    else if (e.key === 'ArrowUp') { e.preventDefault(); applyVolume(Math.min(1, volume + 0.1), false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); applyVolume(Math.max(0, volume - 0.1), false); }
    else if (e.key === 'c') ccPress();
    else if (e.key === 'A' && engine.tracks && engine.tracks.audio.length > 1) {
      const list = engine.tracks.audio;
      const i = list.findIndex((a) => a.n === engine.audio);
      resumeRef.current = !vRef.current?.paused;
      engine.pickAudio(list[(i + 1) % list.length].n, absTime());
    }
  };
  const pct = totalDur ? Math.min(100, (cur / totalDur) * 100) : 0;
  const activeJump = jumpTimes.reduce((best, t, i) => (cur + 0.01 >= t ? i : best), 0);
  const quality = dims ? (dims.h >= 2100 ? '4K' : `${dims.h}p`) : null;

  const seekBar = (
    <div className="relative flex-1 h-4 flex items-center">
        <div className="absolute inset-x-0 h-1 rounded-full bg-white/20" />
        <div className="absolute left-0 h-1 rounded-full bg-white/30" style={{ width: `${totalDur ? Math.min(100, (buffered / totalDur) * 100) : 0}%` }} />
        <div className="absolute left-0 h-1 rounded-full bg-white/60" style={{ width: `${pct}%` }} />
        <span className="absolute w-3 h-3 -ml-1.5 rounded-full bg-white shadow pointer-events-none" style={{ left: `${pct}%` }} />
        <input type="range" min={0} max={totalDur || 0} step={0.1} value={Math.min(cur, totalDur || cur)} onChange={(e) => seek(Number(e.target.value))}
          aria-label="Seek" aria-valuetext={`${fmt(cur)} of ${fmt(totalDur)}`} className="absolute inset-0 w-full opacity-0 cursor-pointer" />
      </div>
  );

  return (
    <div className="max-w-[1280px] mx-auto flex flex-col gap-6">
      <section className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start">
        <div
          ref={boxRef}
          tabIndex={0}
          onKeyDown={onKey}
          // Desktop: controls come back on mouse move and hide 2.5 s after it stops (while playing).
          // (Pointer events, not mouse events: a tap fires a fake mousemove that would undo tap-to-hide.)
          onPointerMove={(e) => { if (e.pointerType === 'mouse') showControls(); }}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse' && playingRef.current && !menuOpen) hideControls(); }}
          aria-label={`Video player, ${p.fileName}`}
          className="group relative w-full lg:flex-[1.45] min-w-0 h-[300px] sm:h-[420px] rounded-[26px] overflow-hidden border border-black/10 dark:border-white/10 bg-[radial-gradient(90%_80%_at_72%_30%,rgba(234,231,255,.9)_0%,rgba(140,130,210,.4)_9%,#1e1c2c_32%,#060609_70%)] [&:fullscreen]:rounded-none"
        >
          <video
            ref={vRef}
            src={activeSrc}
            preload="metadata"
            playsInline
            onPointerUp={onVideoPointerUp}
            // dblclick carries no pointer type: use the last pointerup's, so a touch double tap only seeks.
            onDoubleClick={() => { if (lastPointerType.current !== 'touch') fullscreen(); }}
            onVolumeChange={(e) => { setMuted(e.currentTarget.muted); }}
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
              v.volume = volume; v.muted = muted;
              if (resumeRef.current) { resumeRef.current = false; void v.play().catch(() => {}); }
              if (!resumedRef.current && savedRef.current != null) tryResume();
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
          {stats && <StatsForNerds video={vRef.current} file={file} converted={engine.converted} offset={engine.timeOffset} onClose={() => toggleStats(false)} />}
          {resumeToast != null && (
            <div role="status" className="absolute left-1/2 top-4 z-[4] -translate-x-1/2 flex items-center gap-3 rounded-full border border-white/15 bg-[rgba(12,12,16,.75)] pl-4 pr-1.5 py-1.5 text-[12.5px] text-white backdrop-blur">
              <span>Resumed at {fmtTime(resumeToast)}</span>
              <button type="button" className="h-7 rounded-full bg-white px-3 font-semibold text-black" onClick={() => { setResumeToast(null); seek(0); }}>Start over</button>
            </div>
          )}
          {menuOpen && (() => {
            const menu = <PlayerMenu engine={{ ...engine, pickAudio: (n, at) => { resumeRef.current = !vRef.current?.paused; engine.pickAudio(n, at); } }}
              stats={stats} onStats={toggleStats} rate={rate} onRate={(r) => { setRate(r); if (vRef.current) vRef.current.playbackRate = r; }} onClose={() => { setMenuOpen(false); gearRef.current?.focus(); }} getTime={absTime} focus={menuFocus} />;
            // Phones show the menu as a bottom sheet. Inside the page it sat under the tab bar (the page is
            // its own stacking layer), so it goes to <body> instead, except in full screen where only the
            // player is visible.
            if (!phoneSheet || document.fullscreenElement) return menu;
            return createPortal(<>
              <div aria-hidden="true" className="fixed inset-0 z-[10049] bg-black/50" />
              {menu}
            </>, document.body);
          })()}
          <AnimatePresence>
            {!playing && !unplayable && (
              // The wrapper centres it; the spring animates scale, which would wipe a translate-based centring.
              <motion.div
                key="big-play"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.08 }}
                transition={{ type: 'spring', stiffness: 170, damping: 20 }}
                className="absolute inset-0 z-[2] flex items-center justify-center pointer-events-none"
              >
                <button
                  type="button"
                  aria-label="Play"
                  onClick={togglePlayer}
                  className="pointer-events-auto w-[60px] h-[60px] sm:w-[76px] sm:h-[76px] rounded-full max-sm:bg-black/55 max-sm:border-0 sm:border sm:border-white/35 sm:bg-white/[0.14] backdrop-blur-[14px] flex items-center justify-center text-white hover:bg-white/[0.22]"
                >
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="#fff" aria-hidden="true" className="ml-[3px]"><path d="M8 5v14l11-7z" /></svg>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
          {skip && (
            <span key={skip.key} aria-live="polite"
              className={`absolute top-1/2 -translate-y-1/2 ${skip.side < 0 ? 'left-[12%]' : 'right-[12%]'} pointer-events-none rounded-full bg-black/55 px-4 py-2 text-[14px] font-medium text-white tabular animate-[vb-skip_.7s_ease-out_forwards]`}>
              {skip.side < 0 ? `« ${skip.secs}s` : `${skip.secs}s »`}
            </span>
          )}
          <div className={`absolute inset-x-0 bottom-0 px-3 sm:px-5 pt-6 pb-2.5 sm:py-4 flex flex-col gap-1 sm:gap-0 text-[13px] sm:text-[13.5px] text-white vb-liquid-host vb-video-glass max-sm:bg-gradient-to-t max-sm:from-black/85 max-sm:via-black/50 max-sm:to-transparent transition-opacity duration-300 ${!playing || controlsShown || menuOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
            onPointerDown={showControls} onFocusCapture={showControls}
            onPointerEnter={(e) => { if (e.pointerType === 'mouse') overBar.current = true; }}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse') { overBar.current = false; if (playingRef.current) showControls(); } }}>
            {/* Phones: a dark scrim instead of the glass bar (the glass crowded the small player). */}
            <span className="hidden sm:contents"><LiquidGlass radius={14} /></span>
            <div className="sm:hidden h-5 flex items-center">{seekBar}</div>
            <div className="flex items-center gap-2 sm:gap-4">
            <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className="vb-hit-y w-7 h-7 flex items-center justify-center">
              {playing
                ? <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
                : <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>}
            </button>
            <span className="tabular whitespace-nowrap">{fmt(cur)} / {fmt(totalDur)}</span>
            <span className="hidden sm:flex flex-1 items-center">{seekBar}</span>
            <span className="flex-1 sm:hidden" />
            <span className="flex items-center gap-1.5">
              <button type="button" onClick={() => applyVolume(volume || 1, !muted && volume > 0 ? true : false)} aria-label={muted || volume === 0 ? 'Unmute (M)' : 'Mute (M)'} className="vb-hit-y w-7 h-7 flex items-center justify-center">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="#fff" />
                  {muted || volume === 0 ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <>{volume > 0.05 && <path d="M15.5 9.2a4 4 0 010 5.6" />}{volume > 0.5 && <path d="M18.2 6.6a7.6 7.6 0 010 10.8" />}</>}
                </svg>
              </button>
              <span className="relative w-14 sm:w-20 h-5 flex items-center max-[359px]:hidden">
                <span className="absolute inset-x-0 h-1 rounded-full bg-white/25" />
                <span className="absolute left-0 h-1 rounded-full bg-white/80" style={{ width: `${(muted ? 0 : volume) * 100}%` }} />
                <span className="absolute w-2.5 h-2.5 -ml-[5px] rounded-full bg-white pointer-events-none" style={{ left: `${(muted ? 0 : volume) * 100}%` }} />
                <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={(e) => { const v = Number(e.target.value); applyVolume(v, v === 0); }}
                  aria-label="Volume" aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`} className="absolute inset-0 w-full opacity-0 cursor-pointer" />
              </span>
            </span>
            <button type="button" aria-label={`Playback speed ${rate}x`} onClick={() => {
              const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
              setRate(next); if (vRef.current) vRef.current.playbackRate = next;
            }} className="tabular min-w-[34px] max-sm:hidden">{rate}x</button>
            <button type="button" onClick={ccPress} aria-label={engine.subs.kind !== 'off' ? 'Turn subtitles off (C)' : engine.hasSubs ? 'Turn subtitles on (C)' : 'Subtitles: none in this video, add a file (C)'} aria-pressed={engine.subs.kind !== 'off'}
              className={`vb-hit-y w-8 h-8 rounded-[9px] flex items-center justify-center ${engine.subs.kind !== 'off' ? 'bg-white/[0.18]' : ''}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10.5 10.2a2.2 2.2 0 100 3.6M17 10.2a2.2 2.2 0 100 3.6" /></svg>
              {engine.subs.kind !== 'off' && <span className="absolute right-[3px] top-[4px] h-1.5 w-1.5 rounded-full bg-[#cfc9ff]" aria-hidden="true" />}
            </button>
            <button type="button" ref={gearRef} data-player-gear onClick={() => setMenuOpen((o) => !o)} aria-label="Playback settings" aria-haspopup="dialog" aria-expanded={menuOpen}
              className={`vb-hit-y w-8 h-8 rounded-[9px] flex items-center justify-center ${menuOpen ? 'bg-white/[0.18]' : ''}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /></svg>
            </button>
            <button type="button" onClick={fullscreen} aria-label="Full screen" className="vb-hit-y w-7 h-7 flex items-center justify-center">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
            </button>
            </div>
          </div>
        </div>

        <div className="w-full lg:flex-1 min-w-0 flex flex-col gap-[18px] lg:pt-2.5">
          {p.title}
          <span className="text-[14.5px] text-black/52 dark:text-white/52 flex flex-wrap gap-x-3.5 gap-y-1 tabular">
            {ext}<span aria-hidden="true">·</span>{p.sizeText}<span aria-hidden="true">·</span>{p.addedText}
          </span>
          {file.notes && <p className="text-[15px] leading-[1.55] text-black/75 dark:text-white/75 whitespace-pre-wrap break-words">Your note: {file.notes}</p>}
          {p.canEdit && <TagsEditor tags={tags} known={p.knownTags} saving={p.saving} onTags={p.onTags} />}
          <div className="flex gap-2.5 mt-1.5 min-w-0">
            <button type="button" onClick={() => { boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); togglePlayer(); }}
              className={`${primaryBtn} max-sm:flex-1`}>
              {playing
                ? <><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>Pause</>
                : <><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>Play</>}
            </button>
            <button type="button" onClick={p.onDownload} disabled={p.downloading} className={`${secondaryBtn} max-sm:flex-1`}>
              <Download size={17} className="flex-none" /> <span className="truncate">{p.downloading ? (p.downloadProgress > 0 ? `${p.downloadProgress}%` : 'Starting…') : 'Download'}</span>
            </button>
            {p.moreMenu}
          </div>
        </div>
      </section>

      <SectionTabs tab={tab} onTab={setTab} notes={file.notes ? 1 : 0} />

      {tab === 'details' && (
        <section className="grid gap-9 md:grid-cols-[340px_minmax(0,1fr)]">
          <div className="min-w-0">
            <strong className="font-medium text-[16px]">Media info</strong>
            <InfoList rows={[
              { label: 'Type', value: `Video (${ext})` },
              { label: 'Size', value: p.sizeText },
              { label: 'Resolution', value: dims ? `${dims.w} × ${dims.h}` : '—' },
              { label: 'Duration', value: dur ? fmt(dur) : '—' },
              ...(file.media?.vc ? [{ label: 'Video', value: [mediaCodec(file.media.vc), file.media.hdr ? 'HDR' : 'SDR', file.media.fps ? `${file.media.fps} fps` : ''].filter(Boolean).join(' · ') }] : []),
              ...(file.media?.ac || engine.tracks?.audio[0] ? [{ label: 'Audio', value: [mediaCodec(file.media?.ac || engine.tracks?.audio[0]?.codec), channelsLabel(file.media?.ch || engine.tracks?.audio[0]?.channels)].filter(Boolean).join(' · ') }] : []),
              { label: 'Stored', value: p.isSecure ? 'Secure, your Telegram' : 'Standard, VoidBox’s channel' },
              { label: 'Deletes', value: p.expiresText, action: p.onChangeExpiry && <button type="button" onClick={p.onChangeExpiry} className="text-[13.5px] text-[#8f86e6] dark:text-[#cfc9ff] hover:underline">Change</button> },
              ...(p.extraRows ?? []),
            ]} />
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

      {tab === 'notes' && <NotesPanel notes={file.notes} />}

      {tab === 'sharing' && <SharingPanel shareUrl={p.shareUrl} onCopyLink={p.onCopyLink} accessLine={p.accessLine} onShare={p.onShare} onShowQR={p.onShowQR} />}
    </div>
  );
};

export default MediaPreview;

/** True on phone-width screens while `open`; also hides the floating tab bar (html.vb-sheet-open). */
function usePhoneSheet(open: boolean): boolean {
  const query = '(max-width: 639.98px)';
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => setPhone(mq.matches);
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    if (!open || !phone) return;
    document.documentElement.classList.add('vb-sheet-open');
    return () => document.documentElement.classList.remove('vb-sheet-open');
  }, [open, phone]);
  return phone;
}
