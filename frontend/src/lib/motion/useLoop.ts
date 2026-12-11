// src/lib/useLoop.ts
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createLoop, watchReducedMotion, type Loop, type Tick } from './loop';

/**
 * Runs tick every frame while the element is on screen. Returns wake(): call it from any event
 * that starts motion. The tick always sees the latest props without restarting the loop.
 */
export function useLoop(ref: RefObject<Element | null>, tick: Tick): () => void {
  const latest = useRef(tick);
  useLayoutEffect(() => {
    latest.current = tick;
  });
  const loop = useRef<Loop | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const l = createLoop(el, (dt, time) => latest.current(dt, time));
    loop.current = l;
    return () => {
      l.stop();
      loop.current = null;
    };
  }, [ref]);
  return useCallback(() => loop.current?.wake(), []);
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => watchReducedMotion(setReduced), []);
  return reduced;
}
