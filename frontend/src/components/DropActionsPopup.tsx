import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const dropActionClass = 'flex h-11 lg:h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-neutral-800 hover:bg-black/5 focus-visible:bg-black/5 dark:text-neutral-100 dark:hover:bg-white/10 dark:focus-visible:bg-white/10';

/** Set while a right-click opens a menu: the menu then starts at the pointer instead of at its button. */
let pointer: { anchor: Element; x: number; y: number } | null = null;

/** Right-click on a drop or folder opens its own ⋯ menu, on empty space the + New menu. The browser's menu stays with
 *  Shift, on links, in text fields and on selected text (copy, paste, spelling), and for touch, where a long press selects. */
export function openMenuOnRightClick(event: MouseEvent) {
  const target = event.target;
  if (event.defaultPrevented || event.shiftKey || (event as PointerEvent).pointerType === 'touch' || !(target instanceof Element)) return;
  if (target.closest('[role="menu"]')) return event.preventDefault();
  if (target.closest('input, textarea, select, a[href], [contenteditable="true"], dialog, [role="dialog"]')) return;
  const selected = window.getSelection();
  if (selected && !selected.isCollapsed && selected.containsNode(target, true)) return;
  const item = target.closest('main [data-drop-slug], main .vb-folder-card');
  if (!item && (!target.closest('main') || target.closest('button, [role="toolbar"]'))) return;
  const anchor = (item ?? document).querySelector<HTMLButtonElement>(item ? '[aria-haspopup="menu"]' : '.vb-new-btn');
  if (!anchor) return;
  event.preventDefault();
  pointer = { anchor, x: event.clientX, y: event.clientY };
  if (anchor.getAttribute('aria-expanded') !== 'true') anchor.click();
  requestAnimationFrame(() => { pointer = null; });
}

export default function DropActionsPopup({ anchor, close, label, title, children }: {
  anchor: HTMLButtonElement;
  close: () => void;
  label?: string;
  /** What the menu is about, shown on top where there is no room next to it. */
  title?: string;
  children: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;

  useLayoutEffect(() => {
    const element = popup.current;
    if (!element) return;
    const at = pointer?.anchor === anchor ? pointer : null;
    const item = anchor.closest('[data-drop-slug], .vb-folder-card');
    const place = () => {
      const rect = at ? new DOMRect(at.x, at.y, 0, 0) : anchor.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      if (!anchor.isConnected || rect.bottom < 0 || rect.top > clientHeight) {
        closeRef.current();
        return;
      }
      // Next to a card, so what was picked stays in sight; else under or over it, with its name on top.
      const card = item?.getBoundingClientRect(), wide = element.offsetWidth + 6;
      const left = !card ? -1 : card.right + wide <= clientWidth - 8 ? card.right + 6 : card.left - wide;
      const beside = !!card && left >= 8;
      element.toggleAttribute('data-beside', beside);
      if (beside) {
        element.style.maxHeight = `${clientHeight - 16}px`;
        element.style.left = `${left}px`;
        element.style.top = `${Math.max(8, Math.min(card.top, clientHeight - element.offsetHeight - 8))}px`;
        return;
      }
      if (at && card) { rect.y = Math.max(0, card.top); rect.height = Math.min(clientHeight, card.bottom) - rect.y; }
      const gap = at ? 2 : 8;
      const below = clientHeight - rect.bottom - gap - 8;
      const above = rect.top - gap - 8;
      const openBelow = below >= element.scrollHeight || below >= above;
      element.style.maxHeight = `${Math.max(44, openBelow ? below : above)}px`;
      element.style.left = `${Math.max(8, Math.min(at ? at.x : rect.right - element.offsetWidth, clientWidth - element.offsetWidth - 8))}px`;
      element.style.top = `${openBelow ? rect.bottom + gap : Math.max(8, rect.top - element.offsetHeight - gap)}px`;
    };
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target) && !anchor.contains(event.target)) closeRef.current();
    };
    place();
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(element);
    // A menu at the pointer belongs to what was under it: once that scrolls away, close.
    const onScroll = (event: Event) => { if (!at) place(); else if (!element.contains(event.target as Node)) closeRef.current(); };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [anchor]);

  return createPortal(
    <div ref={popup} role="menu" aria-label={label} tabIndex={-1} className="vb-drop-surface fixed z-[1000] w-max min-w-48 max-w-[260px] overflow-y-auto rounded-xl p-1.5 outline-none"
      onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.preventDefault();
          close();
          anchor.focus();
          return;
        }
        if (event.key === 'Tab') { close(); anchor.focus(); return; }
        const actions = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:enabled'));
        if (!actions.length) return;
        const index = actions.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'ArrowDown' ? (index + 1) % actions.length
          : event.key === 'ArrowUp' ? (index <= 0 ? actions.length - 1 : index - 1)
          : event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); actions[next].focus(); }
      }}>
      {title && <p aria-hidden="true" className="vb-menu-title">{title}</p>}
      {children}
    </div>, document.body
  );
}
