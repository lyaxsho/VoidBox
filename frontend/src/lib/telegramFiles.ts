/**
 * telegramFiles.ts: files that reach VoidBox through Telegram itself. Two-way sync of the user's
 * VoidBox channel, import from Saved Messages or a chat, and "Rebuild from Telegram".
 * Server: backend/src/telegramSync.ts.
 */
import { useSyncExternalStore } from 'react';
import { nextWait, STUCK_AFTER } from './telegramPace.ts';
import { onLeaveAccount, sameAccount } from './account.ts';
import { BASE_URL, authHeader } from './api.ts';

export class TelegramFilesError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/telegram${path}`, {
      method,
      headers: { ...authHeader(), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch { throw new TelegramFilesError("Couldn't reach VoidBox. Check your connection and try again."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new TelegramFilesError(data?.error || "Telegram didn't answer. Try again in a moment.", data?.code);
  return data as T;
}
const filesChanged = () => window.dispatchEvent(new Event('vb-files-changed'));

// ── Sync and rebuild (one store: both keep going when the panel that started them closes) ───────

export interface Rebuild {
  state: 'running' | 'done' | 'failed';
  scanned: number; restored: number; added: number; incomplete: number; unlabelled: number;
  error?: string; ended_at?: string;
}
interface State { syncing: boolean; syncedAt: string | null; rebuild: Rebuild | null }
let state: State = { syncing: false, syncedAt: null, rebuild: null };
const subs = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; subs.forEach((f) => f()); };
export const useTelegramFiles = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

let running: Promise<{ added: number; missing: number }> | null = null;
onLeaveAccount(() => { running = null; set({ syncing: false, syncedAt: null, rebuild: null }); });
/** Pick up files posted in the VoidBox channel. `manual` also looks for deleted messages at once. */
export function syncTelegram(manual = false) {
  if (running) return running;
  if (manual) set({ syncing: true });
  const same = sameAccount();
  const run = async () => {
    const total = { added: 0, missing: 0 };
    try {
      // Each answer brings something new; one that keeps saying "more" without any is left for the next visit.
      for (let more = true, first = true, empty = 0; more && empty < STUCK_AFTER; first = false) {
        const r = await call<{ added: number; missing: number; more: boolean; synced_at: string | null }>('POST', '/sync', { manual: manual && first });
        if (!same()) return total;
        total.added += r.added; total.missing += r.missing; more = r.more;
        empty = r.added || r.missing ? 0 : empty + 1;
        set({ syncedAt: r.synced_at });
      }
      return total;
    } finally {
      if (same()) {
        running = null;
        set({ syncing: false });
        if (total.added || total.missing) filesChanged();
      }
    }
  };
  return (running = run());
}

let polling = false;
async function followRebuild() {
  if (polling) return;
  polling = true;
  const same = sameAccount();
  try {
    for (let misses = 0; state.rebuild?.state === 'running' && misses < 10;) {
      await new Promise((ok) => setTimeout(ok, 2500));
      if (!same()) return;
      try { await loadTelegramStatus(); misses = 0; } catch { misses++; }
    }
    if (state.rebuild?.state === 'done') filesChanged();
  } finally { polling = false; }
}
export async function loadTelegramStatus() {
  const same = sameAccount();
  const r = await call<{ synced_at: string | null; rebuild: Rebuild | null }>('GET', '/status');
  if (!same()) return;
  set({ syncedAt: r.synced_at, rebuild: r.rebuild });
  if (r.rebuild?.state === 'running') void followRebuild();
}
export async function rebuildFromTelegram() {
  const same = sameAccount();
  const r = await call<{ rebuild: Rebuild }>('POST', '/rebuild');
  if (!same()) return;
  set({ rebuild: r.rebuild });
  void followRebuild();
}

// ── Import ──────────────────────────────────────────────────────────────────────────────────────

export interface TelegramChat { id: string; title: string; kind: 'saved' | 'channel' | 'group'; locked: boolean }
export interface TelegramFile { id: number; name: string; size: number; mimetype: string; date: string; thumb?: string; locked: boolean; already: boolean }
export const listChats = () => call<{ chats: TelegramChat[] }>('GET', '/chats').then((r) => r.chats);
export const listChatFiles = (chat: string, before?: number) =>
  call<{ files: TelegramFile[]; next: number | null }>('GET', `/files?chat=${encodeURIComponent(chat)}${before ? `&before=${before}` : ''}`);

const BATCH = 10; // the server's limit per call
export interface ImportState { done: number; total: number; waitUntil?: number }
export interface ImportResult { added: number; already: number; failed: { id: number; error: string }[] }
/** Import in small calls, so progress shows and "Stop" takes effect quickly. What is done stays done. */
export async function importFiles(chat: string, ids: number[], folderId: string | null, onProgress: (s: ImportState) => void, signal: AbortSignal): Promise<ImportResult> {
  const out: ImportResult = { added: 0, already: 0, failed: [] };
  let left = ids;
  const same = sameAccount();
  let stuck = 0;
  try {
    while (left.length && !signal.aborted && same()) {
      const { results, retry_after } = await call<{ results: { id: number; ok: boolean; already?: boolean; error?: string }[]; retry_after?: number }>(
        'POST', '/import', { chat, ids: left.slice(0, BATCH), ...(folderId && { folder_id: folderId }) });
      for (const r of results) {
        if (!r.ok) out.failed.push({ id: r.id, error: r.error || "Couldn't import" });
        else if (r.already) out.already++;
        else out.added++;
      }
      const answered = new Set(results.map((r) => r.id));
      left = left.filter((id) => !answered.has(id));
      const done = ids.length - left.length;
      const wait = nextWait(retry_after, answered.size);
      stuck = answered.size ? 0 : stuck + 1;
      if (stuck >= STUCK_AFTER) { // nothing gets through any more: say so instead of asking for ever
        for (const id of left) out.failed.push({ id, error: "Couldn't import" });
        left = [];
      }
      onProgress({ done, total: ids.length, ...(wait && left.length ? { waitUntil: Date.now() + wait * 1000 } : {}) });
      if (wait && left.length) {
        await new Promise<void>((ok) => {
          const t = setTimeout(ok, wait * 1000);
          signal.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true });
        });
      }
    }
  } finally {
    if (out.added) filesChanged();
  }
  return out;
}
