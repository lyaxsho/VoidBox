/** Saving, versions and search of notes (backend/src/notes.ts). */
import { BASE_URL, authHeader } from './api';
import { baseOf, formatNote, nameForTitle, parseNote, type NoteParts } from './noteText';
import { keepNoteContent } from './previewCache';
import { engine, entries } from './vault';

export class NoteError extends Error {
  code?: string; rev?: number; edited_at?: string | null;
  constructor(message: string, more: { code?: string; rev?: number; edited_at?: string | null } = {}) { super(message); Object.assign(this, more); }
}
const LOCKED = 'This note is locked. Unlock your encrypted folders first.';
/** As the server has it (NOTES.bytes in limits.ts): it takes anything smaller. */
const MOST = 10 * 1024 * 1024;
export interface Saved { rev: number; edited_at: string; size: number; name: string; text: string }

/** `base`: the version the edit was made on. If somebody saved since, this throws with code "changed" and nothing is overwritten.
 *  An encrypted note only ever leaves sealed: while it is locked this throws before anything is sent. */
export async function saveNote(slug: string, base: number, name: string, before: NoteParts, after: { title: string; body: string }, encrypted: boolean): Promise<Saved> {
  if (encrypted && !entries.has(slug)) throw new NoteError(LOCKED, { code: 'locked' });
  const title = after.title.replace(/\s+/g, ' ').trim();
  // The name follows the title, unless it says the same already (also "trip.md", which keeps its ending).
  const next = title === baseOf(name) || (!title && !before.named) ? name : nameForTitle(title);
  const text = formatNote(title, after.body);
  const file = new File([text], next, { type: 'text/plain' });
  // Refused here: the server would hang up on it, which looks like being offline.
  if (file.size >= MOST) throw tooLarge();
  const form = new FormData();
  form.append('base', String(base));
  let sealed: Awaited<ReturnType<Awaited<ReturnType<typeof engine>>['sealNote']>> | null = null;
  if (encrypted) {
    sealed = await (await engine()).sealNote(slug, file).catch(() => { throw new NoteError(LOCKED, { code: 'locked' }); });
    if (sealed.bytes.size >= MOST) throw tooLarge();
    form.append('enc', JSON.stringify(sealed.enc));
    form.append('file', sealed.bytes, sealed.name);
  } else {
    form.append('name', next);
    form.append('file', file, next);
  }
  let res: Response;
  try { res = await fetch(`${BASE_URL}/notes/${encodeURIComponent(slug)}`, { method: 'POST', headers: authHeader(), body: form }); } catch { throw new NoteError('You’re offline.', { code: 'offline' }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new NoteError(data.error || 'The server couldn’t save the note.', data);
  await sealed?.done(data.rev);
  if (!encrypted || entries.has(slug)) keepNoteContent(slug, data.rev, text); // locked meanwhile: saved all the same
  return { rev: data.rev, edited_at: data.edited_at, size: file.size, name: next, text };
}

const tooLarge = () => new NoteError('Notes can be up to 10 MB.', { code: 'too_large' });

export interface Version { rev: number; saved_at: string; size: number; words: number | null; name?: string; current?: boolean; until?: string }
async function get(path: string): Promise<Response> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: authHeader() });
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw new NoteError(data.error || 'Something went wrong. Try again.', data); }
  return res;
}
export const listVersions = async (slug: string): Promise<Version[]> => (await (await get(`/notes/${encodeURIComponent(slug)}/versions`)).json()).versions;
/** An older version's title and text. */
export async function readVersion(slug: string, v: Version, encrypted: boolean): Promise<NoteParts> {
  const res = await get(`/notes/${encodeURIComponent(slug)}/versions/${v.rev}`);
  if (!encrypted) return parseNote(v.name ?? 'note.txt', await res.text());
  const { name, text } = await (await engine()).openVersion(slug, new Uint8Array(await res.arrayBuffer()));
  return parseNote(name, text);
}

/** The person's own plain notes that hold these words, with the words around the first place. */
export const searchNotes = async (q: string, signal?: AbortSignal): Promise<{ slug: string; match: string | null }[]> => {
  const res = await fetch(`${BASE_URL}/note-search?q=${encodeURIComponent(q)}`, { headers: authHeader(), signal });
  if (!res.ok) throw new NoteError('Couldn’t search inside your notes.');
  return (await res.json()).notes;
};
