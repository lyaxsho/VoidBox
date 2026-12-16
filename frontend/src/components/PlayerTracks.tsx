// Player audio tracks, subtitles and converted playback (docs/player-mockups).
// The browser plays a video directly whenever it can. When it can't — HEVC picture, Dolby/DTS sound,
// or a second audio language (browsers can't switch tracks) — the server streams a converted copy
// (/media/:slug/stream): picture copied or re-encoded live, chosen audio as stereo AAC, starting at `t`.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BASE_URL, getDownloadToken, authHeader } from '../lib/api';

export interface AudioTrack { n: number; codec: string; channels: number; language: string | null; title: string | null; playable: boolean; default: boolean }
export interface SubtitleTrack { n: number; codec: string; language: string | null; title: string | null; text: boolean; default: boolean }
export interface Tracks { duration: number; audio: AudioTrack[]; subtitles: SubtitleTrack[] }
export interface Cue { start: number; end: number; text: string }

const AUDIO_KEY = 'vb-player-audio';
const SUBS_KEY = 'vb-player-subs';

const CODEC_NAMES: Record<string, string> = {
  eac3: 'Dolby Digital Plus', ac3: 'Dolby Digital', dts: 'DTS', truehd: 'Dolby TrueHD', aac: 'AAC', mp3: 'MP3',
  opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC', pcm_s16le: 'PCM', alac: 'ALAC',
};
const layout = (ch: number) => (ch >= 8 ? '7.1' : ch === 6 ? '5.1' : ch === 2 ? 'stereo' : ch === 1 ? 'mono' : ch ? `${ch} ch` : '');
export const codecLabel = (t: AudioTrack) => [CODEC_NAMES[t.codec] || t.codec.toUpperCase(), layout(t.channels)].filter(Boolean).join(' ');

let languageNames: Intl.DisplayNames | null = null;
try { languageNames = new Intl.DisplayNames(['en'], { type: 'language' }); } catch { /* old browser */ }
export function trackName(t: { language: string | null; title: string | null; n: number }, kind: string): string {
  if (t.language) {
    try { const name = languageNames?.of(t.language); if (name && name !== t.language) return name; } catch { /* 3-letter code it can't name */ }
    const iso: Record<string, string> = { hin: 'Hindi', eng: 'English', spa: 'Spanish', fra: 'French', fre: 'French', ger: 'German', deu: 'German', jpn: 'Japanese', kor: 'Korean', tam: 'Tamil', tel: 'Telugu', ita: 'Italian', por: 'Portuguese', rus: 'Russian', ara: 'Arabic', chi: 'Chinese', zho: 'Chinese' };
    if (iso[t.language]) return iso[t.language];
    return t.language.toUpperCase();
  }
  return t.title || `${kind} ${t.n + 1}`;
}

