/**
 * The note being written, kept in the browser until it is saved. It belongs to the account it was written
 * in: signing out leaves it for that account to come back to, and nobody else gets to see it. A signed-out
 * visitor's note lasts as long as the tab.
 */
import { savedUser } from './account.ts';

const OLD_KEY = 'vb-note-draft';
const keyFor = (userId: string) => `vb-note-draft:${userId}`;
/** Drafts for encrypted folders are kept apart and sealed. */
export const sealedKey = (userId?: string) => `vb-note-draft-sealed:${userId ?? ''}`;

// Drafts from before had one key for everybody: it goes to the account that is signed in now, or to nobody.
try {
  const old = localStorage.getItem(OLD_KEY), id = savedUser()?.id;
  if (old && id && localStorage.getItem('voidbox_token') && !localStorage.getItem(keyFor(id))) localStorage.setItem(keyFor(id), old);
  localStorage.removeItem(OLD_KEY);
} catch { /* blocked */ }

const place = (userId?: string): [Storage, string] => (userId ? [localStorage, keyFor(userId)] : [sessionStorage, OLD_KEY]);
export function readDraft<T>(userId?: string): T | null {
  try { const [s, k] = place(userId); return JSON.parse(s.getItem(k) || 'null'); } catch { return null; }
}
/** Null removes it. False: this browser didn't keep it (full or blocked). */
export function writeDraft(userId: string | undefined, draft: unknown): boolean {
  try {
    const [s, k] = place(userId);
    if (draft === null) s.removeItem(k); else s.setItem(k, JSON.stringify(draft));
    if (userId) sessionStorage.removeItem(OLD_KEY); // it went along when its writer signed in
    return true;
  } catch { return false; }
}

/** An edit of a note that exists, until it is saved: on this device, for the account that wrote it. An encrypted note's is sealed (engine sealDraft). */
export interface NoteEdit { title: string; body: string; /** The version it was made on. */ base: number; at: number }
export const editKey = (userId: string, slug: string) => `vb-note-edit:${userId}:${slug}`;
type Kept = NoteEdit | { sealed: { head: string; box: string }; at: number };
export function readEdit(userId: string, slug: string): Kept | null {
  try {
    const v = JSON.parse(localStorage.getItem(editKey(userId, slug)) || 'null');
    return v && typeof v.at === 'number' && (v.sealed || (typeof v.title === 'string' && typeof v.body === 'string' && typeof v.base === 'number')) ? v : null;
  } catch { return null; }
}
export function writeEdit(userId: string, slug: string, edit: Kept | null): boolean {
  try {
    if (edit) localStorage.setItem(editKey(userId, slug), JSON.stringify(edit)); else localStorage.removeItem(editKey(userId, slug));
    return true;
  } catch { return false; }
}

let pasted = '';
/** Text pasted on the Upload page: the note editor adds it once its own draft is on screen. */
export const pasteIntoNote = (text: string) => { pasted = text; };
export function takePasted(): string { const text = pasted; pasted = ''; return text; }
