// Phase 4 playback positions (backend mediaLibrary.ts): resume, Continue watching, watch bars.
import { useEffect, useSyncExternalStore } from 'react';
import { onLeaveAccount, sameAccount } from './account';
import { BASE_URL, authHeader } from './api';
import type { FileItem } from '../types';

export interface Pos { p: number; d: number; f: boolean }
export type ContinueItem = FileItem & { slug: string; position: number; duration: number; has_thumbnail?: boolean };
interface State { positions: Record<string, Pos>; cont: ContinueItem[]; loaded: boolean }

let state: State = { positions: {}, cont: [], loaded: false };
const subs = new Set<() => void>();
const set = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
let inflight: Promise<void> | null = null;
onLeaveAccount(() => { inflight = null; set({ positions: {}, cont: [], loaded: false }); });

const signedIn = () => !!localStorage.getItem('voidbox_token');

export function refreshPlayback(): Promise<void> {
  if (!signedIn()) return Promise.resolve();
  if (inflight) return inflight;
  const same = sameAccount();
  const run: Promise<void> = fetch(`${BASE_URL}/playback`, { headers: authHeader() })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j && same()) set({ positions: j.positions || {}, cont: j.continue || [], loaded: true }); })
    .catch(() => {})
    .finally(() => { if (inflight === run) inflight = null; });
  return (inflight = run);
}

/** All positions + Continue watching row; loads once per session, refreshed after saves. */
export function usePlayback() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => { if (!s.loaded) void refreshPlayback(); }, [s.loaded]);
  return s;
}

export async function getPosition(slug: string): Promise<{ position: number; duration: number; finished: boolean } | null> {
  if (!signedIn()) return null;
  try {
    const r = await fetch(`${BASE_URL}/playback/${encodeURIComponent(slug)}`, { headers: authHeader() });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** Save a position. keepalive survives page close (sendBeacon can't send the auth header). */
export function savePosition(slug: string, position: number, duration: number, keepalive = false) {
  if (!signedIn() || !(position >= 0)) return;
  const finished = duration > 0 && position / duration >= 0.95;
  if (!finished && position < 5) return; // startup t=0: keep the old position
  set({ positions: { ...state.positions, [slug]: finished ? { p: 0, d: duration, f: true } : { p: position, d: duration, f: false } } });
  void fetch(`${BASE_URL}/playback/${encodeURIComponent(slug)}`, {
    method: 'PUT', keepalive,
    headers: { ...authHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ position, duration }),
  }).catch(() => {});
}

/** Remove from Continue watching; returns an undo. */
export function hideFromContinue(slug: string): () => void {
  const item = state.cont.find((c) => c.slug === slug);
  set({ cont: state.cont.filter((c) => c.slug !== slug) });
  void fetch(`${BASE_URL}/playback/${encodeURIComponent(slug)}`, { method: 'DELETE', headers: authHeader() }).catch(() => {});
  const same = sameAccount();
  return () => {
    if (!item || !same()) return;
    set({ cont: [item, ...state.cont].sort((a, b) => String((b as any).watched_at).localeCompare(String((a as any).watched_at))) });
    savePosition(slug, item.position, item.duration);
  };
}

export function fmtTime(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

/** "41 min left" / "2 h 5 min left". */
export function leftLabel(p: Pos | { position: number; duration: number }): string {
  const pos = 'p' in p ? p.p : p.position, d = 'd' in p ? p.d : p.duration;
  const left = Math.max(0, d - pos);
  const m = Math.ceil(left / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min left` : `${Math.max(1, m)} min left`;
}
