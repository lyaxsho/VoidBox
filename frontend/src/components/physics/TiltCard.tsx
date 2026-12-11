// src/components/TiltCard.tsx
import { useEffect, useRef, type ReactNode } from 'react';
import { canHover, watchReducedMotion } from '../../lib/motion/loop';
import { localPoint } from '../../lib/motion/pointer';
import { HOUSE, Spring } from '../../lib/motion/spring';
import { useLoop } from '../../lib/motion/useLoop';
import './tilt-card.css';

export interface TiltCardProps {
  children: ReactNode;
  /** Largest tilt, in degrees, at the card's edge. */
  maxTilt?: number;
  /** VoidBox: no built-in surface/padding; the host styles `faceClassName`. Fills its parent. */
  bare?: boolean;
  className?: string;
  faceClassName?: string;
}

export function TiltCard({ children, maxTilt = 10, bare = false, className = '', faceClassName = '' }: TiltCardProps) {
  const root = useRef<HTMLDivElement>(null);
  const motion = useRef({
    rx: new Spring(0, HOUSE),
    ry: new Spring(0, HOUSE),
    glow: new Spring(0, HOUSE, 0.002),
    gx: 50,
    gy: 50,
    still: false,
  });

  const wake = useLoop(root, (dt) => {
    const m = motion.current;
    const el = root.current;
    if (!el) return false;
    const moving = [m.rx, m.ry, m.glow].map((s) => s.step(dt)).some(Boolean);
    el.style.setProperty('--tc-rx', `${m.rx.value.toFixed(2)}deg`);
    el.style.setProperty('--tc-ry', `${m.ry.value.toFixed(2)}deg`);
    el.style.setProperty('--tc-glow', m.glow.value.toFixed(3));
    el.style.setProperty('--tc-gx', `${m.gx.toFixed(1)}%`);
    el.style.setProperty('--tc-gy', `${m.gy.toFixed(1)}%`);
    return moving;
  });

  useEffect(() => watchReducedMotion((reduced) => (motion.current.still = reduced)), []);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const move = (e: PointerEvent) => {
      const m = motion.current;
      if (m.still || e.pointerType !== 'mouse' || !canHover()) return;
      const p = localPoint(el, e);
      m.ry.target = (p.x - 0.5) * 2 * maxTilt;
      m.rx.target = -(p.y - 0.5) * 2 * maxTilt;
      m.gx = p.x * 100;
      m.gy = p.y * 100;
      m.glow.target = 1;
      wake();
    };
    const leave = () => {
      const m = motion.current;
      m.rx.target = m.ry.target = m.glow.target = 0;
      wake();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }, [maxTilt, wake]);

  return (
    <div ref={root} className={`tc${bare ? ' tc--bare' : ''} ${className}`}>
      <div className={`tc__face ${faceClassName}`}>
        {children}
        <span className="tc__glare" aria-hidden="true" />
      </div>
    </div>
  );
}
