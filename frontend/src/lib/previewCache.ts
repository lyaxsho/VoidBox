import { onLeaveAccount, sameAccount } from './account';
import { engine, entries } from './vault';
import { isShowable } from './safeType';
import { BASE_URL, NoAccessError, getFileInfo, getDownloadUrl, pdfThumbFromData, textThumbFromString } from './api';

let forgotten = 0;
/** Ask before loading, call after: false when the result must not be kept or shown any more, because the
 *  account was left, or the drop is encrypted and was locked meanwhile. */
function stillWanted(slug: string): () => boolean {
  const same = sameAccount(), then = forgotten, secret = entries.has(slug);
  return () => same() && (then === forgotten || !(secret || entries.has(slug)));
}

const TTL_MS = 5 * 60 * 1000;
/** Image bytes for tiles and previews stay longer: they never change for a slug. */
const PREVIEW_TTL_MS = 30 * 60 * 1000;

interface CacheEntry<T> { value: T; expiresAt: number }

const fileInfoCache = new Map<string, CacheEntry<any>>();
const noteContentCache = new Map<string, CacheEntry<string>>();
const zipListCache = new Map<string, CacheEntry<string[]>>();
const previewUrlCache = new Map<string, CacheEntry<string>>();

function getEntry<T>(map: Map<string, CacheEntry<T>>, key: string, revokeExpired = false): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    if (revokeExpired) {
      try {
        URL.revokeObjectURL(entry.value as any);
      } catch {}
    }
    map.delete(key);
    return null;
  }
  return entry.value;
}

function setEntry<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttl = TTL_MS): void {
  map.set(key, { value, expiresAt: Date.now() + ttl });
}

export function peekFileInfo(slug: string): any | null {
  return getEntry(fileInfoCache, slug);
}

/** A note's text belongs to one save of it (`rev`); other files have only 0. */
const textKey = (slug: string, rev = 0) => `${slug}@${rev}`;
export function peekNoteContent(slug: string, rev?: number): string | null {
  return getEntry(noteContentCache, textKey(slug, rev));
}
/** The text that was just saved is what a reload would give. */
export const keepNoteContent = (slug: string, rev: number, text: string) => setEntry(noteContentCache, textKey(slug, rev), text);

export function peekZipList(slug: string): string[] | null {
  return getEntry(zipListCache, slug);
}

export function peekPreviewUrl(slug: string): string | null {
  return getEntry(previewUrlCache, slug, true);
}

export async function getCachedFileInfo(slug: string): Promise<any> {
  const hit = getEntry(fileInfoCache, slug);
  if (hit) return hit;
  return refreshFileInfo(slug);
}
/** Asks the server, whatever is kept: what somebody may open can change at any time. */
export async function refreshFileInfo(slug: string): Promise<any> {
  const then = forgotten;
  const wanted = stillWanted(slug);
  try {
    const info = await getFileInfo(slug);
    // Its real name may be in there, opened on the way.
    if (wanted() && (!info?.encrypted || info.locked || entries.has(slug)) && then === forgotten && (peekFileInfo(slug)?.note_rev ?? 0) <= (info?.note_rev ?? 0)) setEntry(fileInfoCache, slug, info);
    return info;
  } catch (err) {
    // The server answered and said no (or that it is gone): nothing kept of it may show again.
    if (err instanceof NoAccessError || (err as { gone?: boolean })?.gone) invalidatePreviewCache(slug);
    throw err;
  }
}
/** Read a moment ago: no need to ask again. */
export const fileInfoIsNew = (slug: string) => (fileInfoCache.get(slug)?.expiresAt ?? 0) - TTL_MS > Date.now() - 5000;

