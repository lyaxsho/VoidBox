/**
 * Encrypted folders, the light part every page may import: which drops are open right now, their
 * URLs, and the state (locked / open). Keys, passphrases and crypto live in engine.ts, loaded only
 * when someone uses them. Everything here is in memory; locking forgets it.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { onLeaveAccount, sameAccount } from '../account.ts';
import type { FileMeta } from './crypto';
import type { Slot } from './keys';
import type { FileItem } from '../../types';

export const ENC_MIME = 'application/vnd.voidbox.encrypted';
export const LOCKED_NAME = 'Encrypted file';

/** The file's own size, from what the server stores: 2048 bytes of header, then 16 more per 64 KiB (crypto.ts,
 *  repeated here because the crypto libraries stay out of the first load; vault.test.ts keeps them equal). */
export const ownSize = (stored: number) => { const body = stored - 2048; return Math.max(0, body - Math.ceil(body / 65552) * 16); };

export interface VaultInfo { id: string; slot: Slot; rev: number; created_at: string }
/** An encrypted drop we hold the key of. */
export interface Entry { slug: string; key: Uint8Array; head: string; box: string; stored: number; meta: FileMeta; tags?: string[]; guest?: boolean; blobUrl?: string; /** Which save of a note this is. */ rev?: number }
interface State { status: 'unknown' | 'none' | 'locked' | 'open'; info: VaultInfo | null; version: number; sw: boolean }

let state: State = { status: 'unknown', info: null, version: 0, sw: false };
const listeners = new Set<() => void>();
export const subscribeVault = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getVault = () => state;
export function setVault(next: Partial<State>) { state = { ...state, ...next, version: state.version + 1 }; listeners.forEach((l) => l()); }
export const useVault = () => useSyncExternalStore(subscribeVault, getVault, getVault);

export const entries = new Map<string, Entry>();
/** True while this browser can read the drop. */
export const useVaultEntry = (slug: string) => useSyncExternalStore(subscribeVault, () => entries.has(slug), () => false);
export const engine = () => import('./engine');

/** The drop's readable bytes, answered by the service worker (sw.ts). Null: not an open encrypted drop. */
export function vaultUrl(slug: string, preview?: boolean): string | null {
  const e = entries.get(slug);
  if (!e) return null;
  return e.blobUrl ?? `/__vault/f/${encodeURIComponent(slug)}/${encodeURIComponent(e.meta.name)}?${preview ? 'preview=1' : 'dl=1'}`;
}

type Row = Pick<FileItem, 'id' | 'slug' | 'name' | 'mimetype' | 'size' | 'encrypted' | 'stored_size' | 'has_enc_thumb' | 'notes' | 'thumbnail' | 'type' | 'tags'>;
export const isEncrypted = (f: { mimetype?: string; encrypted?: boolean } | null | undefined) => !!f && (!!f.encrypted || f.mimetype === ENC_MIME);
/** The row as this browser may show it: real details when open, a neutral name when locked. */
export function overlay<T extends Row>(f: T): T {
  if (!isEncrypted(f)) return f;
  const slug = f.slug || f.id, e = entries.get(slug), stored = f.stored_size ?? f.size;
  return { ...f, encrypted: true, stored_size: stored, name: e?.meta.name ?? LOCKED_NAME, mimetype: e?.meta.type ?? ENC_MIME, size: e?.meta.size ?? (stored && ownSize(stored)),
    ...(e?.meta.note && { type: 'note' as const }), notes: e?.meta.notes, ...(e?.tags?.length && { tags: [...new Set([...(f.tags ?? []), ...e.tags])] }), thumbnail: e && f.has_enc_thumb && state.sw ? `/__vault/t/${encodeURIComponent(slug)}` : undefined };
}
/** For lists that mix folders (search, Recent, views): while locked, files in encrypted folders are left out. */
export function withoutLocked<T extends Pick<FileItem, 'folder_id' | 'shared_with_me'>>(files: T[], byId: Map<string, { encrypted?: boolean }>, status: State['status']): T[] {
  if (status === 'open' || ![...byId.values()].some((f) => f.encrypted)) return files;
  return files.filter((f) => f.shared_with_me || !f.folder_id || !byId.get(f.folder_id)?.encrypted);
}
/** Rows with their encrypted ones opened (when the vault is) and labelled. */
export function useVaultRows(rows: FileItem[]): FileItem[] {
  const v = useVault();
  const some = useMemo(() => rows.some(isEncrypted), [rows]);
  useEffect(() => {
    if (!some) return;
    if (v.status === 'unknown') void loadVault().catch(() => {});
    else if (v.status === 'open') void engine().then((e) => e.openRows(rows));
  }, [rows, some, v.status]);
  return useMemo(() => (some ? rows.map(overlay) : rows), [rows, some, v.version]); // eslint-disable-line react-hooks/exhaustive-deps
}

let loading: Promise<State> | null = null;
export function loadVault(): Promise<State> {
  if (state.status !== 'unknown') return Promise.resolve(state);
  // Without the engine: opening Account must not load the crypto libraries.
  if (loading) return loading;
  const same = sameAccount();
  const run: Promise<State> = import('../api').then(async ({ BASE_URL, authHeader }) => {
    const res = await fetch(`${BASE_URL}/vault`, { headers: authHeader() });
    if (!res.ok) throw new Error('Couldn’t check your encrypted folders. Try again.');
    const { vault } = await res.json();
    if (state.status === 'unknown' && same()) setVault({ info: vault, status: vault ? 'locked' : 'none' });
    return state;
  }).finally(() => { if (loading === run) loading = null; });
  return (loading = run);
}
/** Sign-out: keys, names and state all go. */
export function resetVault() {
  loading = null;
  if (state.status === 'open' || entries.size) void engine().then((e) => e.lock());
  for (const e of entries.values()) if (e.blobUrl) URL.revokeObjectURL(e.blobUrl);
  entries.clear();
  setVault({ status: 'unknown', info: null });
}

onLeaveAccount(resetVault);

// ── Dialogs (components/EncryptionDialogs.tsx, mounted once in App) ──
export type VaultDialog = 'setup' | 'unlock' | 'recover' | 'change' | 'recovery';
export const VAULT_DIALOG = 'vb-vault-dialog';
export const openVaultDialog = (mode: VaultDialog) => new Promise<boolean>((resolve) => {
  window.dispatchEvent(new CustomEvent(VAULT_DIALOG, { detail: { mode, resolve } }));
});
let asking: Promise<boolean> | null = null;
/** Open for use: asks for the passphrase, or sets encryption up first. False when the person backs out. */
export function requireVault(): Promise<boolean> {
  return asking ??= loadVault().then((v) => v.status === 'open' || openVaultDialog(v.status === 'none' ? 'setup' : 'unlock')).finally(() => { asking = null; });
}

// ── Auto-lock settings (this browser) ──
export interface LockSettings { minutes: number; onHide: boolean }
const LOCK_KEY = 'vb-vault-lock';
export function lockSettings(): LockSettings {
  try {
    const s = JSON.parse(localStorage.getItem(LOCK_KEY) || '{}');
    return { minutes: [5, 15, 60].includes(s.minutes) ? s.minutes : 15, onHide: s.onHide === true };
  } catch { return { minutes: 15, onHide: false }; }
}
export const saveLockSettings = (s: LockSettings) => { try { localStorage.setItem(LOCK_KEY, JSON.stringify(s)); } catch { /* defaults stay */ } };
