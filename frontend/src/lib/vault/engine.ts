/** Encrypted folders, the working part: the master key in memory, unlocking, auto-lock, service worker. */
import { sameAccount } from '../account';
import { BASE_URL, authHeader, getDownloadToken } from '../api';
import { forgetDecrypted } from '../previewCache';
import { EncryptedSource, HEADER_BYTES, decryptRange, fileIdOf, fileKeyFor, fromB64, openMeta, openText, plainSize, random, ready, sealMeta, sealText, splitHeader, toB64, wipe, type FileMeta } from './crypto';
import { MASTER, RECOVERY, cleanPhrase, fileSlot, kdf, lockKey, parseRecovery, unlockKey, verifier, type Kdf, type RecoveryFile, type Slot } from './keys';
import { ENC_MIME, entries, getVault, lockSettings, setVault, type Entry, type VaultInfo } from './index';
import { blobType } from '../safeType';
import type { FileItem } from '../../types';

let master: Uint8Array | null = null;

export class VaultApiError extends Error { code?: string; status: number; constructor(m: string, status: number, code?: string) { super(m); this.status = status; this.code = code; } }
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, { method, headers: { ...authHeader(), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  } catch { throw new VaultApiError('Couldn’t reach VoidBox. Check your connection and try again.', 0); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new VaultApiError(data?.error || 'Something went wrong. Try again.', res.status, data?.code);
  return data as T;
}

/** Argon2id in a worker; on the page itself where workers are blocked. */
const slowKdf: Kdf = (pass, salt, m, t) => new Promise((resolve, reject) => {
  let w: Worker;
  try { w = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' }); } catch { return resolve(kdf(pass, salt, m, t)); }
  let started = false;
  const end = () => w.terminate();
  w.onmessage = (e) => { if (e.data.ready) { started = true; return; } end(); if (e.data.key) resolve(e.data.key); else reject(new Error(e.data.error)); };
  // Only a worker that never came up: work that broke one would freeze the page too.
  w.onerror = () => { end(); if (started) reject(new Error('This device couldn’t do that. Close other tabs and try again.')); else resolve(kdf(pass, salt, m, t)); };
  w.postMessage({ pass, salt, m, t });
});

/** Slow work can outlive the account it was for: then nothing of it is kept. */
const stay = (same: () => boolean) => { if (!same()) throw new Error('You signed out meanwhile.'); };
export async function fetchVault() {
  const same = sameAccount();
  const { vault } = await call<{ vault: VaultInfo | null }>('GET', '/vault');
  stay(same);
  // Removed or set up anew on another device: the key in memory opens nothing of it any more.
  const before = getVault().info;
  if (master && (!vault || (before && before.id !== vault.id))) lock();
  setVault({ info: vault, status: !vault ? 'none' : master ? 'open' : 'locked' });
}

// ── Setting up, unlocking, changing ──
export interface Draft { key: Uint8Array; slot: Slot; phrase: string; file: RecoveryFile }
async function recoveryFor(key: Uint8Array): Promise<{ phrase: string; file: RecoveryFile }> {
  const [{ generateMnemonic }, { wordlist }] = await Promise.all([import('@scure/bip39'), import('@scure/bip39/wordlists/english.js')]);
  const phrase = generateMnemonic(wordlist, 128);
  return { phrase, file: { format: 'voidbox-recovery', v: 1, created: new Date().toISOString(), slot: await lockKey(key, phrase, RECOVERY, slowKdf) } };
}
/** Locked with the passphrase, and opened again once: a key nobody can open must never be saved. */
async function lockChecked(key: Uint8Array, pass: string): Promise<Slot> {
  const slot = await lockKey(key, pass, MASTER, slowKdf);
  const back = await unlockKey(slot, pass, MASTER, slowKdf);
  const same = back.length === key.length && back.every((b, i) => b === key[i]);
  wipe(back);
  if (!same) throw new Error('Could not lock the key. Try again.');
  return slot;
}
/** Everything a new vault needs. Nothing is saved until finishSetup, once the recovery file is stored. */
export async function draftVault(pass: string): Promise<Draft> {
  await ready();
  const key = random(32);
  const [slot, rec] = await Promise.all([lockChecked(key, pass), recoveryFor(key)]);
  return { key, slot, ...rec };
}
export async function finishSetup(d: Draft) {
  const same = sameAccount();
  const { vault } = await call<{ vault: VaultInfo }>('POST', '/vault', { slot: d.slot, verifier: await verifier(d.key) });
  stay(same);
  begin(d.key.slice(), vault);
}
export async function unlock(pass: string) {
  const same = sameAccount();
  await fetchVault(); // the passphrase may have been changed on another device
  const info = getVault().info;
  if (!info) throw new Error('Encryption isn’t set up on this account.');
  const key = await unlockKey(info.slot, pass, MASTER, slowKdf);
  stay(same);
  begin(key, info);
}
async function rewrap(key: Uint8Array, pass: string, same = sameAccount()) {
  const { vault } = await call<{ vault: VaultInfo }>('PUT', '/vault', { slot: await lockChecked(key, pass), verifier: await verifier(key), rev: getVault().info?.rev });
  stay(same);
  begin(key, vault);
}
export async function changePassphrase(current: string, next: string) {
  const same = sameAccount();
  await fetchVault();
  const key = await unlockKey(getVault().info!.slot, current, MASTER, slowKdf);
  stay(same);
  await rewrap(key, next, same);
}
export async function recover(fileText: string, phrase: string, next: string) {
  const file = parseRecovery(fileText);
  const same = sameAccount();
  await fetchVault();
  const key = await unlockKey(file.slot, cleanPhrase(phrase), RECOVERY, slowKdf);
  stay(same);
  await rewrap(key, next, same);
}
export async function newRecovery(pass: string) {
  await fetchVault();
  const key = await unlockKey(getVault().info!.slot, pass, MASTER, slowKdf);
  try { return await recoveryFor(key); } finally { wipe(key); }
}
export async function removeVault() { await call('DELETE', '/vault').catch((e) => { throw e; }); lock(); setVault({ status: 'none', info: null }); }

function begin(key: Uint8Array, info: VaultInfo) {
  if (master && master !== key) wipe(master);
  master = key;
  touch(); watch();
  setVault({ status: 'open', info });
  void ensureSw();
}

// ── Locking ──
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('vb-vault');
if (channel) channel.onmessage = (e) => { if (e.data === 'lock') lock(false); };
let locks = 0;
/** Every worker of ours, also one that doesn't serve this page yet. */
function tellWorkers(msg: unknown) {
  const sw = navigator.serviceWorker;
  sw?.controller?.postMessage(msg);
  void sw?.getRegistrations?.().then((rs) => { for (const r of rs) for (const w of [r.active, r.waiting, r.installing]) if (w && w !== sw.controller) w.postMessage(msg); }).catch(() => {});
}
/** Forget every key and everything decrypted. Transfers already running keep their own file's key and finish. */
export function lock(everywhere = true) {
  locks++;
  wipe(master);
  master = null;
  for (const e of entries.values()) if (e.blobUrl) URL.revokeObjectURL(e.blobUrl);
  entries.clear();
  forgetDecrypted();
  tellWorkers({ type: 'lock' });
  if (everywhere) channel?.postMessage('lock');
  setVault({ status: getVault().status === 'open' ? 'locked' : getVault().status });
}
let last = Date.now(), held = 0, watching = false;
const touch = () => { last = Date.now(); };
/** Uploads and downloads count as use: a long one must not run into a locked vault halfway. */
export function hold(): () => void {
  held++; let on = true;
  return () => { if (on) { on = false; held--; touch(); } };
}
const inUse = () => held > 0 || Array.from(document.querySelectorAll('video,audio')).some((m) => !(m as HTMLMediaElement).paused);
function watch() {
  if (watching) return;
  watching = true;
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, touch, { passive: true, capture: true });
  const check = () => {
    if (!master && !entries.size) return;
    if (inUse()) touch();
    else if (Date.now() - last > lockSettings().minutes * 60_000) return lock(false);
    navigator.serviceWorker?.controller?.postMessage({ type: 'ping' }); // browsers stop idle workers, even mid-download
  };
  setInterval(check, 10_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return check();
    if (lockSettings().onHide && !held && !picking && (master || entries.size)) lock(false);
  });
}
// Choosing a file hides the page on phones: that isn't leaving.
let picking = false;
window.addEventListener('click', (e) => { if ((e.target as HTMLElement)?.closest?.('input[type=file],label')) { picking = true; setTimeout(() => { picking = false; }, 1000); } }, true);

