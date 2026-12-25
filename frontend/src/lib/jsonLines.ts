/**
 * JSON as lines, one value on each, without building the values: numbers, repeated keys and their order stay
 * exactly as the file has them. Only positions in the text are kept, so a file with a million values is fine.
 */
import { range } from './find.ts';

export const VALUE = { string: 0, number: 1, word: 2, open: 3, close: 4, empty: 5 } as const;
export interface JsonLines {
  text: string;
  count: number;
  kind: number[];
  depth: number[];
  /** The key's place in the text (with its quotes); -1 when there is none. */
  keyFrom: number[]; keyTo: number[];
  from: number[]; to: number[];
  /** For a line that opens: the line that closes it, and how much is inside. */
  end: number[]; inside: number[];
  comma: boolean[];
}
export interface JsonMistake { at: number; line: number; character: number }

const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;
const isDigit = (c: number) => c >= 48 && c <= 57;
class Mistake extends Error { at: number; constructor(at: number) { super(); this.at = at; } }

function stringEnd(t: string, i: number): number {
  for (let j = i + 1; j < t.length; j++) {
    const c = t.charCodeAt(j);
    if (c === 34) return j + 1;
    if (c < 32) throw new Mistake(j);
    if (c === 92) {
      const e = t[++j];
      if (e === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(t.slice(j + 1, j + 5))) throw new Mistake(j); j += 4; }
      else if (e === undefined || !'"\\/bfnrt'.includes(e)) throw new Mistake(Math.min(j, t.length));
    }
  }
  throw new Mistake(t.length);
}
function numberEnd(t: string, i: number): number {
  let j = i;
  const digits = () => { if (!isDigit(t.charCodeAt(j))) throw new Mistake(j); while (isDigit(t.charCodeAt(j))) j++; };
  if (t[j] === '-') j++;
  if (t[j] === '0') j++; else digits();
  if (t[j] === '.') { j++; digits(); }
  if (t[j] === 'e' || t[j] === 'E') { j++; if (t[j] === '+' || t[j] === '-') j++; digits(); }
  return j;
}

export function jsonLines(text: string): JsonLines | JsonMistake {
  const o: JsonLines = { text, count: 0, kind: [], depth: [], keyFrom: [], keyTo: [], from: [], to: [], end: [], inside: [], comma: [] };
  const open: number[] = [];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0, keyFrom = -1, keyTo = -1;
  const skip = () => { while (isSpace(text.charCodeAt(i))) i++; };
  const line = (kind: number, from: number, to: number, depth = open.length) => {
    o.kind.push(kind); o.depth.push(depth); o.keyFrom.push(keyFrom); o.keyTo.push(keyTo); o.from.push(from); o.to.push(to); o.end.push(-1); o.inside.push(0); o.comma.push(false);
    keyFrom = keyTo = -1;
    return o.count++;
  };
  const key = () => {
    if (text[i] !== '"') throw new Mistake(i);
    const to = stringEnd(text, i);
    keyFrom = i; keyTo = i = to;
    skip();
    if (text[i] !== ':') throw new Mistake(i);
    i++; skip();
  };
  try {
    skip();
    for (;;) {
      // One value starts here.
      const c = text[i], start = i;
      let done = true;
      if (open.length) o.inside[open[open.length - 1]]++;
      if (c === '{' || c === '[') {
        const shut = c === '{' ? '}' : ']';
        i++; skip();
        if (text[i] === shut) { i++; line(VALUE.empty, start, i); }
        else { open.push(line(VALUE.open, start, start + 1)); if (c === '{') key(); done = false; }
      } else if (c === '"') line(VALUE.string, start, i = stringEnd(text, i));
      else if (c === '-' || isDigit(text.charCodeAt(i))) line(VALUE.number, start, i = numberEnd(text, i));
      else {
        const word = ['true', 'false', 'null'].find((w) => text.startsWith(w, i));
        if (!word) throw new Mistake(i);
        line(VALUE.word, start, i += word.length);
      }
      // Then what follows it: more of the same, or the end of what it is in.
      while (done) {
        skip();
        if (!open.length) { if (i < text.length) throw new Mistake(i); return o; }
        const top = open[open.length - 1], object = text[o.from[top]] === '{';
        if (text[i] === ',') { o.comma[o.count - 1] = true; i++; skip(); if (object) key(); break; }
        if (text[i] !== (object ? '}' : ']')) throw new Mistake(i);
        open.pop();
        o.end[top] = line(VALUE.close, i, i + 1);
        i++;
      }
    }
  } catch (e) {
    if (!(e instanceof Mistake)) throw e;
    const before = text.slice(0, e.at), at = before.lastIndexOf('\n') + 1;
    let line = 1;
    for (let n = before.indexOf('\n'); n >= 0; n = before.indexOf('\n', n + 1)) line++;
    return { at: e.at, line, character: e.at - at + 1 - (at === 0 && text.charCodeAt(0) === 0xfeff ? 1 : 0) };
  }
}

export interface Piece { text: string; kind: '' | 'k' | 's' | 'd' | 'b' }
/** One line as it is written, in coloured pieces. */
export function linePieces(o: JsonLines, i: number): Piece[] {
  const kind = o.kind[i], out: Piece[] = [];
  if (o.depth[i]) out.push({ text: '  '.repeat(o.depth[i]), kind: '' });
  if (o.keyFrom[i] >= 0) out.push({ text: o.text.slice(o.keyFrom[i], o.keyTo[i]), kind: 'k' }, { text: ': ', kind: '' });
  const value = kind === VALUE.empty ? (o.text[o.from[i]] === '{' ? '{}' : '[]') : o.text.slice(o.from[i], o.to[i]);
  out.push({ text: value, kind: kind === VALUE.string ? 's' : kind === VALUE.number ? 'd' : kind === VALUE.word ? 'b' : '' });
  if (o.comma[i]) out.push({ text: ',', kind: '' });
  return out;
}
export const lineText = (o: JsonLines, i: number) => linePieces(o, i).map((p) => p.text).join('');
/** How long the line is, without writing it. */
export const lineLength = (o: JsonLines, i: number) => 2 * o.depth[i] + (o.keyFrom[i] < 0 ? 0 : o.keyTo[i] - o.keyFrom[i] + 2) + (o.kind[i] === VALUE.empty ? 2 : o.to[i] - o.from[i]) + (o.comma[i] ? 1 : 0);
/** "3 keys", "1 item". */
export const insideText = (o: JsonLines, i: number) => { const n = o.inside[i], key = o.text[o.from[i]] === '{'; return `${n.toLocaleString()} ${key ? (n === 1 ? 'key' : 'keys') : n === 1 ? 'item' : 'items'}`; };
/** What shows with some lines folded: a folded line keeps the line that closes it. */
export function openLines(o: JsonLines, shut: Set<number>): ArrayLike<number> {
  if (!shut.size) return range(o.count);
  const out: number[] = [];
  for (let i = 0; i < o.count; i++) { out.push(i); if (shut.has(i)) i = o.end[i] - 1; }
  return out;
}
