// src/lib/loop.ts
/**
 * A frame loop for one component. It runs only while its element is on screen and the tab is
 * visible, hands each tick a clamped dt in seconds, and goes to sleep when tick returns false,
 * until wake() is called by whatever starts motion again (a pointer event, a prop change).
 */
export type Tick = (dt: number, time: number) => boolean | void;

export interface Loop {
  wake(): void;
  stop(): void;
}

export function createLoop(el: Element, tick: Tick, maxDt = 1 / 20): Loop {
  let raf = 0;
  let last = -1;
  let time = 0;
  let onScreen = false;
  let awake = true;
  let stopped = false;

  const frame = (now: number) => {
    raf = 0;
    // Clamp both ways: never negative (see above), never longer than maxDt, so a tab switch
    // or a breakpoint doesn't fling a spring across the screen.
    const dt = last < 0 ? 0 : Math.min(maxDt, Math.max(0, (now - last) / 1000));
    last = now;
    time += dt;
    if (tick(dt, time) === false) {
      awake = false;
      last = -1;
      return;
    }
    schedule();
  };

  const schedule = () => {
    if (raf || stopped || !onScreen || !awake || document.hidden) return;
    raf = requestAnimationFrame(frame);
  };

  const halt = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    last = -1;
  };

  const io = new IntersectionObserver(
    (entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) schedule();
      else halt();
    },
    { rootMargin: '64px' },
  );
  io.observe(el);

  const onVisibility = () => (document.hidden ? halt() : schedule());
  document.addEventListener('visibilitychange', onVisibility);

  return {
    wake() {
      awake = true;
      schedule();
    },
    stop() {
      stopped = true;
      halt();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}

/** Calls back now, and again whenever the visitor's reduced-motion setting changes. */
export function watchReducedMotion(cb: (reduced: boolean) => void): () => void {
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const on = () => cb(mq.matches);
  on();
  mq.addEventListener('change', on);
  return () => mq.removeEventListener('change', on);
}

/** True for a mouse or trackpad. Touch screens report no hover, so hover effects stay off there. */
export const canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
