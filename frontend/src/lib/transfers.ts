/**
 * Everything the transfer center shows (components/TransferCenter.tsx), in one store outside React:
 *  - uploads: owned by UploadPage, which publishes its queue here and lends its actions;
 *  - saved uploads: files a closed or reloaded page left unfinished. Browsers forget chosen files, so
 *    only what they were (never their contents) is kept, in IndexedDB for 24 h, like the server's half-sent files;
 *  - links: files the server fetches by itself (backend/src/remoteUpload.ts);
 *  - downloads: run by the browser, their progress is counted by the server (backend/src/downloadProgress.ts).
 */
import { useSyncExternalStore } from 'react';
import { linksKey, onLeaveAccount, sameAccount } from './account';
import { BASE_URL, authHeader, getDownloadUrl, getFileInfo } from './api';
import { LOCKED_NAME, engine, entries, getVault, requireVault, subscribeVault } from './vault';
import { createZip, folderZipUrl, zipUrl } from './folders';
import { discardResumable, forgetResumable, serverHolds } from './resumableUpload';
import { matchSaved } from './transferMatch';
import { invalidateFileInfo } from './previewCache';

const KEEP_MS = 24 * 60 * 60 * 1000;

export type UploadState = 'waiting' | 'sending' | 'saving' | 'held' | 'paused' | 'asking' | 'failed' | 'expired' | 'done';
export interface UploadRow {
  id: string; name: string; size: number; bytes: number; state: UploadState;
  /** Speed and time left, or the reason it failed. */
  note?: string;
  slug?: string;
  canPause?: boolean;
  /** Failed for good (too large): Retry can't help. */
  final?: boolean;
}
/** What is needed to go on with a file once it is picked again. */
export interface SavedUpload {
  id: string; owner: string; userId: string; savedAt: number;
  name: string; size: number; lastModified: number;
  /** The file's own name, when the folder upload stored it under another one. */
  pickName?: string;
  bytes: number;
  group?: { id: string; name: string }; dir?: string; folderId?: string | null;
  access?: 'restricted' | 'links' | 'link'; expiryAt?: string; notes?: string;
  /** The server has the file and is storing it: nothing to pick unless that fails. */
  slug?: string; uploadId?: string; saving?: boolean;
}
export interface LinkRow {
  id: string; url: string; host: string; name: string; received: number; total: number | null;
  state: 'waiting' | 'fetching' | 'saving' | 'held' | 'done' | 'failed'; slug?: string; error?: string;
  /** Waiting because the server has no room for it. */
  forSpace?: boolean;
}
export interface DownloadRow {
  id: string; name: string; size: number; slug?: string; folderId?: string;
  /** A selection downloaded as one ZIP; kept so Retry can ask for it again. */
  pick?: { slugs: string[]; folders: string[] };
  /** Decrypted by the service worker, which reports its progress itself; never written to storage. */
  encrypted?: boolean;
  sent: number; total: number | null; state: 'starting' | 'sending' | 'done' | 'stopped' | 'failed'; at: number;
}
export interface Waiting { count: number; bytes: number; keepUntil: string | null; needsReconnect: boolean }
export interface UploadActions {
  pause(id: string): void; retry(id: string): void; remove(id: string): void; retryAll(): void; clearFinished(): void;
  addFiles(files: File[]): void; reconnect(): void; retryTelegram(): Promise<unknown>;
}
interface Snapshot {
  open: boolean; uploads: UploadRow[]; saved: SavedUpload[]; links: LinkRow[]; downloads: DownloadRow[];
  waiting: Waiting | null; inOrder: boolean;
}

let state: Snapshot = {
  open: false, uploads: [], saved: [], links: [], downloads: [], waiting: null,
  inOrder: localStorage.getItem('vb-upload-in-order') === '1',
};
const listeners = new Set<() => void>();
function set(patch: Partial<Snapshot>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const getTransfers = () => state;
export const useTransfers = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, getTransfers);
export const openTransfers = () => set({ open: true });
export const closeTransfers = () => set({ open: false });
export function setInOrder(on: boolean) {
  localStorage.setItem('vb-upload-in-order', on ? '1' : '0');
  set({ inOrder: on });
}

