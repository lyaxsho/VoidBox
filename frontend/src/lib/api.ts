import { formatNote, nameForTitle } from './noteText';
import { engine, entries, getVault, isEncrypted, overlay, vaultUrl } from './vault';
import { brightness, DARK, frameTimes } from './videoFrame';

/** The live site never talks to a program on the visitor's own computer: without its setting it only asks itself. */
export const BASE_URL: string = import.meta.env.VITE_BACKEND_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:4000/api');

/**
 * Share or copy a link. On devices with the Web Share API (mostly mobile), opens the native share sheet.
 * Otherwise falls back to clipboard copy. Returns 'shared' | 'copied' | 'cancelled' | 'failed'.
 */
export async function shareOrCopy(opts: { title?: string; text?: string; url: string }): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const canShare = typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function';
  // Heuristic: only use native share on touch/mobile devices; desktops with share API still prefer clipboard.
  const isMobile = typeof window !== 'undefined' && (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    || (window.matchMedia && window.matchMedia('(max-width: 768px)').matches && 'ontouchstart' in window)
  );
  if (canShare && isMobile) {
    try {
      await (navigator as any).share(opts);
      return 'shared';
    } catch (err: any) {
      if (err?.name === 'AbortError') return 'cancelled';
      // fall through to clipboard
    }
  }
  try {
    await navigator.clipboard.writeText(opts.url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

const THUMB_MAX = 560;
const THUMB_QUALITY = 0.8;

function canvasToThumb(source: CanvasImageSource, width: number, height: number): string | undefined {
  if (!width || !height) return undefined;
  const ratio = Math.min(THUMB_MAX / width, THUMB_MAX / height, 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.imageSmoothingQuality = 'high';
  context.fillStyle = '#fff'; // transparent PNGs and PDFs get a white page instead of black
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', THUMB_QUALITY);
}

/** A stored-size picture from one that a page has drawn. `video`: undefined when it is too dark to say anything. */
export function smallPicture(url: string, video = false): Promise<string | undefined> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { try { resolve(video && lightOf(img) < DARK ? undefined : canvasToThumb(img, img.naturalWidth, img.naturalHeight)); } catch { resolve(undefined); } };
    img.onerror = () => resolve(undefined);
    img.src = url;
  });
}

function imageThumb(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      try { resolve(canvasToThumb(img, img.naturalWidth, img.naturalHeight)); } catch { resolve(undefined); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(undefined); };
    img.src = url;
  });
}

/** After a first, dark frame: how long to look for a better one before that one is used. */
const LOOK_FURTHER_MS = 3000;
function videoThumb(file: File, stop: AbortSignal): Promise<string | undefined> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    let done = false, times: number[] = [], enough: ReturnType<typeof setTimeout> | undefined;
    let best: { light: number; image?: string } | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(enough);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(best?.image);
    };
    const draw = () => {
      if (done) return;
      try {
        const light = lightOf(video);
        if (!best || light > best.light) best = { light, image: canvasToThumb(video, video.videoWidth, video.videoHeight) };
        const next = light < DARK ? times.shift() : undefined;
        if (next === undefined) return finish();
        enough ??= setTimeout(finish, LOOK_FURTHER_MS);
        video.currentTime = next;
      } catch { finish(); }
    };
    // iOS Safari only decodes frames for muted, inline video and ignores preload="metadata".
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    video.onloadedmetadata = () => {
      times = frameTimes(video.duration);
      const first = times.shift()!;
      if (first > 0) video.currentTime = first;
    };
    video.onseeked = draw;
    video.onloadeddata = () => { if (!video.seeking && video.currentTime === 0 && !(video.duration > 0.2)) draw(); };
    video.onerror = finish;
    stop.addEventListener('abort', finish, { once: true }); // a stuck decoder is let go, not left running
    video.src = url;
    video.load();
  });
}
/** The brightness of a picture, or of the frame a video is on, from a tiny copy of it. */
function lightOf(source: CanvasImageSource): number {
  const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(source, 0, 0, 32, 18);
  return brightness(context.getImageData(0, 0, 32, 18).data);
}

async function pdfThumb(file: File): Promise<string | undefined> {
  return pdfThumbFromData(new Uint8Array(await file.arrayBuffer()));
}

