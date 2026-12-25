import { useMemo, useRef, type MouseEvent, type PointerEvent } from 'react';

/** Phones: a long press on a file starts picking, as in Drive. `swallow` tells the click that follows it apart. */
export function useLongPress(onLongPress: (slug: string) => void) {
  const latest = useRef(onLongPress);
  latest.current = onLongPress;
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  return useMemo(() => {
    const stop = () => { if (press.current) window.clearTimeout(press.current.timer); press.current = null; };
    return {
      swallow: () => { if (!press.current?.fired) return false; press.current = null; return true; },
      pointerDown: (slug: string, e: PointerEvent) => {
        if (e.pointerType !== 'touch') return;
        const p = { timer: 0, x: e.clientX, y: e.clientY, fired: false };
        p.timer = window.setTimeout(() => { p.fired = true; latest.current(slug); navigator.vibrate?.(12); }, 480);
        press.current = p;
      },
      pointerMove: (e: PointerEvent) => { const p = press.current; if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) stop(); },
      pointerUp: () => { if (press.current && !press.current.fired) stop(); },
      pointerCancel: stop,
      contextMenu: (e: MouseEvent) => { if (press.current) e.preventDefault(); },
    };
  }, []);
}
