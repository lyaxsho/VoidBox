// Windows File Explorer style "View" choice (Phase 4): Extra large / Large / Medium / Small icons,
// List, Details. Shared by My Drops and Media, remembered in localStorage.
import { useSyncExternalStore } from 'react';

export type ViewMode = 'xl' | 'lg' | 'md' | 'sm' | 'list' | 'details';
export const VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: 'xl', label: 'Extra large icons' },
  { id: 'lg', label: 'Large icons' },
  { id: 'md', label: 'Medium icons' },
  { id: 'sm', label: 'Small icons' },
  { id: 'list', label: 'List' },
  { id: 'details', label: 'Details' },
];
const KEY = 'vb-view-mode';
const read = (): ViewMode => {
  try { const v = localStorage.getItem(KEY) as ViewMode; if (VIEW_MODES.some((m) => m.id === v)) return v; } catch { /* private mode */ }
  return 'lg';
};
let mode: ViewMode = read();
const subs = new Set<() => void>();
export function setViewMode(m: ViewMode) {
  mode = m;
  try { localStorage.setItem(KEY, m); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useViewMode(): [ViewMode, (m: ViewMode) => void] {
  return [useSyncExternalStore(subscribe, () => mode, () => mode), setViewMode];
}
/** Icon views are grids; list + details are rows. */
export const isGridMode = (m: ViewMode) => m === 'xl' || m === 'lg' || m === 'md' || m === 'sm';