/** First page of a PDF as a small JPEG data URL. */
export async function pdfThumbFromData(data: Uint8Array): Promise<string | undefined> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  }
  const loading = pdfjs.getDocument({ data });
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(THUMB_MAX / base.width, THUMB_MAX / base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvasToThumb(canvas, canvas.width, canvas.height);
  } finally {
    void loading.destroy().catch(() => {});
  }
}

export const TEXT_THUMB = /\.(txt|md|csv|tsv|log|json|xml|ya?ml|js|jsx|ts|tsx|py|css|html?|sh|sql|ini|toml|go|rs|java|c|cpp|h|rb|php)$/i;

async function textThumb(file: File): Promise<string | undefined> {
  return textThumbFromString(await file.slice(0, 4096).text());
}

/** The first lines of a text file drawn as a small page. */
export function textThumbFromString(raw: string): string | undefined {
  const text = raw.replace(/\t/g, '  ');
  const lines = text.split(/\r?\n/).slice(0, 22);
  const canvas = document.createElement('canvas');
  canvas.width = 420;
  canvas.height = 320;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.fillStyle = '#f4f3f8';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#26242e';
  context.font = '13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  lines.forEach((line, index) => context.fillText(line.slice(0, 56), 20, 30 + index * 13.5));
  return canvas.toDataURL('image/jpeg', THUMB_QUALITY);
}

/**
 * Best-effort preview image made in the browser at upload time (stored with the drop, so the
 * library never has to download the file to draw a tile). Never throws and never hangs: mobile
 * browsers can stall on unsupported video codecs or HEIC, and the upload waits for this.
 */
export async function generateThumbnail(file: File): Promise<string | undefined> {
  const name = file.name.toLowerCase();
  const stop = new AbortController();
  let work: Promise<string | undefined> | undefined;
  try {
    if (file.type.startsWith('image/') && file.size <= 40 * 1024 * 1024) work = imageThumb(file);
    else if (file.type.startsWith('video/')) work = videoThumb(file, stop.signal);
    else if ((file.type === 'application/pdf' || name.endsWith('.pdf')) && file.size <= 60 * 1024 * 1024) work = pdfThumb(file);
    else if ((file.type.startsWith('text/') || TEXT_THUMB.test(name)) && file.size > 0) work = textThumb(file);
  } catch {
    work = undefined;
  }
  if (!work) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => { timer = setTimeout(() => { stop.abort(); setTimeout(resolve, 0, undefined); }, 8000); }); // a video hands over what it has by then
  try {
    return await Promise.race([work.catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

export interface UploadResponse {
  storage_mode?: string;
  bg_upload?: boolean;
  backend?: 'local';
  slug: string;
  file: {
    name: string;
    size: number;
    mimetype: string;
    created_at: string;
    download_count: number;
    expiry_at: string | null;
  };
}

export async function uploadFile(
  file: File,
  options?: {
    expiry_at?: string;
    expiry_days?: number;
    user_id?: string;
    upload_id?: string;
    thumbnail?: string;
    /** @deprecated top-level folder by name (old flat folders); use folder_id. */
    folder?: string;
    /** Folder id (lib/folders.ts); omit or '' for the top level. */
    folder_id?: string | null;
    notes?: string;
    /** Who can open it: 'restricted' (default) or 'link'. */
    access?: ShareAccess;
    onProgress?: (progress: number, loaded: number, total: number) => void;
    signal?: AbortSignal;
  }
): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);
    if (options?.expiry_at) formData.append('expiry_at', options.expiry_at);
    if (options?.expiry_days) formData.append('expiry_days', String(options.expiry_days));
    if (options?.user_id) formData.append('user_id', options.user_id);
    if (options?.upload_id) formData.append('upload_id', options.upload_id);
    if (options?.thumbnail) formData.append('thumbnail', options.thumbnail);
    if (options?.folder_id) formData.append('folder_id', options.folder_id);
    else if (options?.folder) formData.append('folder', options.folder);
    if (options?.notes) formData.append('notes', options.notes);
    if (options?.access) formData.append('access', options.access);

    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && options?.onProgress) {
        const progress = Math.round((e.loaded / e.total) * 100);
        options.onProgress(progress, e.loaded, e.total);
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const response = JSON.parse(xhr.responseText);
          resolve(response);
        } catch {
          reject(new Error('Invalid response'));
        }
      } else {
        try {
          const errBody = JSON.parse(xhr.responseText);
          const err = new Error(errBody.error || `Upload failed: ${xhr.status}`);
          (err as any).code = errBody.code;
          (err as any).status = xhr.status;
          reject(err);
        } catch {
          const err = new Error(`Upload failed: ${xhr.status} ${xhr.statusText}`);
          (err as any).status = xhr.status;
          reject(err);
        }
      }
    });

    xhr.addEventListener('error', () => {
      const err = new Error('Upload failed: Network error');
      (err as any).isNetworkError = true;
      reject(err);
    });

    xhr.open('POST', `${BASE_URL}/upload`);
    const token = localStorage.getItem('voidbox_token');
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    if (options?.signal) {
      if (options.signal.aborted) {
        const err: any = new Error('Upload cancelled');
        err.isAbort = true;
        return reject(err);
      }
      options.signal.addEventListener('abort', () => {
        try { xhr.abort(); } catch {}
        const err: any = new Error('Upload cancelled');
        err.isAbort = true;
        reject(err);
      });
    }
    xhr.send(formData);
  });
}