// ── Drops ──
type EncRow = Pick<FileItem, 'id' | 'slug' | 'size' | 'stored_size' | 'mimetype' | 'encrypted' | 'enc' | 'shared_with_me' | 'note_rev'>;
const storedUrl = (slug: string) => {
  const t = getDownloadToken();
  return new URL(`${BASE_URL}/download/${encodeURIComponent(slug)}?preview=1&v=${entries.get(slug)?.rev ?? 0}${t ? `&token=${encodeURIComponent(t)}` : ''}`, location.origin).href;
};
async function storedRange(url: string, start: number, end: number): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
  if (res.status !== 206 || !res.body) throw new Error('Couldn’t read the file.');
  return res.body;
}
const damaged = new Set<string>();
/** Unseal the details of the owner's encrypted drops, so lists can name them. */
export async function openRows(rows: EncRow[]) {
  const key = master;
  if (!key) return;
  await ready();
  let changed = false;
  await Promise.all(rows.map(async (r) => {
    const slug = r.slug || r.id;
    if ((r.mimetype !== ENC_MIME && !r.encrypted) || r.shared_with_me || damaged.has(slug + r.enc?.box)) return;
    const open = entries.get(slug);
    // A list asked for before a save can arrive after it: what was saved here is newer.
    if (open && (!r.enc || open.box === r.enc.box || (open.rev ?? 0) > (r.note_rev ?? 0))) return;
    try {
      const stored = r.stored_size ?? r.size ?? 0;
      // Brought back from Telegram without its details: they are also sealed inside the file itself.
      const enc = r.enc ?? await repair(key, slug);
      const head = fromB64(enc.head), fileKey = await fileKeyFor(key, head);
      const meta = await openMeta(fileKey, head, fromB64(enc.box));
      if (meta.size !== plainSize(stored)) throw new Error('size mismatch');
      const tags = await openTags(key, meta);
      if (master !== key) return; // locked meanwhile
      if (open && open.head !== enc.head) freshBytes(slug);
      entries.set(slug, { slug, key: fileKey, head: enc.head, box: enc.box, stored, meta, tags, rev: r.note_rev ?? 0 });
      changed = true;
    } catch (err) { if (r.enc) damaged.add(slug + r.enc.box); console.warn('[encryption] could not open', slug, (err as Error)?.message); }
  }));
  if (changed) setVault({});
}
async function repair(key: Uint8Array, slug: string) {
  const bytes = new Uint8Array(await new Response(await storedRange(storedUrl(slug), 0, HEADER_BYTES) as BodyInit).arrayBuffer());
  const { prelude, box } = splitHeader(bytes);
  const fileKey = await fileKeyFor(key, prelude);
  const enc = { head: toB64(prelude), box: toB64(await sealMeta(fileKey, prelude, await openMeta(fileKey, prelude, box))) };
  await call('PUT', `/mydrops/${encodeURIComponent(slug)}/enc`, enc);
  return enc;
}
/** Someone the drop was shared with: the file's own passphrase gives this file's key only. */
export async function openWithPassphrase(slug: string, info: { enc: { head: string; box: string }; enc_slot: Slot; size: number; note_rev?: number }, pass: string) {
  await ready();
  const at = locks, same = sameAccount();
  const head = fromB64(info.enc.head);
  const key = await unlockKey(info.enc_slot, pass, fileSlot(fileIdOf(head)), slowKdf);
  const meta = await openMeta(key, head, fromB64(info.enc.box));
  if (at !== locks || !same()) throw new Error('Locked meanwhile. Try again.');
  entries.set(slug, { slug, key, head: info.enc.head, box: info.enc.box, stored: info.size, meta, guest: true, rev: info.note_rev ?? 0 });
  touch(); watch();
  await ensureSw();
  setVault({});
}
async function updateMeta(slug: string, change: Partial<FileMeta>, tags?: string[]) {
  const e = entries.get(slug);
  if (!e) throw new Error('Unlock your encrypted folders first.');
  const meta = { ...e.meta, ...change }, head = fromB64(e.head);
  const box = toB64(await sealMeta(e.key, head, meta));
  await call('PUT', `/mydrops/${encodeURIComponent(slug)}/enc`, { head: e.head, box });
  // Locked while it was being saved: saved all the same, but not opened again.
  if (entries.has(slug)) { entries.set(slug, { ...entries.get(slug)!, meta, box, ...(tags && { tags }) }); setVault({}); }
  return { head: e.head, box };
}
export const rename = (slug: string, name: string) => updateMeta(slug, { name: name.replace(/[\u0000-\u001f\u007f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) });
async function sealTags(key: Uint8Array, tags: string[]): Promise<Pick<FileMeta, 'own'>> {
  return { own: tags.length ? await sealText(key, JSON.stringify({ tags })) : undefined };
}
async function openTags(key: Uint8Array, meta: FileMeta): Promise<string[]> {
  if (!meta.own) return [];
  try {
    const { tags } = JSON.parse(await openText(key, meta.own));
    return Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : [];
  } catch { return []; }
}
/** Tags of an encrypted drop: sealed, for its owner only. */
export async function setTags(slug: string, tags: string[]) {
  if (!master || entries.get(slug)?.guest) throw new Error('Unlock your encrypted folders first.');
  return updateMeta(slug, await sealTags(master, tags), tags);
}
export async function setFilePassphrase(slug: string, pass: string | null) {
  const e = entries.get(slug);
  if (pass && !e) throw new Error('Unlock your encrypted folders first.');
  const slot = pass ? await lockKey(e!.key, pass, fileSlot(fileIdOf(fromB64(e!.head))), slowKdf) : null;
  await call('PUT', `/mydrops/${encodeURIComponent(slug)}/passphrase`, { slot });
}
export async function encryptFile(file: File, notes?: string, note = false, tags: string[] = []): Promise<EncryptedSource> {
  if (!master) throw new Error('Unlock your encrypted folders to upload here.');
  const key = master.slice();
  return EncryptedSource.create(key, file, { name: file.name.slice(0, 255), type: (file.type || 'application/octet-stream').slice(0, 120), size: file.size, ...(notes && { notes: notes.slice(0, 5000) }), ...(note && { note }), ...(tags.length && await sealTags(key, tags)) });
}
// ── Notes ──
/** Forget the readable copy and the header the worker holds: the file's bytes are other ones now. */
function freshBytes(slug: string) {
  const e = entries.get(slug);
  if (e?.blobUrl) URL.revokeObjectURL(e.blobUrl);
  tellWorkers({ type: 'changed', slug });
}
/** An encrypted note's new text, sealed for sending. `done` takes it over here once the server has it. */
export async function sealNote(slug: string, file: File) {
  const e = entries.get(slug);
  if (!e || !master || e.guest) throw new Error('Unlock your encrypted folders to save this note.');
  const src = await EncryptedSource.again(e.key.slice(), fromB64(e.head), file, { ...e.meta, name: file.name.slice(0, 255), size: file.size });
  const enc = await src.record();
  return {
    bytes: await src.read(0, src.size), name: src.name, enc,
    done: async (rev: number) => {
      const now = entries.get(slug);
      if (!now) return; // locked meanwhile: saved all the same
      freshBytes(slug);
      entries.set(slug, { ...now, head: enc.head, box: enc.box, stored: src.size, meta: src.meta, rev, blobUrl: undefined });
      setVault({});
      await prepare(slug).catch(() => {});
    },
  };
}
/** The whole text of an open encrypted note. */
export async function readNote(slug: string): Promise<string> {
  const e = entries.get(slug);
  if (!e) throw new Error('Unlock your encrypted folders first.');
  if (!e.meta.size) return '';
  await ready();
  return (await wholeFile(e)).text();
}
/** An older version, from its stored bytes: its details are in its own header, and the key is the note's. */
export async function openVersion(slug: string, stored: Uint8Array): Promise<{ name: string; text: string }> {
  const e = entries.get(slug);
  if (!e) throw new Error('Unlock your encrypted folders first.');
  await ready();
  const { prelude, box } = splitHeader(stored.subarray(0, HEADER_BYTES));
  const meta = await openMeta(e.key, prelude, box);
  const s = decryptRange(e.key, prelude, stored.length, 0, plainSize(stored.length), async (a, b) => new Response(stored.slice(a, b)).body!);
  return { name: meta.name, text: meta.size ? await new Response(s as BodyInit).text() : '' };
}

/** An unsaved note for an encrypted folder, as this browser may store it. Null while locked. */
export async function sealDraft(text: string) {
  const key = master?.slice(); // locking wipes the other one
  if (!key) return null;
  try { await ready(); return await sealText(key, text); } finally { wipe(key); }
}
export async function openDraft(sealed: { head: string; box: string }) {
  if (!master) throw new Error('Unlock your encrypted folders first.');
  await ready();
  return openText(master, sealed);
}

// ── Reading: the service worker streams; without one, the whole file goes through memory ──
const WHOLE_MAX = 300 * 1024 * 1024;
let swSetup: Promise<boolean> | null = null;
export function ensureSw(): Promise<boolean> {
  return swSetup ??= (async () => {
    const sw = navigator.serviceWorker;
    if (!sw) return false;
    try {
      sw.addEventListener('message', answer);
      await sw.register('/vault-sw.js', { scope: '/' });
      await sw.ready;
      if (!sw.controller) await Promise.race([new Promise((r) => sw.addEventListener('controllerchange', r, { once: true })), new Promise((r) => setTimeout(r, 3000))]);
      sw.startMessages();
      if (sw.controller) setVault({ sw: true });
      return !!sw.controller;
    } catch (err) { console.warn('[encryption] no service worker:', (err as Error)?.message); return false; }
  })();
}
/** The worker keeps no keys of its own: it asks an open page for the file it is about to read. */
function answer(e: MessageEvent) {
  if (e.data?.type === 'vb-dl') return void window.dispatchEvent(new CustomEvent('vb-vault-download', { detail: e.data }));
  if (e.data?.type !== 'vb-key') return;
  const x = entries.get(e.data.slug);
  e.ports[0]?.postMessage(x ? { key: x.key, head: x.head, stored: x.stored, name: x.meta.name, type: x.meta.type, url: storedUrl(x.slug), thumb: storedUrl(x.slug).replace('/download/', '/enc-thumb/') } : null);
}
/** Make the drop readable by URL before a page shows it. */
export async function prepare(slug: string): Promise<void> {
  const e = entries.get(slug);
  if (!e || e.blobUrl || await ensureSw()) return;
  if (e.meta.size > WHOLE_MAX) throw new Error('This browser window can’t stream encrypted files this large. Reload the page, or leave private browsing.');
  const blob = await wholeFile(e);
  if (entries.get(slug) === e) { entries.set(slug, { ...e, blobUrl: URL.createObjectURL(blob) }); setVault({}); }
}
async function wholeFile(e: Entry): Promise<Blob> {
  const s = decryptRange(e.key, fromB64(e.head), e.stored, 0, e.meta.size, (a, b) => storedRange(storedUrl(e.slug), a, b));
  return new Blob([await new Response(s as BodyInit).arrayBuffer()], { type: blobType(e.meta.type) });
}
