import { startTransition, useEffect, useMemo, useRef, useState, type Key, type ReactNode } from 'react';

/**
 * Renders hover-only effects (lighting, pixel shimmer) only while the parent card is hovered.
 * Each effect adds window listeners and canvases; mounted on every card they cost CPU on every
 * mouse move and scroll. Touch screens never hover, so they never pay for them.
 */
export function WhileHovered({ children, linger = 700 }: { children: ReactNode; linger?: number }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const parent = anchor.current?.parentElement;
    if (!parent || !matchMedia('(hover: hover)').matches || !hasFastGpu()) return;
    let timer = 0;
    const enter = () => { clearTimeout(timer); setOn(true); };
    const leave = () => { clearTimeout(timer); timer = window.setTimeout(() => setOn(false), linger); };
    parent.addEventListener('pointerenter', enter);
    parent.addEventListener('pointerleave', leave);
    parent.addEventListener('focusin', enter);
    parent.addEventListener('focusout', leave);
    return () => {
      clearTimeout(timer);
      parent.removeEventListener('pointerenter', enter);
      parent.removeEventListener('pointerleave', leave);
      parent.removeEventListener('focusin', enter);
      parent.removeEventListener('focusout', leave);
    };
  }, [linger]);
  // Effects that start on the parent's pointerenter mounted after it fired: replay it once.
  useEffect(() => {
    if (!on) return;
    const id = requestAnimationFrame(() => anchor.current?.parentElement?.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })));
    return () => cancelAnimationFrame(id);
  }, [on]);
  return <><span ref={anchor} hidden />{on && children}</>;
}
import AnimatedList from './approved/AnimatedList/AnimatedList';
import GlassSurface from './approved/GlassSurface/GlassSurface';
import MagicBento from './approved/MagicBento/MagicBento';
import { hasFastGpu } from '../lib/gpu';

export function VaultRows<T>({ items, rowKey, render, grid, animate = true }: {
  /** false: rows appear at once (e.g. when returning to a page already seen). */
  animate?: boolean;
  items: T[];
  rowKey: (item: T) => Key;
  render: (item: T, index: number) => ReactNode;
  grid?: string;
}) {
  // Same array while `items` is the same: the list re-measures every row whenever this changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(() => items.map(item => ({ id: String(rowKey(item)), title: '' })), [items]);
  return <AnimatedList presentation frame={false} width="100%" maxHeight="none" showGradients={false}
    selectOnHover={false} enableArrowNavigation={false} initialSelectedIndex={-1}
    className="vb-animated-rows" trackClassName={grid} gap={0} stagger={0.025}
    items={entries}
    animation={animate ? 'fade' : 'none'} animateOnce renderItem={(_, index) => render(items[index], index)} />;
}

/**
 * Renders a long list in batches: the first `first` rows at once, then `step` more each time the
 * returned sentinel comes within ~a screen of the viewport. Starts over when `resetKey` changes
 * (another filter, view or sort), so switching never mounts the whole list in one go. `start`: how many
 * to begin with when coming back to a list that was scrolled.
 */
export function useRenderBatches(total: number, resetKey: string, first = 12, step = 12, start = first) {
  const [state, setState] = useState({ key: resetKey, n: start });
  let n = state.n;
  if (state.key !== resetKey) { n = first; setState({ key: resetKey, n: first }); }
  const sentinel = useRef<HTMLDivElement>(null);
  const more = n < total;
  useEffect(() => {
    const element = sentinel.current;
    if (!more || !element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) startTransition(() => setState(current => ({ ...current, n: current.n + step })));
    }, { rootMargin: '900px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [more, n, step]);
  /** Shows at least this many, for a jump far down the list. */
  const reach = (count: number) => setState(current => (current.n >= count ? current : { ...current, n: count }));
  return { count: Math.min(n, total), reach, sentinel: more ? <div ref={sentinel} aria-hidden="true" className="h-px w-full" /> : null };
}

export function LiquidGlass({ radius = 24, strong = false }: { radius?: number; strong?: boolean }) {
  return <div className={'vb-liquid-layer' + (strong ? ' vb-liquid-layer-strong' : '')} aria-hidden="true">
    <GlassSurface width="100%" height="100%" borderRadius={radius} renderer="svg"
      blur={3} displace={0.8} distortionScale={-28} redOffset={0} greenOffset={0} blueOffset={0}
      brightness={55} opacity={0.85} saturation={1} backgroundOpacity={strong ? 0.32 : 0.17} />
  </div>;
}

const lightTile = [{ id: 'light', content: null }];

export function CardLighting({ radius = 20 }: { radius?: number }) {
  return <WhileHovered><div className="vb-card-light" aria-hidden="true">
    <MagicBento items={lightTile} className="vb-bento-light" columns={1} rowHeight={100} gap={0} radius={radius}
      glowColor="#a6a6a6" enableBorderGlow enableSpotlight spotlightRadius={150}
      enableStars={false} enableTilt={false} enableMagnetism={false} clickEffect={false} intro={false} />
  </div></WhileHovered>;
}
