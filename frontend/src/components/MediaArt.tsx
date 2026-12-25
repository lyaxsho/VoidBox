import { useEffect, useRef, useState } from 'react';
import ArtPlaceholder from './ArtPlaceholder';
import { getCachedPreviewUrl, getVideoPoster } from '../lib/previewCache';
import { keepThumb } from '../lib/keepThumb';
import { isVideo } from '../lib/mediaList';
import type { FileItem } from '../types';

const DRAWN_MAX = 8 * 1024 * 1024;

/** The picture of a photo or video: the stored one, or one made when it comes near the screen. Fills its (relative) parent. */
export default function MediaArt({ file, iconSize = 24, className = '' }: { file: FileItem; iconSize?: number; className?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const video = isVideo(file), slug = file.slug || file.id, stored = file.thumbnail, small = (file.size || 0) <= DRAWN_MAX;
  const [made, setMade] = useState<string>();
  const [settled, setSettled] = useState(!!stored || (!video && !small));
  const [painted, setPainted] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const src = stored ?? made, shown = src === failed ? undefined : src;
  useEffect(() => {
    if (stored || !anchor.current) return;
    let live = true;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const job = video ? getVideoPoster(slug) : small ? getCachedPreviewUrl(slug) : Promise.resolve(undefined);
      void job.then((u) => { if (live && u) setMade(u); }).catch(() => {}).finally(() => { if (live) setSettled(true); });
    }, { rootMargin: '300px' });
    io.observe(anchor.current);
    return () => { live = false; io.disconnect(); };
  }, [slug, small, video, stored]);
  return (
    <span ref={anchor} className="absolute inset-0">
      {(!shown || painted !== shown) && <ArtPlaceholder file={file} waiting={!!shown || (!src && !settled)} size={iconSize} label={iconSize > 16} />}
      {shown && <img src={shown} alt="" loading="lazy" decoding="async" draggable={false} onLoad={() => { setPainted(shown); keepThumb(file, shown); }} onError={() => setFailed(shown)} className={`absolute inset-0 size-full object-cover ${className}`} />}
    </span>
  );
}