function authHeaders(): HeadersInit {
  const token = localStorage.getItem('voidbox_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** `secret`: the file is encrypted. While it is locked this throws: what the server has of it is scrambled, and must never pass for its text. */
export async function getCachedNoteContent(slug: string, rev?: number, secret = !!peekFileInfo(slug)?.encrypted): Promise<string> {
  const key = textKey(slug, rev);
  if (secret && !entries.has(slug)) throw new Error('Unlock your encrypted folders first.');
  const hit = getEntry(noteContentCache, key);
  if (hit !== null) return hit;
  const wanted = stillWanted(slug);
  if (entries.get(slug)?.meta.note) { // all of it: somebody may edit it
    const text = await (await engine()).readNote(slug);
    if (entries.has(slug) && wanted()) setEntry(noteContentCache, key, text);
    return text;
  }
  if (entries.has(slug)) { // encrypted: the server can't read it, so the text comes decrypted, first 2 MB
    const res = await fetch(getDownloadUrl(slug, { preview: true }), entries.get(slug)!.meta.size ? { headers: { Range: `bytes=0-${2 * 1024 * 1024 - 1}` } } : undefined);
    if (!res.ok) throw new Error('Could not load the text');
    const text = await res.text();
    if (entries.has(slug) && wanted()) setEntry(noteContentCache, key, text);
    return text;
  }
  const res = await fetch(`${BASE_URL}/note-content/${encodeURIComponent(slug)}?v=${rev ?? 0}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Could not load note');
  const text = await res.text();
  if (wanted()) setEntry(noteContentCache, key, text);
  return text;
}

export async function getCachedZipList(slug: string): Promise<string[]> {
  const hit = getEntry(zipListCache, slug);
  if (hit) return hit;
  if (entries.has(slug)) throw new Error('Encrypted: only the browser can read it');
  const wanted = stillWanted(slug);
  const res = await fetch(`${BASE_URL}/zip-list/${encodeURIComponent(slug)}`, { headers: authHeaders() });
  const data = await res.json();
  const files: string[] = data.files || [];
  if (wanted()) setEntry(zipListCache, slug, files);
  return files;
}

export async function getCachedPreviewUrl(slug: string): Promise<string> {
  const hit = getEntry(previewUrlCache, slug, true);
  if (hit) return hit;

  const wanted = stillWanted(slug);
  if (entries.has(slug)) await engine().then((e) => e.prepare(slug));
  const url = getDownloadUrl(slug, { preview: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error('Failed to fetch preview data');
  const blob = await res.blob();
  if (!isShowable(blob.type)) return url; // an SVG draws from its own address, never from one that belongs to the app
  if (!wanted()) throw new Error('Closed meanwhile');
  const objectUrl = URL.createObjectURL(blob);
  setEntry(previewUrlCache, slug, objectUrl, PREVIEW_TTL_MS);
  return objectUrl;
}

export async function getQuickPreviewText(slug: string, signal: AbortSignal): Promise<string> {
  const maxBytes = 16 * 1024;
  const res = await fetch(getDownloadUrl(slug, { preview: true }), {
    headers: { ...authHeaders(), Range: 'bytes=0-' + (maxBytes - 1) },
    signal,
  });
  if (!res.ok || !res.body) throw new Error('Could not load text preview');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let remaining = maxBytes;
  let text = '';
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = value.subarray(0, remaining);
      text += decoder.decode(bytes, { stream: true });
      remaining -= bytes.length;
    }
    return text + decoder.decode() + (remaining === 0 ? '\n…' : '');
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** What was just saved, without asking for it again. */
export function patchFileInfo(slug: string, now: object): void {
  const info = peekFileInfo(slug);
  if (info) setEntry(fileInfoCache, slug, { ...info, ...now });
}

export function invalidateFileInfo(slug: string): void {
  fileInfoCache.delete(slug);
}

export function invalidatePreviewCache(slug: string): void {
  invalidateFileInfo(slug);
  for (const key of noteContentCache.keys()) if (key.startsWith(`${slug}@`)) noteContentCache.delete(key);
  zipListCache.delete(slug);
  
  const previewEntry = previewUrlCache.get(slug);
  if (previewEntry) {
    try {
      URL.revokeObjectURL(previewEntry.value);
    } catch {}
    previewUrlCache.delete(slug);
  }
}

export function clearAllPreviewCache(): void {
  fileInfoCache.clear();
  noteContentCache.clear();
  zipListCache.clear();
  
  for (const entry of previewUrlCache.values()) {
    try {
      URL.revokeObjectURL(entry.value);
    } catch {}
  }
  previewUrlCache.clear();
}

/** Encrypted folders were locked, or the account left: drop every preview. */
export function forgetDecrypted(): void {
  forgotten++;
  clearAllPreviewCache();
  docThumbs.clear();
  videoPosters.clear();
}

const docThumbs = new Map<string, Promise<string | undefined>>();
const videoPosters = new Map<string, Promise<string | undefined>>();
onLeaveAccount(forgetDecrypted);
// Two posters decode at once: one slow video no longer holds up every tile behind it.
const POSTER_SLOTS = 2;
let posterBusy = 0;
const posterWaiting: (() => void)[] = [];
function posterSlot(): Promise<() => void> {
  const release = () => { posterBusy--; posterWaiting.shift()?.(); };
  if (posterBusy < POSTER_SLOTS) { posterBusy++; return Promise.resolve(release); }
  return new Promise((resolve) => posterWaiting.push(() => { posterBusy++; resolve(release); }));
}

export function getVideoPoster(slug: string): Promise<string | undefined> {
  const existing = videoPosters.get(slug);
  if (existing) return existing;
  const wanted = stillWanted(slug);
  // Range requests: metadata first, then only the bytes around the poster frame.
  const poster = posterSlot().then((release) => new Promise<string | undefined>((resolve) => {
    const video = document.createElement('video');
    const timer = window.setTimeout(() => finish(), 8000);
    let finished = false;
    function finish(value?: string) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      release();
      resolve(value);
    }
    function draw() {
      if (!video.videoWidth || !video.videoHeight) return;
      try {
        const scale = Math.min(480 / video.videoWidth, 480 / video.videoHeight, 1);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) return finish();
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL('image/jpeg', .76));
      } catch { finish(); }
    }
    video.crossOrigin = 'anonymous';
    video.preload = 'metadata';
    video.muted = true;
    // iOS Safari never decodes a frame for a video that is not muted + inline.
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > .1) video.currentTime = Math.min(1, video.duration / 5);
    };
    video.onloadeddata = () => { if (!video.seeking) draw(); };
    video.onseeked = draw;
    video.onerror = () => finish();
    video.src = getDownloadUrl(slug, { preview: true });
  }));
  if (videoPosters.size >= 60) videoPosters.delete(videoPosters.keys().next().value!);
  videoPosters.set(slug, poster);
  const shown = poster.then((value) => (wanted() ? value : undefined));
  void poster.then(value => { if (!value && videoPosters.get(slug) === poster) videoPosters.delete(slug); });
  return shown;
}

const DOC_THUMB_PDF_MAX = 8 * 1024 * 1024;

/** Data saver on, or a 2G-class link: drawing PDF tile art (pdf.js + worker + whole file) is not worth it. */
function constrainedNetwork(): boolean {
  const connection = (navigator as any).connection;
  return !!connection && (connection.saveData === true || /(^|-)2g$/.test(String(connection.effectiveType || '')));
}

/** Resolves once the browser is idle (or after `timeout`), so tile art never competes with the page itself. */
function whenIdle(timeout = 3000): Promise<void> {
  return new Promise((resolve) => {
    const ric = (window as any).requestIdleCallback as undefined | ((cb: () => void, opts?: { timeout: number }) => number);
    if (ric) ric(() => resolve(), { timeout });
    else setTimeout(resolve, 600);
  });
}

// One PDF thumbnail at a time: each pulls the whole file and parses it.
let pdfThumbQueue: Promise<unknown> = Promise.resolve();

/**
 * Library tile art for drops uploaded before thumbnails were made for PDFs and text:
 * draws the first page / first lines once, then keeps it for this session.
 */
export function getDocThumb(slug: string, kind: 'pdf' | 'text', size = 0): Promise<string | undefined> {
  const key = `vb-thumb:${slug}`;
  const existing = docThumbs.get(slug);
  if (existing) return existing;
  const wanted = stillWanted(slug);
  const work = (async () => {
    const secret = entries.has(slug); // decrypted art never goes to the browser's storage
    if (!secret) try {
      const stored = sessionStorage.getItem(key);
      if (stored) return stored;
    } catch { /* storage blocked */ }
    if (kind === 'pdf' && (!size || size > DOC_THUMB_PDF_MAX)) return undefined;
    let url: string | undefined;
    if (kind === 'pdf') {
      if (constrainedNetwork()) return undefined;
      // Background work: wait for an idle moment, and drop it if the person has already moved on to
      // another page (e.g. opened a text file's preview): pdf.js and its worker load only for real need.
      const askedOn = location.pathname;
      const run = pdfThumbQueue.then(async () => {
        await whenIdle();
        if (location.pathname !== askedOn || document.visibilityState === 'hidden') throw new Error('stale');
        const res = await fetch(getDownloadUrl(slug, { preview: true }));
        if (!res.ok) return undefined;
        return pdfThumbFromData(new Uint8Array(await res.arrayBuffer())); // imports pdf.js lazily
      });
      pdfThumbQueue = run.catch(() => undefined);
      try { url = await run; } catch {
        docThumbs.delete(slug); // not drawn yet: let the tile ask again next time it is on screen
        return undefined;
      }
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try { url = textThumbFromString(await getQuickPreviewText(slug, controller.signal)); } finally { clearTimeout(timer); }
    }
    if (url && !secret && wanted()) { try { sessionStorage.setItem(key, url); } catch { /* full */ } }
    return wanted() ? url : undefined;
  })().catch(() => undefined);
  docThumbs.set(slug, work);
  return work;
}
