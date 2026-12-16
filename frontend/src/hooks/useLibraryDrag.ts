import { useEffect, useRef, useState } from 'react';

/** `folder` is a folder id; '' = My Drops (top level). */
export type Destination = { folder: string } | { trash: true };
export type DragItems = { slugs: string[]; folders: string[] };
type Drag = {
  pointer: number; startX: number; startY: number; items: DragItems; label: string;
  source: HTMLElement; ghost?: HTMLElement; tag?: HTMLElement;
};
type Options = {
  /** Selected folder ids (dragging a selected folder carries the whole selection). */
  selectedFolders?: Set<string>;
  /** true = can drop here; a string = refused, shown on the drag chip; false = ignored silently. */
  accept?: (items: DragItems, folderId: string) => true | false | string;
};

/**
 * Internal moves use a pointer gesture (native file drops still reach the upload overlay).
 * Sources: `[data-drop-slug]` (a drop) and `[data-drag-folder]` (a folder card).
 * Targets: `[data-drop-folder="<id or ''>"]` (+ `data-drop-label` for the chip) and `[data-drop-trash]`.
 * The hovered target gets `data-drop-over` (or `data-drop-refused`).
 * Returns how many items are being dragged and the folder id under the pointer.
 */
export function useLibraryDrag(selected: Set<string>, onDrop: (slugs: string[], destination: Destination, folders: string[]) => void, options: Options = {}) {
  const [count, setCount] = useState(0);
  const [over, setOver] = useState<string | null>(null);
  const [items, setItems] = useState<DragItems | null>(null);
  const latest = useRef({ selected, onDrop, options });
  latest.current = { selected, onDrop, options };
  useEffect(() => {
    let drag: Drag | undefined;
    let hovered: HTMLElement | null = null;
    let swallowClick = false;
    let frame = 0;
    let x = 0;
    let y = 0;
    const hit = () => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-folder], [data-drop-trash]') ?? null;
    const verdict = (target: HTMLElement | null): true | false | string => {
      if (!drag || !target) return false;
      if (target.dataset.dropFolder === undefined) return true; // trash
      return latest.current.options.accept?.(drag.items, target.dataset.dropFolder) ?? true;
    };
    const setTag = (text: string, refused: boolean) => {
      if (!drag?.tag) return;
      drag.tag.textContent = text;
      drag.tag.hidden = !text;
      drag.tag.dataset.refused = refused ? 'true' : 'false';
    };
    const paint = () => {
      if (!drag?.ghost) return;
      drag.ghost.style.transform = `translate3d(${x + 14}px, ${y + 12}px, 0)`;
      const target = hit();
      if (target !== hovered) {
        hovered?.removeAttribute('data-drop-over');
        hovered?.removeAttribute('data-drop-refused');
        hovered = target;
        const ok = verdict(target);
        if (target && ok === true) target.setAttribute('data-drop-over', '');
        else if (target && typeof ok === 'string') target.setAttribute('data-drop-refused', '');
        const label = target?.dataset.dropLabel;
        setTag(typeof ok === 'string' ? ok : ok && target ? (target.dataset.dropFolder !== undefined ? `Move to ${label ?? 'My Drops'}` : 'Move to Trash') : '', typeof ok === 'string');
        setOver(target?.dataset.dropFolder ?? (target ? 'trash' : null));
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
      hovered?.removeAttribute('data-drop-refused');
      hovered = null;
      drag?.ghost?.remove();
      if (drag?.source.hasPointerCapture(drag.pointer)) drag.source.releasePointerCapture(drag.pointer);
      drag = undefined;
      setCount(0);
      setOver(null);
      setItems(null);
    };
    const down = (event: PointerEvent) => {
      swallowClick = false;
      if (drag || event.button !== 0 || event.pointerType === 'touch' || !event.isPrimary || !(event.target instanceof Element)) return;
      const source = event.target.closest<HTMLElement>('[data-drop-slug], [data-drag-folder]');
      if (!source || event.target.closest('button:not([data-drop-handle]), input, a, [role="menu"], [role="checkbox"]')) return;
      const { selected: sel, options: opt } = latest.current;
      const selFolders = opt.selectedFolders ?? new Set<string>();
      const slug = source.dataset.dropSlug;
      const folderId = source.dataset.dragFolder;
      const inSelection = slug ? sel.has(slug) : !!folderId && selFolders.has(folderId);
      const items: DragItems = inSelection ? { slugs: [...sel], folders: [...selFolders] }
        : slug ? { slugs: [slug], folders: [] } : { slugs: [], folders: [folderId!] };
      const n = items.slugs.length + items.folders.length;
      if (!n) return;
      drag = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, items, source,
        label: n > 1 ? `${n} items` : source.dataset.dropName || 'File' };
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
      const name = document.createElement('span');
      name.className = 'vb-drag-name';
      name.textContent = drag.label;
      const tag = document.createElement('span');
      tag.className = 'vb-drag-tag';
      tag.hidden = true;
      ghost.append(name, tag);
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      drag.tag = tag;
      swallowClick = true;
      setCount(drag.items.slugs.length + drag.items.folders.length);
      setItems(drag.items);
      paint();
    };
    const up = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      x = event.clientX;
      y = event.clientY;
      const destination = drag.ghost ? hit() : null;
      const ok = verdict(destination);
      const items = drag.items;
      end();
      if (destination && ok === true) latest.current.onDrop(items.slugs, destination.dataset.dropFolder !== undefined
        ? { folder: destination.dataset.dropFolder } : { trash: true }, items.folders);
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
  return { count, over, items };
}
