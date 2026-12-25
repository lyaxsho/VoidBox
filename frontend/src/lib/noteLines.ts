/** The first lines of a note, for its card and its row in a list. */
import { plainText } from './noteText.ts';

interface Line { kind: 'head' | 'on' | 'off' | 'dot' | ''; text: string }
export function noteLines(snippet: string, most = 9): Line[] {
  const out: Line[] = [];
  for (const raw of snippet.split('\n')) {
    if (out.length === most) break;
    const box = /^\s*[-*+]\s+\[([ xX])\]\s+/.exec(raw), kind = /^\s*#{1,6}\s/.test(raw) ? 'head' : box ? (box[1] === ' ' ? 'off' : 'on') : /^\s*[-*+]\s+/.test(raw) ? 'dot' : '';
    if (/^[\s|:-]+$/.test(raw)) continue; // a line, or the one under a table's header
    const number = kind ? '' : /^\s*(\d{1,9}[.)])\s+/.exec(raw)?.[1] ?? '', text = plainText(/^\s*\|.*\|\s*$/.test(raw) ? raw.trim().slice(1, -1).split('|').map((c) => c.trim()).filter(Boolean).join(' · ') : raw).trim();
    if (text) out.push({ kind, text: `${kind === 'dot' ? '• ' : number && `${number} `}${text}` });
  }
  return out;
}
/** One line of text for a row in a list: headings left out, unless there is nothing else. */
export function noteLine(snippet: string): string {
  const all = noteLines(snippet), text = all.filter((l) => l.kind !== 'head');
  return (text.length ? text : all).map((l) => l.text).join(' · ');
}