function isTransientUploadError(err: any): boolean {
  if (err?.isAbort) return false;
  if (err?.isNetworkError) return true;
  const status = err?.status;
  if (status === 502 || status === 504 || status === 408) return false;
  if (typeof status === 'number' && status >= 500 && status < 600) return true;
  if (status === 429) return true;
  return false;
}

export async function uploadFileWithRetry(
  file: File,
  options: Parameters<typeof uploadFile>[1] & { maxRetries?: number; onRetry?: (attempt: number, err: any) => void } = {}
): Promise<UploadResponse> {
  const { maxRetries = 2, onRetry, ...rest } = options;
  let attempt = 0;
  let lastErr: any;
  while (attempt <= maxRetries) {
    try {
      return await uploadFile(file, rest);
    } catch (err: any) {
      lastErr = err;
      if (attempt >= maxRetries || !isTransientUploadError(err)) throw err;
      const delay = 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      onRetry?.(attempt + 1, err);
      await new Promise((r) => setTimeout(r, delay));
      attempt++;
    }
  }
  throw lastErr;
}

/** Auth header for reads: drops can be restricted to their owner and the people it is shared with. */
export function authHeader(): Record<string, string> {
  const token = localStorage.getItem('voidbox_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Thrown when the drop exists but this visitor may not open it (signedIn tells which screen to show). */
export class NoAccessError extends Error {
  constructor(public signedIn: boolean) { super(signedIn ? 'You need access' : 'Sign in to open'); }
}

export async function getFileInfo(slug: string) {
  const res = await fetch(`${BASE_URL}/file/${encodeURIComponent(slug)}`, { headers: authHeader() });
  if (res.status === 401 || res.status === 403) {
    const body = await res.json().catch(() => ({}));
    if (body.code === 'no_access') throw new NoAccessError(Boolean(body.signed_in));
  }
  if (!res.ok) throw Object.assign(new Error('File not found'), { gone: res.status < 500 && res.status !== 429 });
  const info = await res.json();
  if (!isEncrypted(info)) return info;
  // Encrypted: the real name, type and size when this browser holds the key; `locked` when it doesn't.
  const row = { ...info, id: slug, slug };
  if (info.role === 'owner' && getVault().status === 'open') await engine().then((e) => e.openRows([row]));
  if (entries.has(slug)) await engine().then((e) => e.prepare(slug));
  return { ...overlay(row), locked: !entries.has(slug) };
}

/** Download-only token from the stored user (never the login token: URLs get shared and logged). */
export function getDownloadToken(): string | null {
  try {
    return JSON.parse(localStorage.getItem('voidbox_user') || 'null')?.download_token || null;
  } catch {
    return null;
  }
}

/** A drop's stored thumbnail. Its token opens thumbnails only (older servers send just the download token). */
export function thumbUrl(slug: string): string {
  let token: string | null = null;
  try { token = JSON.parse(localStorage.getItem('voidbox_user') || 'null')?.thumb_token || getDownloadToken(); } catch { /* signed out */ }
  return `${BASE_URL}/thumb/${encodeURIComponent(slug)}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

/** `preview` marks in-app viewing so it is not counted as a download. */
export function getDownloadUrl(slug: string, opts: { preview?: boolean } = {}) {
  const decrypted = vaultUrl(slug, opts.preview);
  if (decrypted) return decrypted;
  const token = getDownloadToken();
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (opts.preview) params.set('preview', '1');
  const q = params.toString();
  return `${BASE_URL}/download/${encodeURIComponent(slug)}${q ? `?${q}` : ''}`;
}

export async function flagFile({ slug, file_id, reason }: { slug?: string; file_id?: string; reason: string }) {
  const res = await fetch(`${BASE_URL}/flag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, file_id, reason }),
  });
  if (!res.ok) throw new Error('Flag failed');
  return res.json();
}

