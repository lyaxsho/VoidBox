/** ‹ 3 of 9 ›: the files before and after this one, in the list it was opened from. Also the arrow keys. */
import { useEffect, useRef } from 'react';
import { IconAction } from './approved/controls';
import { ChevronLeft, ChevronRight } from './icons';
import { getCachedFileInfo } from '../lib/previewCache';
import './viewer.css';

export interface Steps { slugs: string[]; at: number; go: (slug: string) => void }

/** Each file has a page of its own: the button that was pressed is found again there, so it can be pressed on. */
let pressed: -1 | 1 | 0 = 0;
/** Things that use the arrow keys themselves. */
const BUSY = 'input, textarea, select, audio, video, [contenteditable="true"], [role="menu"], [role="listbox"], [role="tablist"], [data-arrows]';

export default function FileSteps({ slugs, at, go }: Steps) {
  const box = useRef<HTMLDivElement>(null);
  const step = (by: -1 | 1) => { const slug = slugs[at + by]; if (slug) go(slug); };
  const live = useRef(step);
  live.current = step;
  useEffect(() => {
    if (pressed) box.current?.querySelector<HTMLElement>(`[data-step="${pressed}"]`)?.focus({ preventScroll: true });
    pressed = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if ((e.target instanceof Element && e.target.closest(BUSY)) || document.querySelector('dialog[open], [aria-modal="true"], [role="menu"]')) return;
      e.preventDefault();
      live.current(e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const next = slugs[at + 1], before = slugs[at - 1];
  // The neighbours' details are asked for early, so their pages open without a wait.
  useEffect(() => {
    const id = setTimeout(() => { for (const slug of [next, before]) if (slug) void getCachedFileInfo(slug).catch(() => {}); }, 400);
    return () => clearTimeout(id);
  }, [next, before]);
  if (slugs.length < 2) return null;
  const button = (by: -1 | 1) => {
    const end = !slugs[at + by];
    return (
      <IconAction type="button" data-step={by} aria-label={by < 0 ? 'Previous file' : 'Next file'} aria-disabled={end} className={end ? 'opacity-35' : undefined}
        onClick={() => { if (!end) { pressed = by; step(by); } }}>{by < 0 ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}</IconAction>
    );
  };
  return (
    <div ref={box} className="vv-pn" role="group" aria-label={`File ${at + 1} of ${slugs.length}`}>
      {button(-1)}<span>{at + 1} of {slugs.length}</span>{button(1)}
    </div>
  );
}
