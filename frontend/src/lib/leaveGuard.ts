/**
 * Asks before the app goes to another page while something on this one would be lost: links, buttons and
 * the browser's Back. Only for that rare case; closing the tab is the browser's own question (beforeunload).
 */
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';

/** `leaving`: somebody tried to go. `go` takes them there, `stay` forgets about it. */
export function useLeaveGuard(active: boolean) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const off = useRef(false);
  // Before the screen is drawn: whoever can read that nothing is kept is already asked.
  useLayoutEffect(() => {
    if (!active) return;
    off.current = false;
    const nav = navigator as unknown as Record<'push' | 'replace', (...a: unknown[]) => void>;
    const real = { push: nav.push, replace: nav.replace };
    const held = (how: 'push' | 'replace') => (...args: unknown[]) => {
      if (off.current) return real[how].apply(navigator, args);
      setLeaving(() => () => { off.current = true; real[how].apply(navigator, args); });
    };
    nav.push = held('push'); nav.replace = held('replace');
    const here = window.history.state?.idx as number | undefined;
    let undoing = false;
    const back = (e: PopStateEvent) => {
      if (off.current) return;
      e.stopImmediatePropagation(); // before the router hears of it
      if (undoing) { undoing = false; return; }
      const by = (e.state?.idx ?? 0) - (here ?? 0) || -1;
      undoing = true;
      window.history.go(-by);
      setLeaving(() => () => { off.current = true; window.history.go(by); });
    };
    window.addEventListener('popstate', back, true);
    return () => { nav.push = real.push; nav.replace = real.replace; window.removeEventListener('popstate', back, true); };
  }, [active, navigator]);
  return { leaving: !!leaving, /** Saved: the next step may go through. */ release: () => { off.current = true; }, go: () => { leaving?.(); setLeaving(null); }, stay: () => setLeaving(null) };
}