/** `encrypted`: the folder is an encrypted one, so the note is sealed here first. If that can't be done this throws; it never sends the text. */
export async function uploadNote(title: string, content: string, options?: { expiry_at?: string; expiry_days?: number; user_id?: string; folder_id?: string; encrypted?: boolean }) {
  const formData = new FormData();
  const filename = nameForTitle(title);
  const file = new File([formatNote(title, content)], filename, { type: 'text/plain' });
  if (options?.encrypted) {
    const source = await (await engine()).encryptFile(file, undefined, true);
    formData.append('file', await source.read(0, source.size), source.name);
    formData.append('enc', JSON.stringify(await source.record()));
  } else {
    formData.append('file', file, filename);
    formData.append('is_note', 'true');
  }
  if (options?.folder_id) formData.append('folder_id', options.folder_id);
  if (options?.expiry_at) formData.append('expiry_at', options.expiry_at);
  if (options?.expiry_days) formData.append('expiry_days', String(options.expiry_days));
  if (options?.user_id) formData.append('user_id', options.user_id);
  const token = localStorage.getItem('voidbox_token');
  const res = await fetch(`${BASE_URL}/upload`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data?.error || 'Note upload failed'), { code: data?.code });
  }
  return res.json() as Promise<UploadResponse>;
} 
// ── Sharing (Drive-style) ───────────────────────────────────────────────────────────────────
/** restricted = owner + people added (share links off); links = also the share links made; link = anyone with the address. */
export type ShareAccess = 'restricted' | 'links' | 'link';
export interface SharePerson { email: string; name: string | null; has_account: boolean; /** When their access ends; null = it doesn't. */ until?: string | null }
export interface ShareState { access: ShareAccess; people: SharePerson[]; encrypted?: boolean; has_passphrase?: boolean }

function jsonAuthHeaders(): HeadersInit {
  const token = localStorage.getItem('voidbox_token');
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

async function shareRequest(slug: string, init?: RequestInit): Promise<ShareState> {
  const res = await fetch(`${BASE_URL}/mydrops/${encodeURIComponent(slug)}/share`, { headers: jsonAuthHeaders(), ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not update sharing.');
  return data as ShareState;
}

export const getShare = (slug: string) => shareRequest(slug);
/** Adds people and emails them. `emailed` can be lower: there is a daily limit on invite emails. */
export const invitePeople = (slug: string, invite: { emails: string[]; message: string; days: 0 | 7 | 30 }) =>
  shareRequest(slug, { method: 'PATCH', body: JSON.stringify({ invite }) }) as Promise<ShareState & { emailed: number }>;
export const updateShare = (slug: string, patch: { access?: ShareAccess; people?: string[] }) =>
  shareRequest(slug, { method: 'PATCH', body: JSON.stringify(patch) });

/** `confirm_email`: nothing is listed until this account has shown that its address is theirs. */
export async function fetchSharedWithMe(): Promise<{ files: any[]; confirm_email?: boolean }> {
  const res = await fetch(`${BASE_URL}/shared-with-me`, { headers: jsonAuthHeaders() });
  if (!res.ok) throw new Error('Could not load drops shared with you.');
  const { files, confirm_email } = await res.json();
  return { files: files || [], confirm_email };
}

// ── Share links (Phase 5) ───────────────────────────────────────────────────────────────────
export type LinkState = 'active' | 'expired' | 'revoked' | 'limit';
export interface ShareLink {
  id: string; token: string; slug: string; label: string; url_path: string; has_password: boolean;
  expires_at: string | null; revoked_at: string | null; max_downloads: number | null; downloads: number;
  created_at: string; last_used_at: string | null; state: LinkState;
  /** Would work, but its file is Restricted. */
  off?: boolean;
  file?: { name: string; mimetype?: string; size?: number; trashed?: boolean } | null;
  /** A link to a folder or to several files; without it, to one drop. */
  kind?: 'folder' | 'files'; folder_id?: string | null; title?: string;
  /** Links page: what it opens now. null: the folder is gone. */
  set?: { name: string; files: number; names: string[] } | null;
}
/** What a link to a folder or to several files would open, and what it leaves out. */
export interface SetSummary {
  name: string; files: number; bytes: number; deeper: { files: number; folders: number; name: string };
  restricted: { slug: string; name: string; people: number }[]; sealed: number; not_yours: number;
  /** Links the restricted files already have, which work again once they are included. */
  waiting: number;
}
export interface NewLinkInput { label?: string; title?: string; include?: string[]; expires_in_days?: number; expires_at?: string; password?: string | null; max_downloads?: number | null }

async function jsonReq<T>(path: string, init?: RequestInit, fallback = 'Request failed.'): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: jsonAuthHeaders(), ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || fallback), { status: res.status, data });
  return data as T;
}
export const linkUrl = (token: string) => new URL('/s/' + token, window.location.origin).href;
export const listDropLinks = (slug: string) => jsonReq<{ links: ShareLink[] }>(`/mydrops/${encodeURIComponent(slug)}/links`).then((r) => r.links);
export const listAllLinks = () => jsonReq<{ links: ShareLink[] }>('/links').then((r) => r.links);
/** A file open to anyone at its own address. It has no settings of its own: they are in its Share dialog. */
export interface DefaultLink { slug: string; name: string; mimetype?: string; size?: number; created_at: string; expires_at: string | null; downloads: number }
export const listLinksPage = () => jsonReq<{ links: ShareLink[]; default_links?: DefaultLink[] }>('/links?defaults=1');
export const fileUrl = (slug: string) => new URL('/file/' + slug, window.location.origin).href;
export const createLink = (slug: string, body: NewLinkInput) =>
  jsonReq<ShareLink & { access: ShareAccess }>(`/mydrops/${encodeURIComponent(slug)}/links`, { method: 'POST', body: JSON.stringify(body), headers: { ...jsonAuthHeaders(), 'Idempotency-Key': crypto.randomUUID() } as any }, 'Could not create the link.');