// ── Account ─────────────────────────────────────────────────────────────────
let userId: string | null = null;
let onStored: () => void = () => {};
onLeaveAccount(() => { set({ inOrder: false }); setTransferUser(null, () => {}); });
/** Called when the signed-in account changes; signing out forgets this device's list. */
export function setTransferUser(id: string | null, stored: () => void) {
  onStored = stored;
  if (id === userId) return;
  const before = userId;
  userId = id;
  written.clear();
  set({ uploads: [], saved: [], links: [], downloads: [], waiting: null, ...(id ? {} : { open: false }) });
  noteOf.clear(); settledLinks.clear();
  pending = [];
  if (before) void forgetAll(before);
  if (id) {
    set({ downloads: loadDownloads() });
    void adoptSaved(id);
    void pollLinks().then(schedule);
  }
}

// ── Uploads (UploadPage publishes) ──────────────────────────────────────────
let actions: UploadActions | null = null;
export const setUploadActions = (a: UploadActions | null) => { actions = a; };
export const uploadActions = () => actions;
export function publishUploads(uploads: UploadRow[], waiting: Waiting | null, unfinished: Omit<SavedUpload, 'owner' | 'userId' | 'savedAt'>[]) {
  if (!userId) return;
  if (uploads.length || state.uploads.length || JSON.stringify(waiting) !== JSON.stringify(state.waiting)) set({ uploads, waiting });
  pending = unfinished;
  if (!writeTimer) { writeTimer = setTimeout(() => { writeTimer = undefined; }, 1000); void writeUnfinished(); }
  else dirty = true;
}

