// Player "Stats for nerds" overlay (docs/media-mockups section 7). Turns amber when the picture
// is struggling: frames dropping or the buffer running dry while playing.
import React, { useEffect, useState } from 'react';
import type { FileItem } from '../types';
import { codecLabel, channelsLabel } from './MediaBits';

interface Snap { w: number; h: number; dropped: number; total: number; ahead: number; t: number; d: number; rate: number }

export default function StatsForNerds({ video, file, converted, offset, onClose }: {
  video: HTMLVideoElement | null; file: FileItem; converted: boolean; offset: number; onClose: () => void;
}) {
  const [s, setS] = useState<Snap | null>(null);
  useEffect(() => {
    const tick = () => {
      const v = video; if (!v) return;
      const q = (v as HTMLVideoElement & { getVideoPlaybackQuality?: () => VideoPlaybackQuality }).getVideoPlaybackQuality?.();
      let ahead = 0;
      for (let n = 0; n < v.buffered.length; n++) if (v.buffered.start(n) <= v.currentTime + 0.1 && v.buffered.end(n) >= v.currentTime) ahead = v.buffered.end(n) - v.currentTime;
      setS({ w: v.videoWidth, h: v.videoHeight, dropped: q?.droppedVideoFrames ?? 0, total: q?.totalVideoFrames ?? 0, ahead, t: offset + v.currentTime, d: v.duration, rate: v.playbackRate });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [video, offset]);
  if (!s) return null;
  const m = file.media;
  const dropPct = s.total ? (s.dropped / s.total) * 100 : 0;
  const bad = (dropPct > 5 && s.total > 60) || (!!video && !video.paused && s.ahead < 2);
  const rows: [string, string][] = [
    ['Picture', `${s.w}×${s.h}${m?.fps ? ` @ ${m.fps}` : ''}${m?.hdr ? ' HDR' : ''}`],
    ['Codec', `${codecLabel(m?.vc) ?? '?'}${m?.ac ? ` / ${codecLabel(m.ac)} ${channelsLabel(m.ch) ?? ''}` : ''}`],
    ['Bitrate', m?.br ? `${(m.br / 1e6).toFixed(1)} Mbit/s` : '—'],
    ['Playback', converted ? 'Converted on the server' : 'Original file'],
    ['Frames', `${s.dropped} dropped of ${s.total} (${dropPct.toFixed(1)} %)`],
    ['Buffer', `${s.ahead.toFixed(1)} s ahead`],
    ['Speed', `${s.rate}x`],
  ];
  return (
    <div role="status" aria-label="Stats for nerds"
      className={`absolute left-3 top-3 z-[5] w-[280px] max-w-[calc(100%-24px)] rounded-xl border px-3 py-2.5 font-mono text-[11.5px] leading-[1.55] text-white backdrop-blur ${bad ? 'border-amber-400/60 bg-[rgba(40,26,4,.82)]' : 'border-white/15 bg-black/70'}`}>
      <div className="mb-1 flex items-center">
        <strong className={`font-sans text-[12px] font-semibold ${bad ? 'text-amber-300' : ''}`}>{bad ? 'Struggling' : 'Healthy'}</strong>
        <button type="button" onClick={onClose} aria-label="Close stats" className="ml-auto px-1 text-white/60 hover:text-white">×</button>
      </div>
      {rows.map(([k, v]) => <div key={k} className="flex gap-2"><span className="w-[70px] flex-none text-white/50">{k}</span><span className="min-w-0 truncate">{v}</span></div>)}
    </div>
  );
}
