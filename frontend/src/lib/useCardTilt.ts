import { useCallback, useRef } from 'react';

const MAX_DEG = 3;

/** The picture under the pointer leans toward it. One listener for the whole grid, so a thousand cards cost the
 *  same as one. A callback ref for the grid; pictures are `.vb-lean` inside `[data-art]` (see index.css). */
export function useCardTilt(on: boolean) {
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((grid: HTMLElement | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!grid || !on) return;
    let picture: HTMLElement | null = null, frame = 0, x = 0, y = 0;
    const lean = () => {
      frame = 0;
      if (!picture) return;
      const r = picture.parentElement!.getBoundingClientRect();
      const nx = Math.min(1, Math.max(-1, ((x - r.left) / (r.width || 1)) * 2 - 1)), ny = Math.min(1, Math.max(-1, ((y - r.top) / (r.height || 1)) * 2 - 1));
      picture.style.transform = `perspective(800px) rotateX(${(-ny * MAX_DEG).toFixed(2)}deg) rotateY(${(nx * MAX_DEG).toFixed(2)}deg)`;
    };
    const rest = () => { if (picture) picture.style.transform = ''; picture = null; };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const next = (event.target as Element).closest('[data-art]')?.querySelector<HTMLElement>('.vb-lean') ?? null;
      if (next !== picture) { rest(); picture = next; }
      x = event.clientX; y = event.clientY;
      if (picture && !frame) frame = requestAnimationFrame(lean);
    };
    grid.addEventListener('pointermove', move);
    grid.addEventListener('pointerleave', rest);
    cleanup.current = () => { cancelAnimationFrame(frame); rest(); grid.removeEventListener('pointermove', move); grid.removeEventListener('pointerleave', rest); };
  }, [on]);
}
