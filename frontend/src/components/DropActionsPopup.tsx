import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const dropActionClass = 'flex h-11 lg:h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-neutral-800 hover:bg-black/5 focus-visible:bg-black/5 dark:text-neutral-100 dark:hover:bg-white/10 dark:focus-visible:bg-white/10';

export default function DropActionsPopup({ anchor, close, children }: {
  anchor: HTMLButtonElement;
  close: () => void;
  children: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;

  useLayoutEffect(() => {
    const element = popup.current;
    if (!element) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      if (!anchor.isConnected || rect.bottom < 0 || rect.top > clientHeight) {
        closeRef.current();
        return;
      }
      const below = clientHeight - rect.bottom - 16;
      const above = rect.top - 16;
      const openBelow = below >= element.scrollHeight || below >= above;
      element.style.maxHeight = `${Math.max(44, openBelow ? below : above)}px`;
      element.style.left = `${Math.max(8, Math.min(rect.right - element.offsetWidth, clientWidth - element.offsetWidth - 8))}px`;
      element.style.top = `${openBelow ? rect.bottom + 8 : Math.max(8, rect.top - element.offsetHeight - 8)}px`;
    };
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target) && !anchor.contains(event.target)) closeRef.current();
    };
    place();
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [anchor]);

  return createPortal(
    <div ref={popup} role="menu" tabIndex={-1} className="vb-drop-surface fixed z-[1000] w-max min-w-48 max-w-[260px] overflow-y-auto rounded-xl p-1.5 outline-none"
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
        const actions = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'));
        if (!actions.length) return;
        const index = actions.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'ArrowDown' ? (index + 1) % actions.length
          : event.key === 'ArrowUp' ? (index <= 0 ? actions.length - 1 : index - 1)
          : event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); actions[next].focus(); }
      }}>
      {children}
    </div>, document.body
  );
}
