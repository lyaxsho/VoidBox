import { useCallback, useRef } from 'react';

/** Row-order masonry: each tile spans as many 4 px grid rows as it is tall (see .vb-masonry in index.css),
 *  so tiles fill left to right, then the next row, while keeping their own heights. A callback ref, so
 *  it attaches whenever the grid mounts (it appears only after the drops load or the view switches). */
export function useMasonry() {
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((host: HTMLDivElement | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!host) return;
    const resize = new ResizeObserver(entries => entries.forEach(entry => fit(entry.target as HTMLElement)));
    const fit = (tile: HTMLElement) => {
      const track = tile.parentElement;
      if (!track) return;
      // offsetHeight ignores the entrance animation's transform; the gap below matches the column gap.
      const height = tile.offsetHeight + (parseFloat(getComputedStyle(track).columnGap) || 0);
      const span = `span ${Math.max(1, Math.ceil(height / 4))}`;
      if (tile.style.gridRowEnd !== span) tile.style.gridRowEnd = span;
    };
    const seen = new WeakSet<Element>();
    const watch = () => {
      const track = host.querySelector<HTMLElement>('.vb-masonry');
      if (!track) return;
      Array.from(track.children).forEach(child => {
        if (!seen.has(child)) { seen.add(child); resize.observe(child); }
        fit(child as HTMLElement);
      });
    };
    watch();
    // The list library renders its rows a moment later, and rows come and go with filters.
    const added = new MutationObserver(watch);
    added.observe(host, { childList: true, subtree: true });
    cleanup.current = () => { resize.disconnect(); added.disconnect(); };
  }, []);
}
