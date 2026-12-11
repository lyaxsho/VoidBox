import type { Key, ReactNode } from 'react';
import AnimatedList from './approved/AnimatedList/AnimatedList';
import GlassSurface from './approved/GlassSurface/GlassSurface';
import MagicBento from './approved/MagicBento/MagicBento';

export function VaultRows<T>({ items, rowKey, render, grid, animate = true }: {
  /** false: rows appear at once (e.g. when returning to a page already seen). */
  animate?: boolean;
  items: T[];
  rowKey: (item: T) => Key;
  render: (item: T, index: number) => ReactNode;
  grid?: string;
}) {
  return <AnimatedList presentation frame={false} width="100%" maxHeight="none" showGradients={false}
    selectOnHover={false} enableArrowNavigation={false} initialSelectedIndex={-1}
    className="vb-animated-rows" trackClassName={grid} gap={0} stagger={0.025}
    items={items.map(item => ({ id: String(rowKey(item)), title: '' }))}
    animation={animate ? 'fade' : 'none'} animateOnce renderItem={(_, index) => render(items[index], index)} />;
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
  return <div className="vb-card-light" aria-hidden="true">
    <MagicBento items={lightTile} className="vb-bento-light" columns={1} rowHeight={100} gap={0} radius={radius}
      glowColor="#a6a6a6" enableBorderGlow enableSpotlight spotlightRadius={150}
      enableStars={false} enableTilt={false} enableMagnetism={false} clickEffect={false} intro={false} />
  </div>;
}
