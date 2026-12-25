/**
 * Where a file was opened from: the list it was in, in the order it had there, so the file's page can go to the
 * previous and next one and back to the same place. Only the files' addresses are kept, for this tab; signing
 * out drops them. The page's own history entry names the trail, so a link opened later has none.
 */
import { onLeaveAccount } from './account.ts';

export type Place = 'My Drops' | 'Media' | 'Dashboard';
export interface Trail { id: string; from: Place; /** The page to go back to, with its folder. */ path: string; slugs: string[]; /** Shared by others: these are not in the person's own list. */ theirs?: boolean }

const KEY = 'vb-trail', MOST = 3000;
let now: Trail | null = null;
onLeaveAccount(() => { now = null; try { sessionStorage.removeItem(KEY); } catch { /* blocked */ } });

export const placeOf = (pathname: string): Place => (pathname.startsWith('/media') ? 'Media' : pathname.startsWith('/library') ? 'My Drops' : 'Dashboard');
export const rootOf: Record<Place, string> = { 'My Drops': '/library', Media: '/media', Dashboard: '/dashboard' };

/** Remembers the list `slug` was opened from. Returns what its history entry keeps. */
export function startTrail(slug: string, slugs: string[], more: Pick<Trail, 'from' | 'path' | 'theirs'>): { trail: string } {
  const at = Math.max(0, slugs.indexOf(slug)), from = Math.max(0, Math.min(at - MOST / 2, slugs.length - MOST));
  now = { id: Math.random().toString(36).slice(2), slugs: slugs.includes(slug) ? slugs.slice(from, from + MOST) : [slug], ...more };
  try { sessionStorage.setItem(KEY, JSON.stringify(now)); } catch { /* full or blocked: until a reload, then */ }
  return { trail: now.id };
}
/** The trail the page's history entry names, if it is still the one that is kept and has this file. */
export function trailFor(state: unknown, slug: string): Trail | null {
  const id = (state as { trail?: string } | null)?.trail;
  if (!id) return null;
  if (now?.id !== id) { try { now = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { now = null; } }
  return now?.id === id && Array.isArray(now.slugs) && now.slugs.includes(slug) ? now : null;
}
