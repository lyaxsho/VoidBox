/**
 * The note being written, kept in the browser until it is saved. It belongs to the account it was written
 * in: signing out leaves it for that account to come back to, and nobody else gets to see it. A signed-out
 * visitor's note lasts as long as the tab.
 */
import { savedUser } from './account';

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
/** Null removes it. */
export function writeDraft(userId: string | undefined, draft: unknown) {
  try {
    const [s, k] = place(userId);
    if (draft === null) s.removeItem(k); else s.setItem(k, JSON.stringify(draft));
    if (userId) sessionStorage.removeItem(OLD_KEY); // it went along when its writer signed in
  } catch { /* full or blocked */ }
}

let pasted = '';
/** Text pasted on the Upload page: the note editor adds it once its own draft is on screen. */
export const pasteIntoNote = (text: string) => { pasted = text; };
export function takePasted(): string { const text = pasted; pasted = ''; return text; }
