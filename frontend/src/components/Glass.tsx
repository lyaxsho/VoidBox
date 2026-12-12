/**
 * Liquid glass: a pane that refracts what is behind it like a thick lens.
 *
 * How it works
 *  - A displacement map is drawn on a canvas for the pane's exact size and corner
 *    radius. Inside a "bezel" band along the edge, each pixel stores the outward
 *    surface normal, scaled by how steep the glass curves there (steepest at the rim,
 *    flat in the middle). R = x offset, G = y offset, 128 = no offset.
 *  - An SVG filter feeds that map to feDisplacementMap three times with slightly
 *    different strengths, one per colour channel, then recombines them. That bends
 *    the backdrop at the edges and splits colour a little, like real glass.
 *  - The filter is applied with `backdrop-filter: url(#id)`, so it acts on whatever
 *    scrolls underneath. Chromium supports this; Safari and Firefox get a strong
 *    frosted blur instead (same layout, same highlights, no bending).
 *  - On top: a faint tint for legibility and a specular rim (light caught on the edge).
 */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

const supportsSvgBackdrop =
  typeof navigator !== 'undefined' &&
  /Chrome|Chromium|Edg\//.test(navigator.userAgent) &&
  !/Firefox/.test(navigator.userAgent);

/** Phones: the SVG refraction re-renders on every scroll frame and smears what passes under it. Plain blur there. */
const isTouchScreen =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(pointer: coarse)').matches;

const prefersReducedTransparency =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches;

/** Edge-normal displacement map for a rounded rectangle. Drawn at half resolution. */
function buildMap(w: number, h: number, r: number, bezel: number): string {
  const scale = 0.5;
  const cw = Math.max(2, Math.round(w * scale));
  const ch = Math.max(2, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(cw, ch);
  const hw = w / 2;
  const hh = h / 2;
  const rr = Math.min(r, hw, hh);
  for (let py = 0; py < ch; py++) {
    for (let px = 0; px < cw; px++) {
      const x = (px + 0.5) / scale - hw;
      const y = (py + 0.5) / scale - hh;
      const ax = Math.abs(x);
      const ay = Math.abs(y);
      const qx = ax - (hw - rr);
      const qy = ay - (hh - rr);
      let nx = 0;
      let ny = 0;
      let dist: number;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        dist = rr - len;
        nx = (qx / len) * Math.sign(x);
        ny = (qy / len) * Math.sign(y);
      } else if (qx > qy) {
        dist = hw - ax;
        nx = Math.sign(x);
      } else {
        dist = hh - ay;
        ny = Math.sign(y);
      }
      // Convex squircle profile: strongest bend at the rim, none past the bezel.
      const t = dist >= bezel || dist < 0 ? 0 : 1 - dist / bezel;
      const mag = t * t * (3 - 2 * t); // smoothstep
      const i = (py * cw + px) * 4;
      img.data[i] = 128 + nx * mag * 127;
      img.data[i + 1] = 128 + ny * mag * 127;
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

type GlassProps<T extends keyof JSX.IntrinsicElements> = {
  as?: T;
  radius?: number;
  /** Width of the curved edge band, px. */
  bezel?: number;
  /** Peak refraction offset, px. */
  strength?: number;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
} & Omit<JSX.IntrinsicElements[T], 'className' | 'style' | 'children'>;

export function Glass<T extends keyof JSX.IntrinsicElements = 'div'>({
  as,
  radius = 24,
  bezel = 26,
  strength = 60,
  className = '',
  style,
  children,
  ...rest
}: GlassProps<T>) {
  const Tag = (as || 'div') as any;
  const ref = useRef<HTMLElement>(null);
  const id = 'vb-lg-' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [map, setMap] = useState('');
  const refract = supportsSvgBackdrop && !prefersReducedTransparency && !isTouchScreen;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !refract) return;
    let resizeTimer: ReturnType<typeof setTimeout>;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      // Rebuild the pixel map after a width transition settles, not every frame.
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => setSize((prev) =>
        prev && Math.abs(prev.w - width) < 1 && Math.abs(prev.h - height) < 1
          ? prev
          : { w: Math.round(width), h: Math.round(height) },
      ), 100);
    });
    ro.observe(el);
    return () => { clearTimeout(resizeTimer); ro.disconnect(); };
  }, [refract]);

  useEffect(() => {
    if (!size || !refract || size.w < 4 || size.h < 4) return;
    setMap(buildMap(size.w, size.h, radius, Math.min(bezel, size.h / 2, size.w / 2)));
  }, [size, radius, bezel, refract]);

  const backdrop =
    refract && map
      // Frost first, then bend: content behind stays soft and the rim still refracts it.
      ? `blur(14px) url(#${id}) saturate(1.7)`
      : 'blur(22px) saturate(1.8)';

  return (
    <Tag ref={ref} className={`vb-liquid ${className}`} style={{ borderRadius: radius, ...style }} {...rest}>
      {refract && map && size && (
        <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
          <filter
            id={id}
            x="0"
            y="0"
            width={size.w}
            height={size.h}
            filterUnits="userSpaceOnUse"
            primitiveUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            <feImage href={map} x="0" y="0" width={size.w} height={size.h} preserveAspectRatio="none" result="map" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={strength} xChannelSelector="R" yChannelSelector="G" result="dR" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={strength * 1.07} xChannelSelector="R" yChannelSelector="G" result="dG" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={strength * 1.14} xChannelSelector="R" yChannelSelector="G" result="dB" />
            <feColorMatrix in="dR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
            <feColorMatrix in="dG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
            <feColorMatrix in="dB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
            <feBlend in="r" in2="g" mode="screen" result="rg" />
            <feBlend in="rg" in2="b" mode="screen" />
          </filter>
        </svg>
      )}
      <span
        aria-hidden="true"
        className="vb-liquid-lens"
        style={{ borderRadius: radius, backdropFilter: backdrop, WebkitBackdropFilter: backdrop }}
      />
      <span aria-hidden="true" className="vb-liquid-tint" style={{ borderRadius: radius }} />
      <span aria-hidden="true" className="vb-liquid-rim" style={{ borderRadius: radius }} />
      <div className="vb-liquid-content" style={{ borderRadius: radius }}>{children}</div>
    </Tag>
  );
}

export default Glass;