const linkPost = <T,>(path: string, body: unknown, fallback: string) =>
  jsonReq<T>(path, { method: 'POST', body: JSON.stringify(body), headers: { ...jsonAuthHeaders(), 'Idempotency-Key': crypto.randomUUID() } as any }, fallback);
const folderLinks = (id: string) => `/folders/${encodeURIComponent(id)}/links`;
export const listFolderLinks = (id: string) => jsonReq<{ links: ShareLink[]; summary: SetSummary }>(folderLinks(id), undefined, 'Could not load the links.');
export const createFolderLink = (id: string, body: NewLinkInput) => linkPost<ShareLink & { summary: SetSummary }>(folderLinks(id), body, 'Could not create the link.');
export const includeInFolderLinks = (id: string, slugs: string[]) => linkPost<{ summary: SetSummary }>(`${folderLinks(id)}/include`, { slugs }, 'Could not include it.').then((r) => r.summary);
export const checkFilesLink = (slugs: string[]) => linkPost<{ summary: SetSummary }>('/links/check', { slugs }, 'Could not check these files.').then((r) => r.summary);
export const createFilesLink = (slugs: string[], body: NewLinkInput) => linkPost<ShareLink>('/links', { slugs, ...body }, 'Could not create the link.');
export const editLink = (id: string, patch: NewLinkInput & { revoked?: boolean }) =>
  jsonReq<ShareLink>(`/links/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }, 'Could not change the link.');
export const revokeLink = (id: string) => jsonReq<ShareLink>(`/links/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not revoke the link.');
export const revokeLinks = (ids: string[]) => jsonReq<{ revoked: number }>('/links/revoke', { method: 'POST', body: JSON.stringify({ ids }) }, 'Could not revoke the links.');

// Public side (/s/:token): no auth needed; the owner's own token rides along so their downloads don't count.
/** With a password still to give there is nothing about the file, only who shares it (when they gave a name). */
export type PublicLink = { needs_password: true; unlocked: false; shared_by?: string | null }
  | { kind?: undefined; label: string; needs_password: boolean; unlocked: true; shared_by?: string | null; expires_at: string | null; downloads_left: number | null; /** Left out by an older server. */ can_download?: boolean; name: string; size: number; mimetype?: string; download_path: string }
  | SharedSet;
/** A folder or several files. The ids mean something only with this link. */
export interface SharedSet {
  kind: 'folder' | 'files'; needs_password: boolean; unlocked: true; shared_by?: string | null; expires_at: string | null; downloads_left: number | null; title: string;
  folders: { id: string; name: string; parent: string | null }[];
  files: { id: string; name: string; size: number; mimetype: string; folder: string | null; has_thumbnail: boolean }[];
}
export const openPublicLink = (token: string, grant?: string) =>
  jsonReq<PublicLink>(`/s/${encodeURIComponent(token)}`, { credentials: 'include', headers: { ...jsonAuthHeaders(), ...(grant && { 'X-Link-Grant': grant }) } as any });
export const unlockPublicLink = (token: string, password: string) =>
  jsonReq<{ grant: string | null; expires_at: string | null }>(`/s/${encodeURIComponent(token)}/unlock`, { method: 'POST', credentials: 'include', body: JSON.stringify({ password }) });
export function publicLinkDownloadUrl(token: string, opts: { grant?: string | null; preview?: boolean; file?: string } = {}) {
  const q = new URLSearchParams();
  if (opts.file) q.set('file', opts.file);
  if (opts.grant) q.set('grant', opts.grant);
  if (opts.preview) q.set('preview', '1');
  const s = q.toString();
  return `${BASE_URL}/s/${encodeURIComponent(token)}/download${s ? '?' + s : ''}`;
}

/** Asks whether a download would work now, so a refusal shows on the page. Counts nothing. */
export const checkPublicDownload = (token: string, opts: { grant?: string | null; file?: string }) => {
  const url = publicLinkDownloadUrl(token, opts);
  return jsonReq<{ ok: true }>(`${url}${url.includes('?') ? '&' : '?'}check=1`.slice(BASE_URL.length), { credentials: 'include' }, 'Could not start the download.').then(() => url);
};
/** The first lines of a text on a link with a download limit; null for anything else. */
export const publicPeek = (token: string, opts: { grant?: string | null; file?: string }) =>
  jsonReq<{ text: string | null }>(publicSetUrl(token, 'peek', opts).slice(BASE_URL.length), { credentials: 'include' }).then((r) => r.text);

/** The small picture of a shared file, or the ZIP of everything (of one `folder`). */
export function publicSetUrl(token: string, what: 'thumb' | 'zip' | 'peek', opts: { grant?: string | null; file?: string; folder?: string }) {
  const q = new URLSearchParams(Object.entries(opts).filter((e): e is [string, string] => !!e[1])).toString();
  return `${BASE_URL}/s/${encodeURIComponent(token)}/${what}${q ? '?' + q : ''}`;
}
/** Asks whether the ZIP can start now, so a refusal shows on the page and not as a page of code. */
export const checkPublicZip = (token: string, opts: { grant?: string | null; folder?: string }) => {
  const url = publicSetUrl(token, 'zip', opts);
  return jsonReq<{ files: number }>(`${url}${url.includes('?') ? '&' : '?'}check=1`.slice(BASE_URL.length), { credentials: 'include' }, 'Could not start the download.').then(() => url);
};

// ── Personal access tokens (Settings → Developer) ────────────────────────────────────────────
export interface ApiTokenInfo { id: string; name: string; prefix: string; scopes: string[]; created_at: string; last_used_at: string | null; expires_at: string | null; revoked_at: string | null }
export const listTokens = () => jsonReq<{ tokens: ApiTokenInfo[]; scopes: string[] }>('/tokens');
export const createToken = (body: { name: string; scopes: string[]; expires_days?: number }) =>
  jsonReq<ApiTokenInfo & { token: string }>('/tokens', { method: 'POST', body: JSON.stringify(body) }, 'Could not create the token.');
/** Shows the server that the account is still theirs, with the password or an emailed code: createToken needs it (code confirm_needed). */
export const confirmIdentity = (proof: { password: string } | { code: string }) => jsonReq<{ confirmed_until: string }>('/auth/confirm', { method: 'POST', body: JSON.stringify(proof) }, 'Could not check that. Try again.');
export const sendConfirmCode = () => jsonReq<{ message: string }>('/auth/confirm/code', { method: 'POST', body: '{}' }, 'Could not send the code. Try again.');
export const revokeToken = (id: string) => jsonReq<{ success: boolean }>(`/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not revoke the token.');
