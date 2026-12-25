/** The picture on its file page: a press opens it large, and on a phone a swipe goes to the next file. */
import { lazy, Suspense, useRef, useState } from 'react';
import { ZoomIn } from './icons';
import type { FileItem } from '../types';
import './viewer.css';

const Lightbox = lazy(() => import('./Lightbox'));

export default function ZoomPhoto({ src, file, photos, dark, onError, onStep, onOpenFile }: {
  src: string; file: FileItem; /** The pictures around it; only itself when it was opened by a link. */ photos: FileItem[]; dark: boolean;
  onError: () => void; onStep?: (by: -1 | 1) => void; onOpenFile: (f: FileItem) => void;
}) {
  const [large, setLarge] = useState(false);
  const button = useRef<HTMLButtonElement>(null), touch = useRef<{ x: number; y: number; id: number } | null>(null), swiped = useRef(false);
  const at = photos.findIndex((p) => (p.slug || p.id) === (file.slug || file.id));
  return (
    <div className="vv-pic" onPointerDown={(e) => { swiped.current = false; touch.current = e.pointerType === 'touch' && e.isPrimary ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null; }}
      onPointerUp={(e) => {
        const from = touch.current; touch.current = null;
        if (!from || from.id !== e.pointerId) return;
        const x = e.clientX - from.x, y = e.clientY - from.y;
        if (Math.abs(x) > 50 && Math.abs(x) > Math.abs(y) * 1.6 && onStep) { swiped.current = true; onStep(x < 0 ? 1 : -1); }
      }} onPointerCancel={() => { touch.current = null; }}>
      <img src={src} alt={file.name} draggable={false} onError={onError} onClick={() => { if (!swiped.current) setLarge(true); }} style={{ touchAction: 'pan-y pinch-zoom', ...(dark && { backgroundColor: 'white' }) }} />
      <button ref={button} type="button" className="vv-zoom" onClick={() => setLarge(true)}><ZoomIn size={17} />Zoom</button>
      {large && <Suspense fallback={null}><Lightbox zoomed items={at < 0 ? [file] : photos} start={Math.max(0, at)} onClose={() => { setLarge(false); button.current?.focus({ preventScroll: true }); }} onOpenFile={onOpenFile} /></Suspense>}
    </div>
  );
}
