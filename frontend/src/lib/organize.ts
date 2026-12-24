/**
 * organize.ts — Phase 6 client: saved searches (store), duplicate checks + instant copy, and
 * organisation export/import. Server: backend/src/organize.ts.
 */
import { useSyncExternalStore } from 'react';
import { onLeaveAccount, sameAccount } from './account';
import { BASE_URL, authHeader } from './api';

export class OrgApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { ...authHeader(), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new OrgApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code);
  return data as T;
}

// ── Smart views ─────────────────────────────────────────────────────────────────────────────────

export type SmartView = 'recent' | 'large' | 'old' | 'duplicates' | 'untagged';
export const SMART_VIEWS: { id: SmartView; label: string; sub: string }[] = [
  { id: 'recent', label: 'Recent', sub: 'Added in the last 7 days' },
  { id: 'large', label: 'Large', sub: 'Over 100 MB, largest first' },
  { id: 'old', label: 'Old', sub: 'Added over a year ago' },
  { id: 'duplicates', label: 'Duplicates', sub: 'Same contents, any name' },
  { id: 'untagged', label: 'Untagged', sub: 'Drops without tags' },
];
const DAY = 86_400_000;
export const LARGE_BYTES = 100 * 1024 * 1024;
type Row = { size?: number; created_at?: string; uploadedAt?: Date | string; tags?: string[]; sha256?: string; type?: string };
const added = (f: Row) => new Date(f.created_at || f.uploadedAt || 0).getTime();
/** Keys (sha256:size) that appear more than once in the list. */
export function duplicateKeys(rows: Row[]): Set<string> {
  const seen = new Map<string, number>();
  for (const f of rows) if (f.sha256) { const k = `${f.sha256}:${f.size}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
}
export function smartMatch(view: SmartView, f: Row, dupes: Set<string>, now = Date.now()): boolean {
  switch (view) {
    case 'recent': return now - added(f) < 7 * DAY;
    case 'large': return (f.size ?? 0) > LARGE_BYTES;
    case 'old': return now - added(f) > 365 * DAY;
    case 'duplicates': return !!f.sha256 && dupes.has(`${f.sha256}:${f.size}`);
    case 'untagged': return !(f.tags?.length);
  }
}

// ── Saved searches ──────────────────────────────────────────────────────────────────────────────

export interface SavedQuery { q?: string; kind?: string; tags?: string[]; folder_id?: string; sort?: string; smart?: SmartView }
export interface SavedSearch { id: string; name: string; query: SavedQuery; created_at: string }

type State = { searches: SavedSearch[]; loaded: boolean };
let state: State = { searches: [], loaded: false };
const subs = new Set<() => void>();
const emit = (next: Partial<State>) => { state = { ...state, ...next }; subs.forEach((f) => f()); };
let inflight: Promise<void> | null = null;
onLeaveAccount(() => { inflight = null; emit({ searches: [], loaded: false }); });
export function refreshSavedSearches() {
  if (inflight) return inflight;
  if (!authHeader().Authorization) { emit({ searches: [], loaded: true }); return Promise.resolve(); }
  const same = sameAccount();
  const run: Promise<void> = call<{ searches: SavedSearch[] }>('GET', '/saved-searches')
    .then((r) => { if (same()) emit({ searches: r.searches, loaded: true }); })
    .catch(() => { if (same()) emit({ loaded: true }); })
    .finally(() => { if (inflight === run) inflight = null; });
  return (inflight = run);
}
export function useSavedSearches() {
  const snap = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);
  if (!snap.loaded && !inflight && authHeader().Authorization) void refreshSavedSearches();
  return snap.searches;
}
export async function saveSearch(name: string, query: SavedQuery) {
  const same = sameAccount();
  const r = await call<{ search: SavedSearch }>('POST', '/saved-searches', { name, query });
  if (same()) emit({ searches: [...state.searches, r.search] });
  return r.search;
}
export async function renameSavedSearch(id: string, name: string) {
  const r = await call<{ search: SavedSearch }>('PATCH', `/saved-searches/${encodeURIComponent(id)}`, { name });
  emit({ searches: state.searches.map((s) => (s.id === id ? r.search : s)) });
}
export async function deleteSavedSearch(id: string) {
  await call('DELETE', `/saved-searches/${encodeURIComponent(id)}`);
  emit({ searches: state.searches.filter((s) => s.id !== id) });
}

// ── Duplicates at upload ────────────────────────────────────────────────────────────────────────

export type DupMode = 'ask' | 'skip' | 'instant';
const DUP_KEY = 'vb-dup-mode';
export const getDupMode = (): DupMode => { try { const v = localStorage.getItem(DUP_KEY); if (v === 'skip' || v === 'instant' || v === 'ask') return v; } catch { /* ignore */ } return 'ask'; };
export const setDupMode = (m: DupMode) => { try { localStorage.setItem(DUP_KEY, m); } catch { /* ignore */ } };

export interface DupMatch { slug: string; name: string; folder_id: string | null; folder_name: string | null; storage_mode: string; created_at: string }
/** Which of these byte sizes already exist in the vault (cheap first pass before hashing). */
export async function knownSizes(sizes: number[]): Promise<Set<number>> {
  if (!sizes.length) return new Set();
  const r = await call<{ sizes: number[] }>('POST', '/mydrops/dupes/sizes', { sizes: [...new Set(sizes)].slice(0, 1000) });
  return new Set(r.sizes);
}
export async function lookupDuplicate(sha256: string, size: number): Promise<DupMatch | null> {
  return (await call<{ drop: DupMatch | null }>('POST', '/mydrops/dupes/lookup', { sha256, size })).drop;
}
export async function copyDrop(slug: string, body: { name?: string; folder_id?: string | null; expiry_days?: number; expiry_at?: string; notes?: string; sha256?: string }) {
  return call<{ slug: string; storage_mode: string; file: any }>('POST', `/mydrops/${encodeURIComponent(slug)}/copy`, body);
}

/** Whole-file SHA-256 (hex), streamed in 8 MiB slices so big files never sit in memory at once. */
export async function hashFile(file: Blob, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<string> {
  const { createSHA256 } = await import('hash-wasm');
  const h = await createSHA256();
  h.init();
  const STEP = 8 * 1024 * 1024;
  for (let at = 0; at < file.size; at += STEP) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    h.update(new Uint8Array(await file.slice(at, Math.min(file.size, at + STEP)).arrayBuffer()));
    onProgress?.(Math.min(1, (at + STEP) / file.size));
  }
  return h.digest('hex');
}

// ── Organisation export / import ────────────────────────────────────────────────────────────────

export async function exportOrganisation(): Promise<Blob> {
  const res = await fetch(`${BASE_URL}/me/organisation`, { headers: authHeader() });
  if (!res.ok) throw new OrgApiError('Could not export', res.status);
  return new Blob([JSON.stringify(await res.json(), null, 2)], { type: 'application/json' });
}
export interface ImportCounts {
  dry_run: boolean; clash: 'merge' | 'keep_both';
  folders: { in_file: number; will_add: number }; saved_searches: { in_file: number; will_add: number };
  tags: { in_file: number; will_add: number }; stars: { in_file: number; will_add: number };
  moved_into_folders: number; skipped_drops: number;
}
export function importOrganisation(data: unknown, clash: 'merge' | 'keep_both', dryRun: boolean) {
  return call<ImportCounts>('POST', '/me/organisation/import', { data, clash, dry_run: dryRun });
}
