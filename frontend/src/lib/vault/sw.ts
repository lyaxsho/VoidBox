/**
 * Service worker for encrypted drops (built to /vault-sw.js by vite.config.ts). It answers only
 * /__vault/… : fetches the matching encrypted range, decrypts it and hands the plain bytes to the
 * page, so <video>, <img> and downloads work and seek as usual. All other requests pass untouched.
 */
import { blobType, isShowable } from '../safeType';
import { decryptRange, fromB64, openThumb, plainSize, ready } from './crypto';

interface Item { key: Uint8Array; head: string; stored: number; name: string; type: string; url: string; thumb: string }
const sw = self as any;
/** What a page answered is good for a minute: after that it is asked again, so a lock or a new sign-in counts
 *  even where its message didn't arrive. */
const FRESH_MS = 60_000;
const items = new Map<string, { at: number; item: Promise<Item | null> }>();
let epoch = 0;

sw.addEventListener('install', () => sw.skipWaiting());
sw.addEventListener('activate', (e: any) => e.waitUntil(sw.clients.claim()));
sw.addEventListener('message', (e: any) => { if (e.data?.type === 'lock') { items.clear(); epoch++; } else if (e.data?.type === 'changed') items.delete(e.data.slug); });

/** Undefined: no answer. Null: the page has no key for it. */
const ask = (client: any, slug: string) => new Promise<Item | null | undefined>((resolve) => {
  const { port1, port2 } = new MessageChannel();
  const t = setTimeout(() => resolve(undefined), 3000);
  port1.onmessage = (m) => { clearTimeout(t); resolve(m.data); };
  client.postMessage({ type: 'vb-key', slug }, [port2]);
});
function find(slug: string, clientId: string): Promise<Item | null> {
  const known = items.get(slug);
  if (known && Date.now() - known.at < FRESH_MS) return known.item;
  const at = epoch;
  const p = (async () => {
    const all: any[] = await sw.clients.matchAll({ type: 'window' });
    all.sort((a, b) => Number(b.id === clientId) - Number(a.id === clientId));
    let silent = false;
    for (const c of all) { const got = await ask(c, slug); if (got) return at === epoch ? got : null; silent ||= got === undefined; }
    // A page too busy to answer isn't a locked one: go on with what it said before.
    return silent && known && at === epoch ? known.item : null;
  })();
  items.set(slug, { at: Date.now(), item: p });
  void p.then((x) => { if (!x && items.get(slug)?.item === p) items.delete(slug); });
  return p;
}

/** Stored bytes [start, end), carrying on where a dropped connection stopped. */
function storedReader(url: string) {
  return async (start: number, end: number): Promise<ReadableStream<Uint8Array>> => {
    let at = start, tries = 0;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const connect = async () => {
      const res = await fetch(url, { headers: { Range: `bytes=${at}-${end - 1}` } });
      if (res.status !== 206 || !res.body) throw Object.assign(new Error(`HTTP ${res.status}`), { final: res.status < 500 && res.status !== 429 });
      return res.body.getReader();
    };
    const again = async (err: any) => { reader = null; if (err?.final || ++tries > 5) throw err; await new Promise((r) => setTimeout(r, 500 * 2 ** tries)); };
    while (!reader) { try { reader = await connect(); } catch (e) { await again(e); } }
    return new ReadableStream({
      async pull(ctl) {
        while (at < end) {
          try {
            reader ??= await connect();
            const { done, value } = await reader.read();
            if (done) throw new Error('cut off');
            at += value.length; tries = 0;
            return ctl.enqueue(value);
          } catch (e) { await again(e); }
        }
        ctl.close();
      },
      cancel(r) { return reader?.cancel(r); },
    });
  };
}

/** Decrypted files share the app's origin: nothing in them may run as a page of it. */
const SAFE = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

async function file(req: Request, x: Item, q: URLSearchParams): Promise<Response> {
  await ready();
  const total = plainSize(x.stored);
  const opened = req.mode === 'navigate';
  const attach = q.has('dl') || (opened && !isShowable(x.type));
  const headers: Record<string, string> = {
    ...SAFE, 'Accept-Ranges': 'bytes', 'Content-Type': attach ? 'application/octet-stream' : x.type,
    'Content-Disposition': `${attach ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(x.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
    // Browsers' own PDF viewer doesn't work inside a sandbox; a PDF can't script the page anyway.
    ...(blobType(x.type) !== 'application/pdf' && { 'Content-Security-Policy': "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; media-src 'self'" }),
  };
  let start = 0, end = total, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(total, Number(m[2]) + 1) : total; } else start = Math.max(0, total - Number(m[2]));
    if (start >= total || start >= end) return new Response(null, { status: 416, headers: { ...SAFE, 'Content-Range': `bytes */${total}` } });
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end - 1}/${total}`;
  }
  headers['Content-Length'] = String(end - start);
  if (req.method === 'HEAD') return new Response(null, { status, headers });
  let body = decryptRange(x.key, fromB64(x.head), x.stored, start, end, storedReader(x.url));
  const id = q.get('t');
  if (id) body = followed(body, id, end - start);
  return new Response(body as BodyInit, { status, headers });
}
/** Downloads report how far they are to the transfer list. */
function followed(body: ReadableStream<Uint8Array>, id: string, total: number) {
  const reader = body.getReader();
  let sent = 0, told = 0;
  const tell = async (state: string) => { for (const c of await sw.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'vb-dl', id, sent, total, state }); };
  void tell('sending');
  return new ReadableStream<Uint8Array>({
    async pull(ctl) {
      try {
        const { done, value } = await reader.read();
        if (done) { void tell('done'); return ctl.close(); }
        sent += value.length;
        if (Date.now() - told > 500) { told = Date.now(); void tell('sending'); }
        ctl.enqueue(value);
      } catch (e) { void tell('failed'); ctl.error(e); }
    },
    cancel(r) { void tell('stopped'); return reader.cancel(r); },
  });
}

sw.addEventListener('fetch', (e: any) => {
  const url = new URL(e.request.url);
  if (url.origin !== sw.location.origin || !url.pathname.startsWith('/__vault/')) return;
  e.respondWith((async () => {
    const [, , kind, slug] = url.pathname.split('/').map(decodeURIComponent);
    const x = await find(slug, e.clientId);
    if (!x) return new Response('Locked', { status: 403, headers: SAFE });
    try {
      if (kind === 'f') return await file(e.request, x, url.searchParams);
      await ready();
      const res = await fetch(x.thumb);
      if (!res.ok) return new Response(null, { status: 404 });
      const img = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(await openThumb(x.key, fromB64(x.head), new Uint8Array(await res.arrayBuffer())));
      return img ? new Response(fromB64(img[2]) as BodyInit, { headers: { ...SAFE, 'Content-Type': img[1] } }) : new Response(null, { status: 404 });
    } catch (err) { console.warn('[encryption]', (err as Error)?.message); return new Response('Could not read the file', { status: 502, headers: SAFE }); }
  })());
});
