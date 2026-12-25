/** Every place `q` is found in a list of lines, capital letters or not. */
export interface Hit { line: number; from: number; to: number }
export const MOST_HITS = 10_000;
export function findIn(count: number, lineAt: (i: number) => string, q: string, most = MOST_HITS): Hit[] {
  const hits: Hit[] = [], low = q.toLowerCase();
  if (!low) return hits;
  for (let i = 0; i < count && hits.length < most; i++) {
    const text = lineAt(i).toLowerCase();
    for (let at = text.indexOf(low); at >= 0 && hits.length < most; at = text.indexOf(low, at + low.length)) hits.push({ line: i, from: at, to: at + low.length });
  }
  return hits;
}
/** The first hit on `line`, or -1. Hits are in order. */
export function firstOn(hits: Hit[], line: number): number {
  let a = 0, b = hits.length;
  while (a < b) { const m = (a + b) >> 1; if (hits[m].line < line) a = m + 1; else b = m; }
  return hits[a]?.line === line ? a : -1;
}
/** Words as people count them: signs on their own are none. */
export function countWords(text: string): number {
  let n = 0;
  for (const [w] of text.matchAll(/\S+/g)) if (/[\p{L}\p{N}]/u.test(w)) n++;
  return n;
}
/** A line break at the very end closes the last line; it doesn't start another one. */
export const textLines = (text: string) => (text ? text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n') : []);
/** 0, 1, 2… */
export const range = (n: number) => { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = i; return a; };
