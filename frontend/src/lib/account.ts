/**
 * Which account this browser holds data for. Lists, previews, searches and settings are kept in many
 * places; each registers here what it has to forget, and all of it goes when the account does: signing
 * out, switching, or an ended login found out later (also in another tab).
 */
const USER_KEY = 'voidbox_user';

export function savedUser(): { id?: string } | null {
  try {
    const u = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
    return u && typeof u === 'object' ? u : null;
  } catch { return null; }
}

let current: string | null = savedUser()?.id ?? null;
let left = 0;
const forget = new Set<(id: string) => void>();

/** Call `fn` with the id of the account being left. Returns how to stop. */
export function onLeaveAccount(fn: (id: string) => void) { forget.add(fn); return () => { forget.delete(fn); }; }
/** Ask before a request, call after it: false when the answer belongs to an account that is gone. */
export function sameAccount(): () => boolean { const then = left; return () => then === left; }

export function setAccount(id: string | null) {
  if (id === current) return;
  const before = current;
  current = id;
  if (!before) return; // what a signed-out visitor had on screen stays theirs when they sign in
  left++;
  for (const fn of [...forget]) { try { fn(before); } catch (e) { console.warn('[account]', (e as Error)?.message); } }
  forgetStored(before);
}

/** Kept in the browser by code that may not even be loaded now. Preferences of the device itself stay (theme, volume, view). */
const LOCAL = ['vb-upload-access', 'vb-dup-mode', 'vb-upload-in-order', 'vb-folder-cards'];
const TAB = ['vb-tile-aspects', 'voidbox-trash-undo', 'vb-upload-folder-id', 'vb-upload-expiry', 'vb-upload-expiry-date', 'vb-downloads'];
const TAB_PREFIXES = ['vb-thumb:', 'vb-link-grant:'];
export const linksKey = (id: string) => `vb-links-${id}`;
const RESUMABLE = 'vb-resumable-v1';

function forgetStored(id: string) {
  try {
    for (const k of [...LOCAL, linksKey(id)]) localStorage.removeItem(k);
    const uploads = JSON.parse(localStorage.getItem(RESUMABLE) || '{}');
    const others = Object.entries(uploads).filter(([, s]) => (s as any)?.userId && (s as any).userId !== id);
    if (others.length) localStorage.setItem(RESUMABLE, JSON.stringify(Object.fromEntries(others))); else localStorage.removeItem(RESUMABLE);
  } catch { /* blocked */ }
  try {
    for (const k of TAB) sessionStorage.removeItem(k);
    for (const k of keysOf(sessionStorage)) if (TAB_PREFIXES.some((p) => k.startsWith(p))) sessionStorage.removeItem(k);
  } catch { /* blocked */ }
}
const keysOf = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i) ?? '');

const LINKS_KEEP_MS = 24 * 60 * 60 * 1000;
/** At start: links of any account that are past their day. Nobody else would look at them again. */
export function sweepStored() {
  try {
    for (const k of keysOf(localStorage)) {
      if (!k.startsWith('vb-links-')) continue;
      let live = false;
      try { live = (JSON.parse(localStorage.getItem(k) || '[]') as { at: number }[]).some((l) => Date.now() - l.at < LINKS_KEEP_MS); } catch { /* unreadable */ }
      if (!live) localStorage.removeItem(k);
    }
  } catch { /* blocked */ }
}
sweepStored();
