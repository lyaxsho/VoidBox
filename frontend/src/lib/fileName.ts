/** Checks a file name typed by the user (Rename), before the server cleans it. */
import { titleOf } from './noteText.ts';

export const MAX_FILE_NAME = 200; // the server cuts longer names

/** One line, single spaces: what the server stores. */
export const tidyName = (name: string) => name.replace(/\s+/g, ' ').trim();

/** Why this name can't be used, or null. */
export function nameProblem(name: string): string | null {
  if (/[/\\]/.test(name)) return 'A name can’t contain / or \\';
  if (tidyName(name).length > MAX_FILE_NAME) return `A name can have up to ${MAX_FILE_NAME} characters. This one has ${tidyName(name).length}.`;
  return null;
}

/** ".pdf", or '' when there is none ("notes", ".env", "plan v1.2"). */
export function extensionOf(name: string): string {
  const m = /[^.](\.[a-z0-9]{1,10})$/i.exec(name.trim());
  return m && /[a-z]/i.test(m[1]) ? m[1].toLowerCase() : '';
}

/** Set when renaming would change or drop the file type. */
export function typeChange(from: string, to: string): { from: string; to: string } | null {
  const a = extensionOf(from), b = extensionOf(to);
  return a && a !== b ? { from: a, to: b } : null;
}

type Segmenter = new () => { segment(s: string): Iterable<{ segment: string }> };
/** Letters as people count them; older browsers count code points. */
const letters = (s: string): string[] => {
  const Segments = (Intl as unknown as { Segmenter?: Segmenter }).Segmenter;
  return Segments ? Array.from(new Segments().segment(s), (x) => x.segment) : Array.from(s);
};
/** A long name in two parts for one line: the start, which may be shortened, and the end, which always shows (the
 *  last six letters and the type), so "IMG_2026 (1).jpg" and "IMG_2026 (2).jpg" stay apart. */
export function nameParts(name: string): [start: string, end: string] {
  const type = /[^.](\.[a-z0-9]{1,10})$/i.exec(name)?.[1] ?? '';
  const base = letters(type ? name.slice(0, -type.length) : name);
  return base.length < 10 ? [name, ''] : [base.slice(0, -6).join(''), base.slice(-6).join('') + type];
}
/** Where a match lies across the cut between those two parts: [from, to] in the whole name. */
export function matchAcross(name: string, cut: number, query: string): [from: number, to: number] | null {
  const from = name.toLowerCase().indexOf(query, Math.max(0, cut - query.length + 1));
  return from >= 0 && from < cut ? [from, from + query.length] : null;
}
/** What a file is called on screen: a note goes by its title. */
export const shownName = (f: { type?: string; name?: string; note?: { title?: string } }) => (f.type === 'note' ? titleOf(f) : f.name || '');