/** WebVTT or SRT text → cues (times in seconds). Tags like <i> are stripped. */
export function parseCues(text: string): Cue[] {
  const time = (s: string) => {
    const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(s);
    return m ? (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000 : NaN;
  };
  const cues: Cue[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->');
    const start = time(a);
    const end = time(b);
    const body = lines.slice(at + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
    if (Number.isFinite(start) && Number.isFinite(end) && body) cues.push({ start, end, text: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

export type SubChoice = { kind: 'off' } | { kind: 'track'; n: number } | { kind: 'file'; name: string };

export function usePlayerEngine(slug: string, nativeSrc: string) {
  const [tracks, setTracks] = useState<Tracks | null>(null);
  /** 'h264' once the browser shows it can't decode the picture (HEVC and friends). */
  const [picture, setPicture] = useState<'native' | 'h264'>('native');
  /** Chosen audio track; null = whatever the browser plays natively. */
  const [audio, setAudio] = useState<number | null>(null);
  const [keepOriginal, setKeepOriginal] = useState(false);
  const [notice, setNotice] = useState<AudioTrack | null>(null);
  const [offset, setOffset] = useState(0);
  const [subs, setSubs] = useState<SubChoice>({ kind: 'off' });
  const [lastSubs, setLastSubs] = useState<SubChoice | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [subProgress, setSubProgress] = useState<{ n: number; progress: number } | null>(null);
  const [subError, setSubError] = useState<string | null>(null);

  useEffect(() => {
    setTracks(null); setPicture('native'); setAudio(null); setKeepOriginal(false); setNotice(null); setOffset(0);
    setSubs({ kind: 'off' }); setCues([]); setSubProgress(null); setSubError(null);
    let live = true;
    fetch(`${BASE_URL}/media/${encodeURIComponent(slug)}/tracks`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : null))
      .then((t: Tracks | null) => {
        if (!live || !t) return;
        setTracks(t);
        // Audio: the remembered language if this file has it, else the default; convert if unplayable.
        const lang = localStorage.getItem(AUDIO_KEY);
        const preferred = t.audio.find((a) => lang && a.language === lang) ?? t.audio.find((a) => a.default) ?? t.audio[0];
        const natural = t.audio.find((a) => a.default) ?? t.audio[0];
        if (preferred && (!preferred.playable || preferred.n !== natural?.n)) setAudio(preferred.n);
        if (preferred && !preferred.playable) setNotice(preferred);
        // Subtitles: only when the viewer turned them on before, in a language this file has.
        const subLang = localStorage.getItem(SUBS_KEY);
        const sub = subLang && subLang !== 'off' ? t.subtitles.find((s) => s.text && s.language === subLang) : undefined;
        if (sub) setSubs({ kind: 'track', n: sub.n });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [slug]);

  const natural = tracks ? (tracks.audio.find((a) => a.default) ?? tracks.audio[0]) : undefined;
  const chosen = tracks && audio !== null ? tracks.audio.find((a) => a.n === audio) : undefined;
  const needsAudio = !keepOriginal && !!chosen && (!chosen.playable || chosen.n !== natural?.n);
  const converted = picture === 'h264' || needsAudio;

  const src = useMemo(() => {
    if (!converted) return nativeSrc;
    const q = new URLSearchParams();
    if (needsAudio && chosen) q.set('audio', String(chosen.n));
    if (offset > 0) q.set('t', offset.toFixed(2));
    if (picture === 'h264') q.set('video', 'h264');
    const dl = getDownloadToken();
    if (dl) q.set('token', dl);
    return `${BASE_URL}/media/${encodeURIComponent(slug)}/stream?${q}`;
  }, [converted, nativeSrc, needsAudio, chosen, offset, picture, slug]);

  /** In converted mode the stream starts at `offset`; native video times are absolute. */
  const timeOffset = converted ? offset : 0;

  const pickAudio = useCallback((n: number, at: number) => {
    const track = tracks?.audio.find((a) => a.n === n);
    if (track?.language) localStorage.setItem(AUDIO_KEY, track.language);
    setKeepOriginal(false); setNotice(null); setOffset(at); setAudio(n);
  }, [tracks]);

  const useOriginalAudio = useCallback((at: number) => { setKeepOriginal(true); setNotice(null); setOffset(at); }, []);
  const fallbackPicture = useCallback((at: number) => { setOffset(at); setPicture('h264'); }, []);
  const restartAt = useCallback((t: number) => setOffset(Math.max(0, t)), []);

  // Subtitles: fetch the chosen embedded track (the server may need a moment to read the file).
  const fileCues = useRef<Cue[]>([]);
  useEffect(() => {
    setSubError(null);
    if (subs.kind === 'off') { setCues([]); setSubProgress(null); return; }
    if (subs.kind === 'file') { setCues(fileCues.current); return; }
    let live = true;
    let timer = 0;
    const n = subs.n;
    const load = async () => {
      try {
        const res = await fetch(`${BASE_URL}/media/${encodeURIComponent(slug)}/subtitles/${n}`, { headers: authHeader() });
        if (!live) return;
        if (res.status === 202) {
          const job = await res.json();
          if (job.status === 'failed') { setSubProgress(null); setSubError('Couldn’t read these subtitles.'); return; }
          setSubProgress({ n, progress: job.progress || 0 });
          timer = window.setTimeout(load, 1500);
          return;
        }
        if (!res.ok) { setSubProgress(null); setSubError('These subtitles can’t be shown.'); return; }
        setCues(parseCues(await res.text()));
        setSubProgress(null);
      } catch {
        if (live) { setSubProgress(null); setSubError('Couldn’t load subtitles.'); }
      }
    };
    setCues([]);
    void load();
    return () => { live = false; clearTimeout(timer); };
  }, [subs, slug]);

  const chooseSubs = useCallback((choice: SubChoice) => {
    setSubs(choice);
    if (choice.kind !== 'off') setLastSubs(choice);
    const lang = choice.kind === 'track' ? tracks?.subtitles.find((s) => s.n === choice.n)?.language : null;
    localStorage.setItem(SUBS_KEY, choice.kind === 'off' ? 'off' : lang || 'off');
  }, [tracks]);

  const addSubtitleFile = useCallback(async (file: File) => {
    const parsed = parseCues(await file.text());
    if (!parsed.length) { setSubError('That file has no subtitles we can read (.srt or .vtt).'); return; }
    fileCues.current = parsed;
    const choice: SubChoice = { kind: 'file', name: file.name };
    setSubs(choice); setLastSubs(choice); setCues(parsed);
  }, []);

  const toggleSubs = useCallback(() => {
    if (subs.kind !== 'off') return chooseSubs({ kind: 'off' });
    const first = tracks?.subtitles.find((s) => s.text);
    const next = lastSubs ?? (first ? { kind: 'track', n: first.n } as SubChoice : null);
    if (next) chooseSubs(next);
  }, [subs, lastSubs, tracks, chooseSubs]);

  return {
    tracks, src, converted, timeOffset, picture, audio: needsAudio && chosen ? chosen.n : natural?.n ?? null,
    keepOriginal, notice, dismissNotice: () => setNotice(null),
    pickAudio, useOriginalAudio, fallbackPicture, restartAt,
    subs, cues, subProgress, subError, chooseSubs, addSubtitleFile, toggleSubs,
    /** Something for CC to turn on: a text track in the file or a subtitle file picked before. */
    hasSubs: Boolean(lastSubs || tracks?.subtitles.some((s) => s.text)),
  };
}

export function SubtitleOverlay({ cues, time }: { cues: Cue[]; time: number }) {
  const cue = cues.find((c) => time >= c.start && time <= c.end);
  if (!cue) return null;
  return (
    <div aria-live="off" className="pointer-events-none absolute inset-x-0 bottom-[86px] z-[3] flex justify-center px-6">
      <span className="max-w-[86%] whitespace-pre-line rounded-lg bg-black/65 px-3 py-1.5 text-center text-[15px] font-medium leading-snug text-white sm:text-[17px]">{cue.text}</span>
    </div>
  );
}

const RATES_ALL = [0.75, 1, 1.25, 1.5, 2];

export function PlayerMenu({ engine, rate, onRate, onClose, getTime, focus, stats, onStats }: {
  stats?: boolean;
  onStats?: (on: boolean) => void;
  engine: ReturnType<typeof usePlayerEngine>;
  rate: number;
  onRate: (r: number) => void;
  onClose: () => void;
  getTime: () => number;
  /** 'subs': opened from CC with no subtitles, so jump to "Add subtitle file…". */
  focus?: 'subs' | null;
}) {
  const { tracks } = engine;
  const fileInput = useRef<HTMLInputElement>(null);
  const addSubs = useRef<HTMLButtonElement>(null);
  const [speedOpen, setSpeedOpen] = useState(false);
  useEffect(() => {
    if (focus !== 'subs' || !addSubs.current) return;
    addSubs.current.scrollIntoView({ block: 'nearest' });
    addSubs.current.focus({ preventScroll: true });
  }, [focus]);
  const item = 'w-full flex items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-left text-[13.5px] hover:bg-white/[0.07] focus-visible:bg-white/[0.09]';
  const check = (on: boolean) => <span className="w-4 flex-none text-[#cfc9ff]" aria-hidden="true">{on ? '✓' : ''}</span>;
  const label = 'px-2.5 pt-2 pb-1 text-[11px] uppercase tracking-[0.12em] text-white/45';

  return (
    <div role="dialog" aria-label="Playback settings" data-player-menu
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      className="vb-player-menu absolute bottom-[78px] right-3 z-[6] w-[300px] max-h-[calc(100%-96px)] overflow-y-auto rounded-2xl max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:right-0 max-sm:z-[10050] max-sm:w-auto max-sm:max-h-[70dvh] max-sm:rounded-b-none max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))] border border-white/12 bg-[rgba(17,17,20,.94)] p-1.5 text-[#f2f2f2] shadow-[0_24px_60px_-20px_rgba(0,0,0,.8)] backdrop-blur-[16px]">
      {speedOpen ? (<>
        <button type="button" className={`${item} text-white/70`} onClick={() => setSpeedOpen(false)}>‹ Speed</button>
        {RATES_ALL.map((r) => (
          <button key={r} type="button" role="menuitemradio" aria-checked={rate === r} className={item} onClick={() => { onRate(r); setSpeedOpen(false); }}>{check(rate === r)}{r === 1 ? 'Normal' : `${r}x`}</button>
        ))}
      </>) : (<>
        {tracks && tracks.audio.length > 0 && (<>
          <div className={label}>Audio</div>
          {tracks.audio.map((a) => {
            const on = engine.audio === a.n;
            return (
              <button key={a.n} type="button" role="menuitemradio" aria-checked={on} className={item} onClick={() => engine.pickAudio(a.n, getTime())}>
                {check(on)}
                <span className="min-w-0 flex-1"><span className="block truncate">{trackName(a, 'Track')}{a.title && a.language ? ` · ${a.title}` : ''}</span><small className="block text-[11.5px] text-white/50">{codecLabel(a)}</small></span>
                {!a.playable && <span className="flex-none rounded-full border border-[#cfc9ff]/40 px-2 py-0.5 text-[11px] text-[#cfc9ff]">Converted · stereo</span>}
              </button>
            );
          })}
          {engine.keepOriginal && <p className="px-2.5 pb-1 text-[11.5px] text-white/50">Playing the original sound (may be silent in this browser).</p>}
          <div className="mx-1.5 my-1 h-px bg-white/[0.08]" />
        </>)}
        <div className={label}>Subtitles</div>
        <button type="button" role="menuitemradio" aria-checked={engine.subs.kind === 'off'} className={item} onClick={() => engine.chooseSubs({ kind: 'off' })}>{check(engine.subs.kind === 'off')}Off</button>
        {tracks?.subtitles.map((s) => {
          const on = engine.subs.kind === 'track' && engine.subs.n === s.n;
          const preparing = engine.subProgress?.n === s.n;
          return (
            <button key={s.n} type="button" role="menuitemradio" aria-checked={on} disabled={!s.text} className={`${item} disabled:opacity-45`} onClick={() => engine.chooseSubs({ kind: 'track', n: s.n })}>
              {check(on)}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{trackName(s, 'Subtitles')}</span>
                {(s.title && s.language) && !preparing && <small className="block text-[11.5px] text-white/50">{s.title}</small>}
                {!s.text && <small className="block text-[11.5px] text-white/50">Picture subtitles ({s.codec.toUpperCase()}) can’t be shown</small>}
                {preparing && <>
                  <small className="block text-[11.5px] text-white/50">Reading subtitles from the file… {Math.round((engine.subProgress!.progress) * 100)}%</small>
                  <span className="mt-1 block h-[3px] overflow-hidden rounded-full bg-white/15"><span className="block h-full bg-[#cfc9ff]" style={{ width: `${Math.max(4, engine.subProgress!.progress * 100)}%` }} /></span>
                </>}
              </span>
            </button>
          );
        })}
        {engine.subs.kind === 'file' && <div className={item}>{check(true)}<span className="truncate">{engine.subs.name}</span></div>}
        {focus === 'subs' && !engine.hasSubs && <p role="status" className="px-2.5 pb-1 text-[12px] text-white/60">No subtitles in this video. Add a .srt or .vtt file.</p>}
        <button ref={addSubs} type="button" className={item} onClick={() => fileInput.current?.click()}>
          {check(false)}<span><span className="block">Add subtitle file…</span><small className="block text-[11.5px] text-white/50">.srt or .vtt · stays in this browser</small></span>
        </button>
        <input ref={fileInput} type="file" accept=".srt,.vtt,text/vtt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void engine.addSubtitleFile(f); e.target.value = ''; }} />
        {engine.subError && <p role="alert" className="px-2.5 pb-1 text-[12px] text-[#ff8a80]">{engine.subError}</p>}
        <div className="mx-1.5 my-1 h-px bg-white/[0.08]" />
        <button type="button" className={item} onClick={() => setSpeedOpen(true)}>{check(false)}<span className="flex-1">Speed</span><span className="text-white/50">{rate === 1 ? 'Normal' : `${rate}x`} ›</span></button>
        {onStats && (
          <button type="button" role="menuitemcheckbox" aria-checked={!!stats} className={item} onClick={() => onStats(!stats)}>
            {check(false)}<span className="flex-1">Stats for nerds</span>
            <span aria-hidden="true" className={`relative h-[18px] w-[30px] flex-none rounded-full transition-colors ${stats ? 'bg-[#cfc9ff]' : 'bg-white/20'}`}><span className={`absolute top-[2px] size-[14px] rounded-full bg-white transition-all ${stats ? 'left-[14px]' : 'left-[2px]'}`} /></span>
          </button>
        )}
      </>)}
    </div>
  );
}
