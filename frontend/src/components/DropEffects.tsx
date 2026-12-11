import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import type { FileItem } from '../types';
import { getCachedPreviewUrl } from '../lib/previewCache';
import MorphSlider from './approved/MorphSlider/MorphSlider';

export function ImageBrowse({ files }: { files: FileItem[] }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<{ image: string; caption: string }[]>([]);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all(files.slice(0, 12).map(async file => ({
      image: file.thumbnail || await getCachedPreviewUrl(file.slug || file.id).catch(() => ''),
      caption: file.name,
    }))).then(next => { if (active) setItems(next.filter(item => item.image)); });
    return () => { active = false; };
  }, [open, files]);
  if (files.length < 2) return null;
  return <div className="hidden lg:block">
    <button type="button" className="vb-glass-pill px-4 py-2" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Close photo browser' : 'Browse photos'}
    </button>
    {open && <div className="my-4 h-[350px] overflow-auto rounded-2xl">
      {!items.length ? <p role="status">Loading available photos…</p> : reduce
        ? <div className="grid grid-cols-3 gap-3">{items.map(item => <img key={item.image} src={item.image} alt={item.caption} />)}</div>
        : <MorphSlider items={items} showControls showCaptions showIndicators autoplay={false} intensity={0.22} />}
    </div>}
  </div>;
}
