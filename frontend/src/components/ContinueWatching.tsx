// Dashboard "Continue watching" row (docs/media-mockups section 2): newest 8 unfinished videos.
import React, { useEffect, useState } from 'react';
import { BASE_URL, getDownloadToken } from '../lib/api';
import { usePlayback, hideFromContinue, leftLabel, type ContinueItem } from '../lib/playback';
import { getVideoPoster } from '../lib/previewCache';
import { MediaBadges, WatchBar } from './MediaBits';
import { X } from './icons';
import type { FileItem } from '../types';

function Thumb({ item }: { item: ContinueItem }) {
  const dl = getDownloadToken();
  const stored = item.has_thumbnail ? `${BASE_URL}/thumb/${encodeURIComponent(item.slug)}${dl ? `?token=${encodeURIComponent(dl)}` : ''}` : undefined;
  const [src, setSrc] = useState(stored);
  useEffect(() => {
    if (stored) return;
    let live = true;
    void getVideoPoster(item.slug).then((u) => { if (live && u) setSrc(u); });
    return () => { live = false; };
  }, [item.slug, stored]);
  return src ? <img src={src} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
    : <span className="absolute inset-0 bg-[radial-gradient(90%_80%_at_72%_30%,rgba(234,231,255,.5)_0%,#1e1c2c_40%,#060609_80%)]" />;
}

export default function ContinueWatching({ onOpenFile }: { onOpenFile: (f: FileItem) => void }) {
  const { cont } = usePlayback();
  const [undo, setUndo] = useState<{ name: string; run: () => void } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(t);
  }, [undo]);
  if (!cont.length && !undo) return null;
  return (
    <section className="flex flex-col gap-3.5" aria-label="Continue watching">
      <div className="flex items-baseline gap-3">
        <h2 className="font-medium text-[17px]">Continue watching</h2>
        {undo && (
          <span role="status" className="ml-auto flex items-center gap-2 text-[13px] text-black/60 dark:text-white/60">
            Removed “{undo.name}”
            <button type="button" className="font-semibold text-black dark:text-white underline underline-offset-2" onClick={() => { undo.run(); setUndo(null); }}>Undo</button>
          </span>
        )}
      </div>
      <div className="-mx-1 flex gap-4 overflow-x-auto px-1 pb-2 snap-x [scrollbar-width:thin]">
        {cont.map((item) => (
          <div key={item.slug} className="group relative w-[240px] flex-none snap-start">
            <button type="button" onClick={() => onOpenFile({ ...item, id: item.slug, uploadedAt: new Date(item.created_at || Date.now()) })}
              className="block w-full text-left rounded-[18px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              <span className="relative block aspect-video overflow-hidden rounded-[18px] border border-black/[0.08] dark:border-white/[0.09] bg-black">
                <Thumb item={item} />
                <MediaBadges file={item} />
                <WatchBar pos={{ p: item.position, d: item.duration, f: false }} />
              </span>
              <span className="mt-2 block truncate text-[14px] font-medium">{item.name}</span>
              <span className="block text-[12.5px] text-black/55 dark:text-white/55">{leftLabel(item)}</span>
            </button>
            <button type="button" aria-label={`Remove ${item.name} from Continue watching`}
              onClick={() => setUndo({ name: item.name, run: hideFromContinue(item.slug) })}
              className="absolute right-2 top-2 z-[6] grid size-7 place-items-center rounded-full bg-black/60 text-white opacity-100 sm:opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 backdrop-blur">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
