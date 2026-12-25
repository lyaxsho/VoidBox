/**
 * A note's bytes are its title, a line of "=", an empty line and the text; without a title just the text.
 * Notes from before kept the title in capitals and a cut-down name, so their real title is put together
 * from both. The server and the app each have this file (backend/src, frontend/src/lib); a test in the app keeps them equal.
 */
/** `named` is false for a note without a title: `title` is then its first line. */
export interface NoteParts { title: string; body: string; named: boolean }

const HEAD = /^([^\n]+)\n(={4,})\n\n?/;
const head = (text: string) => { const m = HEAD.exec(text.slice(0, 2000)); return m && m[2].length === Math.max(4, m[1].length) ? m : null; };
export const baseOf = (name: string) => name.replace(/\.txt$/i, '');
/** The file name a title gave before titles were kept as typed. */
const oldName = (title: string) => title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
/** As the server cleans names, so a title and the name made from it can be compared. */
// eslint-disable-next-line no-control-regex
export const nameFrom = (title: string) => title.replace(/[/\\\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 190).trim();

/** "GOA TRIP PLAN" with the file name "Goa_trip_plan" is "Goa trip plan". */
function recased(stored: string, base: string): string {
  if (stored !== stored.toUpperCase()) return stored;
  let out = '';
  for (let i = 0; i < stored.length; i++) {
    const c = stored[i], n = base[i];
    if (n !== undefined && n !== '_') out += n;
    else out += i && !/\s/.test(stored[i - 1]) || i >= base.length ? c.toLowerCase() : c;
  }
  return out;
}

export function parseNote(name: string, text: string): NoteParts {
  const t = text.replace(/\r\n/g, '\n'), base = baseOf(name), m = head(t);
  if (m) {
    const stored = m[1], body = t.slice(m[0].length);
    if (nameFrom(stored) === base) return { title: stored, body, named: true };
    if (oldName(stored).toLowerCase() === base.toLowerCase()) return { title: recased(stored, base), body, named: true };
    // Renamed since: the new name counts. "note.txt" is the name of a note without a title.
    if (base !== 'note') return { title: base, body, named: true };
  }
  return base === 'note' ? { title: firstLine(t), body: t, named: false } : { title: base, body: t, named: true };
}
/** What a note without a title is called. */
const firstLine = (text: string) => plainText(text).split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 80).trim() || 'Note';

export function formatNote(title: string, body: string): string {
  const t = title.replace(/\s+/g, ' ').trim();
  return t ? `${t}\n${'='.repeat(Math.max(4, t.length))}\n\n${body}` : body;
}
/** Signs on their own ("-", "[ ]", "#") are no words. */
export function wordCount(body: string): number {
  let n = 0;
  for (const [w] of plainText(body).matchAll(/\S+/g)) if (/[\p{L}\p{N}]/u.test(w)) n++;
  return n;
}
/** Markdown's own signs left out, for one line of text. Everything here is bounded: a note can be one very long line. */
export const plainText = (md: string) => md
  .replace(/^[ \t]*(```|~~~).*$/gm, '').replace(/^[ \t]*([-*+]|\d{1,9}[.)])[ \t]+(\[[ xX]\][ \t]+)?/gm, '').replace(/^[ \t]*(#{1,6}|>)[ \t]+/gm, '')
  .replace(/!?\[([^[\]\n]{0,300})\]\([^()\n]{0,1000}\)/g, '$1').replace(/(\*\*|__|~~|`)/g, '').replace(/^[ \t]*([-*_=][ \t]*){3,}$/gm, '');
/** The start of a note, for its card. */
export const SNIPPET = 360;
export function snippetOf(body: string): string {
  const t = body.trim();
  if (t.length <= SNIPPET) return t;
  const cut = t.slice(0, SNIPPET), at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
  return cut.slice(0, at > SNIPPET / 2 ? at : SNIPPET).trimEnd();
}
/** The words around the first place `q` is found in `text` (one line), or null. */
export function matchIn(text: string, q: string): string | null {
  const find = q.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!find) return null;
  const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'), 'i');
  const near = text.search(re);
  if (near < 0) return null;
  const line = plainText(text.slice(Math.max(0, near - 400), near + 800)).replace(/\s+/g, ' ').trim();
  const at = Math.max(0, line.toLowerCase().indexOf(find));
  let from = Math.max(0, at - 40);
  if (from) { const sp = line.indexOf(' ', from); if (sp >= 0 && sp < at) from = sp + 1; }
  return `${from || near > 400 ? '…' : ''}${line.slice(from, from + 160)}${line.length > from + 160 ? '…' : ''}`;
}
/** The file name a title gives; "note.txt" for a note without one. */
export const nameForTitle = (title: string) => `${nameFrom(title) || 'note'}.txt`;
/** What a note is called before its text is here: the title the list has, else its file name without the old "_" and ".txt". */
export const titleOf = (f: { name?: string; note?: { title?: string } }) => f.note?.title || baseOf(f.name || '').replace(/^note$/, 'Note').replace(/_/g, ' ').trim() || 'Note';
