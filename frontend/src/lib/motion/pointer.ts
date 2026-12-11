// src/lib/pointer.ts
/** Where the pointer is inside an element, 0–1 on each axis (beyond 0–1 while captured outside). */
export function localPoint(el: Element, e: { clientX: number; clientY: number }) {
  const r = el.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}

/**
 * Pointer speed in px/s from the last ~100 ms of samples, so a flick reads as a flick. Reports 0
 * if the pointer stopped before release: a drag that ended still must not fling.
 */
export class VelocityTracker {
  private samples: { t: number; x: number }[] = [];

  add(x: number, t = performance.now()) {
    this.samples.push({ t, x });
    while (this.samples.length > 2 && t - this.samples[0].t > 100) this.samples.shift();
  }

  reset() {
    this.samples.length = 0;
  }

  get(now = performance.now()): number {
    const s = this.samples;
    if (s.length < 2) return 0;
    const a = s[0];
    const b = s[s.length - 1];
    if (now - b.t > 60) return 0;
    const dt = (b.t - a.t) / 1000;
    return dt > 0 ? (b.x - a.x) / dt : 0;
  }
}
