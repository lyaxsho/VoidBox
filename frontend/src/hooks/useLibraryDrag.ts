import { useEffect, useRef, useState } from 'react';

type Destination = { folder: string } | { trash: true };
type Drag = {
  pointer: number; startX: number; startY: number; slugs: string[]; label: string;
  source: HTMLElement; ghost?: HTMLElement;
};

/** Internal file moves use a pointer gesture. Native file drops still reach the upload overlay. */
export function useLibraryDrag(selected: Set<string>, onDrop: (slugs: string[], destination: Destination) => void) {
  const [count, setCount] = useState(0);
  const latest = useRef({ selected, onDrop });
  latest.current = { selected, onDrop };
  useEffect(() => {
    let drag: Drag | undefined;
    let hovered: HTMLElement | null = null;
    let swallowClick = false;
    let frame = 0;
    let x = 0;
    let y = 0;
    const hit = () => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-folder], [data-drop-trash]') ?? null;
    const paint = () => {
      if (!drag?.ghost) return;
      drag.ghost.style.transform = `translate3d(${x + 14}px, ${y + 12}px, 0)`;
      const target = hit();
      if (target !== hovered) {
        hovered?.removeAttribute('data-drop-over');
        hovered = target;
        hovered?.setAttribute('data-drop-over', '');
      }
      if (!target) {
        const edge = 44;
        if (y < edge) window.scrollBy(0, -12);
        if (y > window.innerHeight - edge) window.scrollBy(0, 12);
      }
      frame = requestAnimationFrame(paint);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      hovered?.removeAttribute('data-drop-over');
      hovered = null;
      drag?.ghost?.remove();
      if (drag?.source.hasPointerCapture(drag.pointer)) drag.source.releasePointerCapture(drag.pointer);
      drag = undefined;
      setCount(0);
    };
    const down = (event: PointerEvent) => {
      swallowClick = false;
      if (drag || event.button !== 0 || event.pointerType === 'touch' || !event.isPrimary || !(event.target instanceof Element)) return;
      const source = event.target.closest<HTMLElement>('[data-drop-slug]');
      const slug = source?.dataset.dropSlug;
      if (!slug || !source || event.target.closest('button:not([data-drop-handle]), input, a, [role="menu"], [role="checkbox"]')) return;
      const slugs = latest.current.selected.has(slug) ? [...latest.current.selected] : [slug];
      drag = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, slugs, source,
        label: slugs.length > 1 ? `${slugs.length} files` : source.dataset.dropName || 'File' };
    };
    const move = (event: PointerEvent) => {
      if (!drag || drag.pointer !== event.pointerId) return;
      x = event.clientX;
      y = event.clientY;
      if (drag.ghost || Math.hypot(x - drag.startX, y - drag.startY) < 6) return;
      drag.source.setPointerCapture(event.pointerId);
      const ghost = document.createElement('div');
      ghost.className = 'vb-drag-ghost';
      ghost.ariaHidden = 'true';
      ghost.textContent = drag.label;
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      swallowClick = true;
      setCount(drag.slugs.length);
      paint();
    };
    const up = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      x = event.clientX;
      y = event.clientY;
      const destination = drag.ghost && hit();
      const slugs = drag.slugs;
      end();
      if (destination) latest.current.onDrop(slugs, destination.dataset.dropFolder !== undefined
        ? { folder: destination.dataset.dropFolder } : { trash: true });
    };
    const cancelKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && drag) end(); };
    const click = (event: MouseEvent) => {
      if (swallowClick && event.detail) { event.preventDefault(); event.stopImmediatePropagation(); swallowClick = false; }
    };
    document.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    window.addEventListener('keydown', cancelKey);
    document.addEventListener('click', click, true);
    return () => {
      end();
      document.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
      window.removeEventListener('keydown', cancelKey);
      document.removeEventListener('click', click, true);
    };
  }, []);
  return count;
}