// ── Saved uploads (IndexedDB) ───────────────────────────────────────────────
/** This page. Rows belong to the page that has the files; a lock tells other tabs it is still open. */
const OWNER = crypto.randomUUID();
const lockName = (owner: string) => `vb-transfers-${owner}`;
let db: Promise<IDBDatabase | null> | undefined;
const openDb = () => (db ??= new Promise((resolve) => {
  try {
    const req = indexedDB.open('vb-transfers', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('uploads', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => resolve(null); // private window: the list just won't survive a reload
  } catch { resolve(null); }
}));
/** One read-write transaction over all rows; resolves when it is on disk. */
async function withRows(run: (store: IDBObjectStore, rows: SavedUpload[]) => void): Promise<void> {
  const d = await openDb();
  if (!d) return;
  await new Promise<void>((resolve) => {
    const tx = d.transaction('uploads', 'readwrite');
    const store = tx.objectStore('uploads');
    const all = store.getAll();
    all.onsuccess = () => run(store, all.result as SavedUpload[]);
    tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
  });
}
const forgetAll = (user: string) => withRows((store, rows) => { for (const r of rows) if (r.userId === user) store.delete(r.id); });

let pending: Omit<SavedUpload, 'owner' | 'userId' | 'savedAt'>[] = [];
let writeTimer: ReturnType<typeof setTimeout> | undefined;
let dirty = false;
/** What this page last wrote, so a tick only touches rows that changed. */
const written = new Map<string, string>();
async function writeUnfinished() {
  const user = userId;
  dirty = false;
  if (!user) return;
  const next = new Map(pending.map((r) => [r.id, r]));
  const put = pending.filter((r) => written.get(r.id) !== JSON.stringify(r));
  const gone = [...written.keys()].filter((id) => !next.has(id));
  if (put.length || gone.length) {
    const d = await openDb();
    if (d && user === userId) {
      const store = d.transaction('uploads', 'readwrite').objectStore('uploads');
      for (const r of put) { written.set(r.id, JSON.stringify(r)); store.put({ ...r, owner: OWNER, userId: user, savedAt: Date.now() }); }
      for (const id of gone) { written.delete(id); store.delete(id); }
    }
  }
  if (writeTimer) { clearTimeout(writeTimer); }
  writeTimer = setTimeout(() => { writeTimer = undefined; if (dirty) void writeUnfinished(); }, 1000);
}

/** Take over the rows of pages that are gone. Rows of another open tab are its own. */
async function adoptSaved(user: string) {
  let open = new Set<string>();
  if (navigator.locks) {
    await new Promise<void>((resolve) => { void navigator.locks.request(lockName(OWNER), () => { resolve(); return new Promise(() => {}); }); });
    open = new Set((await navigator.locks.query()).held?.map((l) => l.name ?? ''));
  }
  const mine: SavedUpload[] = [];
  await withRows((store, rows) => {
    for (const r of rows) {
      if (Date.now() - r.savedAt > KEEP_MS) { store.delete(r.id); continue; }
      if (r.userId !== user || (r.owner !== OWNER && open.has(lockName(r.owner)))) continue;
      const row = { ...r, owner: OWNER };
      store.put(row);
      mine.push(row);
    }
  });
  // The page may have closed before it heard the answer: a file the server already took needs no picking.
  const rows = await Promise.all(mine.map(async (r): Promise<SavedUpload> => {
    // An unsent folder file can share its name, size and date with a copy that was sent: that session isn't its own.
    if (r.saving || (r.group && !r.bytes)) return r;
    const held = await serverHolds(r);
    if (!held) return r;
    return held.result?.slug ? { ...r, saving: true, bytes: r.size, slug: held.result.slug, uploadId: held.result.bg_upload_id ?? r.id } : { ...r, bytes: held.offset };
  }));
  if (userId === user && rows.length) { set({ saved: rows }); schedule(); }
}
const dropSaved = (ids: Set<string>) => {
  set({ saved: state.saved.filter((r) => !ids.has(r.id)) });
  return withRows((store) => { for (const id of ids) store.delete(id); });
};
/** Files picked again: the saved uploads they belong to. Those leave the list (their new row takes over). */
export function takeSaved(files: File[]) {
  const found = matchSaved(state.saved.filter((r) => !r.saving), files);
  if (found.matches.length) void dropSaved(new Set(found.matches.map((m) => m.saved.id)));
  return found;
}
export function removeSaved(ids: string[]) {
  for (const r of state.saved) if (ids.includes(r.id) && r.bytes) void discardResumable(r);
  void dropSaved(new Set(ids));
}

// ── Links ───────────────────────────────────────────────────────────────────
interface LinkOptions { access?: string; expiry_at?: string; folder_id?: string; notes?: string }
/** The server forgets links when it restarts, so this device remembers what it asked for. */
interface KnownLink { id: string; url: string; name: string; options: LinkOptions; at: number }
/** Notes stay in this tab: what is written down is only what a retry can't do without. */
const noteOf = new Map<string, string>();
function knownLinks(): KnownLink[] {
  try { return (JSON.parse(localStorage.getItem(linksKey(userId!)) || '[]') as KnownLink[]).filter((l) => Date.now() - l.at < KEEP_MS); } catch { return []; }
}
function rememberLinks(links: KnownLink[]) {
  try { if (userId) localStorage.setItem(linksKey(userId), JSON.stringify(links)); } catch { /* full: a restart just can't be retried */ }
}
/** Links whose storage outcome is known, so finished ones are not asked about again. */
const settledLinks = new Map<string, 'done' | string>();

/** Ask the server to fetch a link. Throws with the reason when it refuses. */
export async function uploadFromLink(url: string, options: LinkOptions): Promise<void> {
  const same = sameAccount();
  const res = await fetch(`${BASE_URL}/upload/url`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ url, ...options }),
  }).catch(() => null);
  const body = await res?.json().catch(() => null);
  if (!res?.ok) throw Object.assign(new Error(body?.error || 'Could not reach VoidBox. Check your connection and try again.'), { code: body?.code });
  if (!same()) return;
  const { notes, ...kept } = options;
  if (notes) noteOf.set(body.id, notes);
  rememberLinks([...knownLinks(), { id: body.id, url: body.url, name: body.name, options: kept, at: Date.now() }]);
  await pollLinks();
  schedule();
}
async function pollLinks() {
  const user = userId;
  if (!user) return;
  const res = await fetch(`${BASE_URL}/upload/url`, { headers: authHeader() }).catch(() => null);
  const jobs = res?.ok ? (await res.json().catch(() => null))?.jobs : null;
  if (!jobs || user !== userId) return;
  const before = new Map(state.links.map((l) => [l.id, l]));
  const links: LinkRow[] = await Promise.all(jobs.map(async (j: any): Promise<LinkRow> => {
    const row = { id: j.id, url: j.url, host: j.host, name: j.name, received: j.received, total: j.total, slug: j.slug, error: j.error };
    if (j.state !== 'stored') return { ...row, state: j.state, forSpace: j.waiting_for === 'space' };
    if (!settledLinks.has(j.id)) {
      const s = await storageState(j.slug, j.upload_id);
      if (s === 'saving' || s === 'held') return { ...row, state: s };
      settledLinks.set(j.id, s === 'done' ? 'done' : 'Couldn’t save to storage');
      if (before.has(j.id)) onStored();
    }
    const end = settledLinks.get(j.id)!;
    return end === 'done' ? { ...row, state: 'done' } : { ...row, state: 'failed', error: end };
  }));
  if (user !== userId) return;
  const seen = new Set(links.map((l) => l.id));
  for (const k of knownLinks()) {
    if (!seen.has(k.id)) links.push({ id: k.id, url: k.url, host: hostOf(k.url), name: k.name, received: 0, total: null, state: 'failed', error: 'VoidBox restarted before this finished' });
  }
  const done = new Set(links.filter((l) => l.state === 'done').map((l) => l.id));
  if (knownLinks().some((k) => done.has(k.id))) rememberLinks(knownLinks().filter((k) => !done.has(k.id)));
  if (links.length || state.links.length) set({ links });
}
const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return ''; } };
export async function removeLink(id: string) {
  rememberLinks(knownLinks().filter((k) => k.id !== id));
  set({ links: state.links.filter((l) => l.id !== id) });
  await fetch(`${BASE_URL}/upload/url/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeader() }).catch(() => {});
}
export async function retryLink(id: string) {
  const row = state.links.find((l) => l.id === id);
  if (!row) return;
  const options = knownLinks().find((k) => k.id === id)?.options ?? {}, notes = noteOf.get(id);
  await uploadFromLink(row.url, { ...options, ...(notes && { notes }) }); // throws: the failed row stays
  await removeLink(id);
}

/** Where a file the server accepted has got to on its way into Telegram. */
async function storageState(slug: string, uploadId: string): Promise<'saving' | 'held' | 'done' | 'failed'> {
  try {
    const progress = await fetch(`${BASE_URL}/upload-progress/${encodeURIComponent(uploadId)}`).then((r) => (r.ok ? r.json() : null));
    if (progress?.failed) return 'failed';
    const res = await fetch(`${BASE_URL}/file/${encodeURIComponent(slug)}`, { headers: authHeader() });
    if (res.status === 404 || res.status === 403) return 'failed';
    const stage = res.ok ? (await res.json()).tg_upload_status : null;
    if (stage === 'failed') return 'failed';
    if (stage === 'done') return 'done';
    return progress?.paused ? 'held' : 'saving';
  } catch { return 'saving'; }
}

// ── Downloads ───────────────────────────────────────────────────────────────
const DOWNLOADS_KEY = 'vb-downloads';
/** The server never heard of it after this long: the download did not start. */
const START_MS = 25_000;
function loadDownloads(): DownloadRow[] {
  try { return JSON.parse(sessionStorage.getItem(DOWNLOADS_KEY) || '[]'); } catch { return []; }
}
function setDownloads(downloads: DownloadRow[]) {
  set({ downloads });
  try { sessionStorage.setItem(DOWNLOADS_KEY, JSON.stringify(downloads.filter((d) => !d.encrypted))); } catch { /* the list just won't survive a reload */ }
}
/** Start a browser download of a file (slug) or a folder as ZIP (folderId) and follow it. */
export function startDownload(d: { name: string; size?: number; slug?: string; folderId?: string }) {
  if (d.slug && (entries.has(d.slug) || d.name === LOCKED_NAME)) return void startEncrypted(d.slug);
  followDownload(d, d.folderId ? folderZipUrl(d.folderId) : getDownloadUrl(d.slug!));
}
/** Several drops and folders as one ZIP. Resolves with what the server put in it. */
export async function startZip(pick: { slugs: string[]; folders: string[] }) {
  const zip = await createZip(pick.slugs, pick.folders);
  followDownload({ name: zip.name, size: zip.bytes, pick }, zipUrl(zip.id));
  return zip;
}
/** Encrypted drop: unlock first when needed, then the service worker streams it, decrypted, to a normal download. */
async function startEncrypted(slug: string) {
  try {
    if (!entries.has(slug)) {
      if (!await requireVault()) return;
      await getFileInfo(slug); // opens it
      if (!entries.has(slug)) return;
    }
    await (await engine()).prepare(slug);
    const { meta, blobUrl } = entries.get(slug)!;
    if (blobUrl) return Object.assign(document.createElement('a'), { href: blobUrl, download: meta.name }).click();
    followDownload({ name: meta.name, size: meta.size, slug, encrypted: true }, getDownloadUrl(slug));
  } catch (e) { console.warn('[encryption] download', (e as Error)?.message); }
}
function followDownload(d: Pick<DownloadRow, 'name' | 'slug' | 'folderId' | 'pick' | 'encrypted'> & { size?: number }, url: string) {
  const id = crypto.randomUUID();
  const iframe = document.createElement('iframe');
  iframe.style.display = 'none';
  iframe.src = `${url}${url.includes('?') ? '&' : '?'}t=${id}`;
  document.body.appendChild(iframe);
  setTimeout(() => iframe.remove(), 10_000);
  if (d.slug) invalidateFileInfo(d.slug); // its download count is about to change
  if (!userId) return;
  setDownloads([...state.downloads, { id, name: d.name, size: d.size ?? 0, slug: d.slug, folderId: d.folderId, pick: d.pick, encrypted: d.encrypted, sent: 0, total: null, state: 'starting', at: Date.now() }]);
  schedule();
}
subscribeVault(() => { // locked: finished ones go, running ones lose their names
  if (getVault().status === 'locked' && state.downloads.some((d) => d.encrypted && (d.state === 'done' || d.name !== LOCKED_NAME))) {
    setDownloads(state.downloads.filter((d) => !d.encrypted || d.state !== 'done').map((d) => (d.encrypted ? { ...d, name: LOCKED_NAME } : d)));
  }
});
const holds = new Map<string, () => void>(); // no auto-lock while one runs
window.addEventListener('vb-vault-download', (e) => {
  const p = (e as CustomEvent<{ id: string; sent: number; total: number; state: DownloadRow['state'] }>).detail;
  if (!state.downloads.some((d) => d.id === p.id)) return;
  setDownloads(state.downloads.map((d) => (d.id === p.id ? { ...d, sent: p.sent, total: p.total, state: p.state, at: Date.now() } : d)));
  if (p.state !== 'sending') { holds.get(p.id)?.(); holds.delete(p.id); }
  else if (!holds.has(p.id)) { holds.set(p.id, () => {}); void engine().then((v) => { if (holds.has(p.id)) holds.set(p.id, v.hold()); }); }
});
export const removeDownload = (id: string) => setDownloads(state.downloads.filter((d) => d.id !== id));
export function retryDownload(id: string) {
  const d = state.downloads.find((x) => x.id === id);
  if (!d) return;
  if (d.pick) return void startZip(d.pick).then(() => removeDownload(id), () => { /* the failed row stays */ });
  removeDownload(id);
  startDownload(d);
}
/** A stopped download is asked about a little longer: browsers resume by themselves after a dropped connection. */
const following = (d: DownloadRow) => !d.encrypted && (d.state === 'starting' || d.state === 'sending' || (d.state === 'stopped' && Date.now() - d.at < 60_000));
async function pollDownloads() {
  const ids = state.downloads.filter(following).map((d) => d.id).slice(0, 50);
  if (!ids.length) return;
  const same = sameAccount();
  const res = await fetch(`${BASE_URL}/download-progress?ids=${ids.join(',')}`).catch(() => null);
  const got = res?.ok ? await res.json().catch(() => null) : null;
  if (!got || !same()) return;
  setDownloads(state.downloads.map((d) => {
    if (!ids.includes(d.id)) return d;
    const p = got[d.id];
    if (p) return { ...d, sent: p.sent, total: p.total, state: p.state, at: p.state === d.state && p.state === 'stopped' ? d.at : Date.now() };
    if (Date.now() - d.at < START_MS) return d;
    return { ...d, state: d.state === 'starting' ? 'failed' : 'stopped', at: Date.now() };
  }));
}

// ── Polling: only while something moves ─────────────────────────────────────
async function pollSaving() {
  const same = sameAccount();
  for (const r of state.saved.filter((s) => s.saving && s.slug && s.uploadId)) {
    const s = await storageState(r.slug!, r.uploadId!);
    if (!same()) return;
    if (s === 'done') { forgetResumable(r); await dropSaved(new Set([r.id])); onStored(); }
    else if (s === 'failed') set({ saved: state.saved.map((x) => (x.id === r.id ? { ...x, saving: false, slug: undefined } : x)) });
  }
}
let timer: ReturnType<typeof setTimeout> | undefined;
let polling = false;
function schedule() {
  if (timer || polling || !userId) return;
  const links = state.links.some((l) => l.state !== 'done' && l.state !== 'failed');
  const downloads = state.downloads.some(following);
  const saving = state.saved.some((s) => s.saving);
  if (!links && !downloads && !saving) return;
  // Waiting for Telegram can take hours: ask rarely.
  const slow = !downloads && !saving && state.links.every((l) => l.state === 'done' || l.state === 'failed' || l.state === 'held');
  timer = setTimeout(async () => {
    timer = undefined;
    polling = true;
    try { await Promise.all([links && pollLinks(), downloads && pollDownloads(), saving && pollSaving()]); }
    finally { polling = false; schedule(); }
  }, slow ? 10_000 : 1500);
}

export function clearFinished() {
  actions?.clearFinished();
  for (const l of state.links) if (l.state === 'done') void removeLink(l.id);
  setDownloads(state.downloads.filter((d) => d.state !== 'done' && d.state !== 'stopped'));
}

// ── Summary (pill, sidebar) ─────────────────────────────────────────────────
function summarize(s: Snapshot) {
  const up = s.uploads.filter((u) => u.state === 'waiting' || u.state === 'sending' || u.state === 'saving');
  const links = s.links.filter((l) => l.state === 'waiting' || l.state === 'fetching' || l.state === 'saving');
  const downs = s.downloads.filter((d) => d.state === 'starting' || d.state === 'sending');
  const saving = s.saved.filter((r) => r.saving);
  let sent = 0, total = 0;
  for (const u of up) { sent += u.bytes; total += u.size; }
  for (const l of links) { sent += l.received; total += l.total ?? 0; }
  for (const d of downs) { const t = d.total ?? d.size; sent += Math.min(d.sent, t); total += t; }
  const moving = up.filter((u) => u.state !== 'waiting').length;
  return {
    /** Moving now, with the files queued behind them. A queue nobody started yet is not a transfer. */
    active: (moving ? up.length : 0) + links.length + downs.length + saving.length,
    pct: total ? Math.min(100, Math.floor((sent / total) * 100)) : null,
    failed: s.uploads.filter((u) => u.state === 'failed').length + s.links.filter((l) => l.state === 'failed').length,
    asking: s.uploads.filter((u) => u.state === 'asking').length,
    pick: s.saved.filter((r) => !r.saving).length,
    held: s.waiting?.count ?? 0,
  };
}

let lastState: Snapshot | null = null, lastSummary = summarize(state), lastKey = '';
/** The totals only: components using this don't re-render on every byte. */
export const useTransferSummary = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => {
  if (lastState !== state) {
    lastState = state;
    const next = summarize(state), key = JSON.stringify(next);
    if (key !== lastKey) { lastKey = key; lastSummary = next; }
  }
  return lastSummary;
});
