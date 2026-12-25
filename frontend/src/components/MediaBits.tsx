// Phase 4 media pieces (docs/media-mockups sections 3-4): watch bars, quality/duration badges.
import type { FileItem, MediaMeta } from '../types';
import { usePlayback, leftLabel, fmtTime, type Pos } from '../lib/playback';

/** 4K / 1440p / 1080p / 720p / SD from the short side (portrait phones count too). */
export function qualityLabel(m?: MediaMeta): string | null {
  if (!m?.w || !m?.h) return null;
  const s = Math.min(m.w, m.h), l = Math.max(m.w, m.h);
  if (s >= 2000 || l >= 3800) return '4K';
  if (s >= 1400) return '1440p';
  if (s >= 1000 || l >= 1900) return '1080p';
  if (s >= 700 || l >= 1260) return '720p';
  return 'SD';
}

export const channelsLabel = (ch?: number) => (!ch ? null : ch === 1 ? 'Mono' : ch === 2 ? 'Stereo' : ch === 6 ? '5.1' : ch === 8 ? '7.1' : `${ch} ch`);

const CODEC: Record<string, string> = { hevc: 'HEVC', h264: 'H.264', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg4: 'MPEG-4', aac: 'AAC', eac3: 'E-AC-3', ac3: 'AC-3', dts: 'DTS', opus: 'Opus', mp3: 'MP3', flac: 'FLAC', truehd: 'TrueHD' };
export const codecLabel = (c?: string) => (c ? CODEC[c] || c.toUpperCase() : null);

/** Solid, not blurred: a page of videos has dozens of these, and each blur is redrawn on every scrolled frame. */
const chip = 'pointer-events-none rounded-md bg-black/[0.68] px-1.5 py-1 text-[11px] font-medium leading-none text-white tabular-nums vb-tile-chip';

/** Quality bottom-left, duration bottom-right (videos with metadata only). */
export function MediaBadges({ file, extra }: { file: FileItem; extra?: boolean }) {
  const m = file.media;
  if (!m || m.err || !file.mimetype?.startsWith('video/')) return null;
  const q = qualityLabel(m);
  return (
    <>
      {q && <span className={`absolute bottom-2 left-2 z-[4] ${chip}`}>{q}{m.hdr ? ' HDR' : ''}{extra && m.vc ? ` · ${codecLabel(m.vc)}` : ''}</span>}
      {m.dur ? <span className={`absolute bottom-2 right-2 z-[4] ${chip}`}>{fmtTime(m.dur)}</span> : null}
    </>
  );
}

/** 3 px lavender bar on the thumb bottom, or a "✓ Watched" chip once finished. */
export function WatchBar({ pos }: { pos?: Pos }) {
  if (!pos) return null;
  if (pos.f) return <span className={`absolute right-2 top-2 z-[4] ${chip}`}>✓ Watched</span>;
  if (!(pos.d > 0 && pos.p > 0)) return null;
  return (
    <span aria-label={leftLabel(pos)} className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-[3px] bg-white/20">
      <span className="block h-full bg-[#dcd8ff] shadow-[0_0_8px_#dcd8ff]" style={{ width: `${Math.min(100, (pos.p / pos.d) * 100)}%` }} />
    </span>
  );
}

/** Watch bar for one drop, from the shared playback store. */
export function DropWatchBar({ file }: { file: FileItem }) {
  const { positions } = usePlayback();
  if (!file.mimetype?.startsWith('video/')) return null;
  return <WatchBar pos={positions[file.slug || file.id]} />;
}

/** List view: 96 px meter + "41 min left" or "✓ Watched". */
export function WatchMeter({ file }: { file: FileItem }) {
  const { positions } = usePlayback();
  const pos = positions[file.slug || file.id];
  if (!pos || !file.mimetype?.startsWith('video/')) return null;
  if (pos.f) return <span className="text-[12px] text-black/55 dark:text-white/55">✓ Watched</span>;
  if (!(pos.d > 0 && pos.p > 0)) return null;
  return (
    <span className="inline-flex items-center gap-2 text-[12px] text-black/55 dark:text-white/55">
      <span className="h-[3px] w-[96px] rounded-full bg-black/10 dark:bg-white/15 overflow-hidden"><span className="block h-full bg-[#9b93e6] dark:bg-[#dcd8ff]" style={{ width: `${(pos.p / pos.d) * 100}%` }} /></span>
      {leftLabel(pos)}
    </span>
  );
}
