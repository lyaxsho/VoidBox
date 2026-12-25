/**
 * Lines of text of which only the ones on screen (and a few around them) are drawn, so a big file opens at once.
 * Lines wrap, so their heights differ: they are drawn in blocks, and a block that isn't drawn is as high as it was,
 * or as high as its length says. A very long line is cut into parts that follow each other.
 */
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';

const BLOCK = 50, PART = 4000, EDGE = 1200;
export interface LineViewHandle { /** Brings a line into view; `at` is the place in it. */ reveal: (line: number, at?: number) => void; toStart: () => void }
interface Props {
  /** The lines that show, by number, and how many letters each has. */
  lines: ArrayLike<number>;
  lengthOf: (line: number) => number;
  /** Draws a line, or the part of it between two places. `first`: its start. */
  draw: (line: number, from: number, to: number, first: boolean) => ReactNode;
  className: string;
  label: string;
  handle?: Ref<LineViewHandle>;
}

export default function LineView({ lines, lengthOf, draw, className, label, handle }: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Which line, and which part of it, each row shows. Rows of one part need no list of their own.
  const parts = useMemo(() => {
    const line: number[] = [], from: number[] = [];
    let long = false;
    for (let i = 0; i < lines.length; i++) {
      const n = lengthOf(lines[i]);
      for (let at = 0; at === 0 || at < n; at += PART) { line.push(lines[i]); from.push(at); if (at) long = true; }
    }
    return { line, from, long };
  }, [lines, lengthOf]);
  const count = parts.line.length, blocks = Math.ceil(count / BLOCK);
  const heights = useRef<number[]>([]), wide = useRef(0), was = useRef<typeof parts | null>(null);
  if (was.current !== parts) { // folded or opened: what is above the first change keeps its height
    const old = was.current;
    let same = 0;
    if (old) while (same < count && same < old.line.length && old.line[same] === parts.line[same] && old.from[same] === parts.from[same]) same++;
    heights.current.length = Math.min(heights.current.length, Math.floor(same / BLOCK));
    was.current = parts;
  }
  const [view, setView] = useState({ top: 0, height: 700, perLine: 90, row: 22 });
  const [, redraw] = useState(0);
  const wanted = useRef<{ line: number; at: number } | null>(null);
  const guess = (b: number) => {
    let rows = 0;
    for (let i = b * BLOCK; i < Math.min(count, (b + 1) * BLOCK); i++) rows += Math.max(1, Math.ceil(Math.min(PART, lengthOf(parts.line[i]) - parts.from[i]) / view.perLine));
    return rows * view.row;
  };
  // Guesses are kept too: they are asked for on every scroll.
  const guesses = useMemo(() => new Map<number, number>(), [parts, view.perLine, view.row]); // eslint-disable-line react-hooks/exhaustive-deps
  const heightOf = (b: number) => heights.current[b] ?? guesses.get(b) ?? (guesses.set(b, guess(b)), guesses.get(b)!);

  let first = 0, above = 0, last = 0, y = 0;
  for (let b = 0; b < blocks; b++) {
    const h = heightOf(b);
    if (y + h < view.top - EDGE) { first = b + 1; above = y + h; }
    if (y < view.top + view.height + EDGE) last = b;
    y += h;
  }
  first = Math.min(first, Math.max(0, blocks - 1));
  if (first > last) last = first;
  let below = 0;
  for (let b = last + 1; b < blocks; b++) below += heightOf(b);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => {
      const probe = el.querySelector<HTMLElement>('.vv-probe'), text = el.querySelector<HTMLElement>('.c') ?? el, one = probe?.getBoundingClientRect();
      if (el.clientWidth !== wide.current) { heights.current = []; wide.current = el.clientWidth; }
      setView((v) => {
        const next = { ...v, height: el.clientHeight || v.height, ...(one?.width && { perLine: Math.max(8, Math.floor(text.clientWidth / (one.width / 10))), row: one.height || v.row }) };
        return next.height === v.height && next.perLine === v.perLine && next.row === v.row ? v : next;
      });
    };
    size();
    const watch = new ResizeObserver(size);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // Real heights once drawn, after every render: it stops by itself when they are known. What is above the screen must not push the text away when it turns out higher or lower.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let moved = 0, changed = false, top = above;
    for (const d of el.querySelectorAll<HTMLElement>('[data-block]')) {
      const b = Number(d.dataset.block), h = d.offsetHeight, had = heightOf(b);
      if (h && Math.abs(h - had) > 0.5) { heights.current[b] = h; changed = true; if (top + had <= el.scrollTop) moved += h - had; }
      top += had;
    }
    const to = wanted.current;
    if (to) {
      const rows = [...el.querySelectorAll<HTMLElement>(`[data-line="${to.line}"]`)], row = rows.filter((r) => Number(r.dataset.from) <= to.at).pop();
      if (row) {
        wanted.current = null;
        const mark = row.querySelector<HTMLElement>('mark.now') ?? row, a = mark.getBoundingClientRect(), v = el.getBoundingClientRect();
        // The app is drawn at 0.9: places on screen are turned back into the box's own lengths.
        const scale = v.height && el.offsetHeight ? v.height / el.offsetHeight : 1;
        if (a.top < v.top + 40 || a.bottom > v.bottom - 40) el.scrollTop += (a.top - v.top) / scale - el.clientHeight / 3;
      }
    } else if (moved) el.scrollTop += moved;
    if (changed) redraw((n) => n + 1);
  });
  useImperativeHandle(handle, () => ({
    toStart: () => { if (box.current) box.current.scrollTop = 0; setView((v) => ({ ...v, top: 0 })); },
    reveal: (line, at = 0) => {
      wanted.current = { line, at };
      // The rows are in order of their lines.
      let a = 0, b = count;
      while (a < b) { const m = (a + b) >> 1; if (parts.line[m] < line || (parts.line[m] === line && parts.from[m] + PART <= at)) a = m + 1; else b = m; }
      const block = Math.floor(Math.min(a, Math.max(0, count - 1)) / BLOCK);
      if (block < first || block > last) {
        let top = 0;
        for (let i = 0; i < block; i++) top += heightOf(i);
        if (box.current) box.current.scrollTop = top;
        setView((v) => ({ ...v, top }));
      } else redraw((n) => n + 1);
    },
  }));
  useEffect(() => { if (box.current && box.current.scrollTop > above + y) box.current.scrollTop = 0; }, [parts]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows: ReactNode[] = [];
  for (let b = first; b <= last && b < blocks; b++) {
    const list: ReactNode[] = [];
    for (let i = b * BLOCK; i < Math.min(count, (b + 1) * BLOCK); i++) {
      const from = parts.from[i], line = parts.line[i];
      list.push(<div key={i} className="l" data-line={line} data-from={from}>{draw(line, from, from + PART, !from)}</div>);
    }
    rows.push(<div key={b} data-block={b}>{list}</div>);
  }
  return (
    <div ref={box} className={className} tabIndex={0} role="region" aria-label={label}
      onScroll={(e) => { const top = e.currentTarget.scrollTop, height = e.currentTarget.clientHeight || 700; setView((v) => (Math.abs(v.top - top) < 200 && v.height === height ? v : { ...v, top, height })); }}>
      <span className="vv-probe" aria-hidden="true">0000000000</span>
      <div style={{ height: above }} />
      {rows}
      <div style={{ height: below }} />
    </div>
  );
}
