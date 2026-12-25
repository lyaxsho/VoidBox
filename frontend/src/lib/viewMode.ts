// Windows File Explorer style "View" choice (Phase 4): Extra large / Large / Medium / Small icons,
// List, Details. My Drops and Media each remember their own, in localStorage.
import { useCallback, useSyncExternalStore } from 'react';

export type ViewMode = 'xl' | 'lg' | 'md' | 'sm' | 'list' | 'details';
export const VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: 'xl', label: 'Extra large icons' },
  { id: 'lg', label: 'Large icons' },
  { id: 'md', label: 'Medium icons' },
  { id: 'sm', label: 'Small icons' },
  { id: 'list', label: 'List' },
  { id: 'details', label: 'Details' },
];
type Page = 'drops' | 'media';
/** My Drops keeps the name both pages used to share, so nobody's choice there is lost. */
const KEY: Record<Page, string> = { drops: 'vb-view-mode', media: 'vb-view-media' };
const read = (page: Page): ViewMode => {
  try { const v = localStorage.getItem(KEY[page]) as ViewMode; if (VIEW_MODES.some((m) => m.id === v)) return v; } catch { /* private mode */ }
  return 'lg';
};
const mode: Record<Page, ViewMode> = { drops: read('drops'), media: read('media') };
export const viewModeOf = (page: Page) => mode[page];
const subs = new Set<() => void>();
export function setViewMode(page: Page, m: ViewMode) {
  mode[page] = m;
  try { localStorage.setItem(KEY[page], m); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useViewMode(page: Page): [ViewMode, (m: ViewMode) => void] {
  return [useSyncExternalStore(subscribe, () => mode[page], () => mode[page]), useCallback((m: ViewMode) => setViewMode(page, m), [page])];
}
/** Icon views are grids; list + details are rows. */
export const isGridMode = (m: ViewMode) => m === 'xl' || m === 'lg' || m === 'md' || m === 'sm';

// Phase 6: starred folders and drops sort before the rest (View menu switch, on by default).
const STAR_KEY = 'vb-starred-on-top';
let starredOnTop = (() => { try { return localStorage.getItem(STAR_KEY) !== '0'; } catch { return true; } })();
const starSubs = new Set<() => void>();
export function setStarredOnTop(on: boolean) {
  starredOnTop = on;
  try { localStorage.setItem(STAR_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  starSubs.forEach((f) => f());
}
export function useStarredOnTop(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore((f) => { starSubs.add(f); return () => { starSubs.delete(f); }; }, () => starredOnTop, () => starredOnTop), setStarredOnTop];
}
