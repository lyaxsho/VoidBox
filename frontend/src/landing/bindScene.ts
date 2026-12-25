import { computeScene } from './sceneLogic';

const UNITLESS = new Set(['opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'fontWeight', 'lineHeight', 'order']);

type Binding = { el: HTMLElement | SVGElement; attr: string; key: string };

/**
 * Wires a rendered copy of SCENE_HTML to the scene function. Returns apply(p), which writes every
 * layer's style and SVG attributes for one scroll position. No React renders happen per frame.
 */
export function bindScene(root: HTMLElement, opts?: { hud?: boolean; nav?: boolean; side?: number; top?: number }) {
  const bindings: Binding[] = [];
  root.querySelectorAll<HTMLElement | SVGElement>('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) {
      if (a.name.startsWith('data-b-')) bindings.push({ el, attr: a.name.slice(7), key: a.value });
    }
  });
  const texts = Array.from(root.querySelectorAll<HTMLElement>('[data-t]'));
  // Containers that hold buttons go inert while invisible, so Tab never lands on a hidden control.
  const interactive = new Set(bindings.filter((b) => b.attr === 'style' && b.el.querySelector('button')).map((b) => b.el));
  const last = new Map<Binding, string>();

  return function apply(p: number) {
    const raw = computeScene(p, opts) as Record<string, unknown>;
    const vals: Record<string, unknown> = { ...raw };
    // The storyboard's two comparison folders arrive as an array: flatten to cmp0_x / cmp1_x.
    (raw.cmp as Record<string, unknown>[] | undefined)?.forEach((item, i) => {
      for (const k in item) vals[`cmp${i}_${k}`] = item[k];
    });
    for (const b of bindings) {
      const v = vals[b.key];
      if (v == null) continue;
      if (b.attr === 'style' && typeof v === 'object') {
        const st = (b.el as HTMLElement).style as unknown as Record<string, string>;
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          st[k] = typeof val === 'number' && !UNITLESS.has(k) ? `${val}px` : String(val);
        }
        if (interactive.has(b.el)) {
          const op = Number((v as Record<string, unknown>).opacity ?? 1);
          (b.el as HTMLElement).inert = op < 0.05;
        }
      } else {
        const s = String(v);
        if (last.get(b) === s) continue;
        last.set(b, s);
        b.el.setAttribute(b.attr, s);
      }
    }
    for (const t of texts) {
      const v = vals[t.dataset.t!];
      if (v != null && t.textContent !== String(v)) t.textContent = String(v);
    }
    return vals;
  };
}
