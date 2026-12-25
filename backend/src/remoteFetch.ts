/**
 * Download a file from a link the user gave us, without letting that link reach anything private.
 *   - http/https on common web ports only, no user:password@ in the link
 *   - every address the name resolves to must be public, and the socket connects to exactly the address
 *     that was checked (the check runs inside the socket's own lookup, so a second DNS answer can't differ)
 *   - redirects are followed by hand (max 5) and each hop passes the same checks
 *   - the size is capped while streaming, whatever Content-Length says
 */
import http from 'http';
import https from 'https';
import net from 'net';
import dns from 'dns';
import path from 'path';
import zlib from 'zlib';
import fsSync from 'fs';
import { Transform, type Readable } from 'stream';
import { pipeline } from 'stream/promises';

const MAX_REDIRECTS = 5;
const HEADERS_TIMEOUT_MS = 20_000;
const IDLE_TIMEOUT_MS = 45_000;
const PORTS = new Set(['', '80', '443', '8080', '8443']);

export class RemoteFetchError extends Error {
  /** `detail` is for the log: what went wrong underneath, never the link or the file's name. */
  constructor(public code: string, message: string, public detail = '') { super(message); }
}
const fail = (code: string, message: string, detail?: string) => new RemoteFetchError(code, message, detail);
const BLOCKED = () => fail('blocked', 'That link points to a private address, so VoidBox can’t open it.');

const v4Blocked = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ['168.63.129.16', 32], // Azure's host agent: a public-looking address that answers only from inside a VM
] as Array<[string, number]>) v4Blocked.addSubnet(ip, bits, 'ipv4');
// IPv6: only global unicast is allowed, minus the ranges that wrap an IPv4 address or are reserved.
const v6Global = new net.BlockList();
v6Global.addSubnet('2000::', 3, 'ipv6');
const v6Blocked = new net.BlockList();
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as Array<[string, number]>) v6Blocked.addSubnet(ip, bits, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return !v4Blocked.check(ip, 'ipv4');
  if (family === 6) return !ip.includes('%') && v6Global.check(ip, 'ipv6') && !v6Blocked.check(ip, 'ipv6');
  return false;
}

export function parseRemoteUrl(raw: unknown): URL {
  let url: URL;
  try { url = new URL(String(raw ?? '').trim()); } catch { throw fail('bad_link', 'Enter a full link, like https://example.com/file.zip.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw fail('bad_link', 'Only http and https links work.');
  if (url.username || url.password) throw fail('bad_link', 'Remove the user name and password from the link.');
  if (!PORTS.has(url.port)) throw fail('blocked', 'That link uses a port VoidBox doesn’t open.');
  return url;
}

export interface RemoteOptions {
  maxBytes: number;
  signal?: AbortSignal;
  /** After the headers: refuse here (throw) if there is no room for `total` bytes. */
  onStart?: (info: { name: string; mimetype: string; total: number | null }) => void | Promise<void>;
  /** The file goes on when this is done. Throw to stop it. */
  onBytes?: (received: number) => void | Promise<void>;
  /** Slower than this on average, once `graceMs` has passed, is given up: a trickle would hold a place for days. */
  minBytesPerSecond?: number;
  graceMs?: number;
  /** Tests only: which addresses may be opened. */
  allow?: (ip: string) => boolean;
}

function open(url: URL, opts: RemoteOptions): Promise<http.IncomingMessage> {
  const allow = opts.allow ?? isPublicAddress;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // A literal address never goes through `lookup`, so it is checked here.
  if (net.isIP(host) && !allow(host)) return Promise.reject(BLOCKED());
  const lookup = ((name: string, options: any, cb: any) => {
    dns.lookup(name, { ...options, all: true }, (err, found) => {
      if (err) return cb(err);
      const list = found as unknown as dns.LookupAddress[];
      if (!list.length || !list.every((a) => allow(a.address))) return cb(BLOCKED());
      if (options.all) cb(null, list); else cb(null, list[0].address, list[0].family);
    });
  }) as net.LookupFunction;
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      agent: false, lookup, signal: opts.signal, method: 'GET',
      headers: { 'User-Agent': 'VoidBox/1.0 (link upload)', Accept: '*/*', 'Accept-Encoding': 'identity' },
    });
    const timer = setTimeout(() => req.destroy(fail('timeout', 'That site took too long to answer. Try again later.')), HEADERS_TIMEOUT_MS);
    req.on('response', (res) => { clearTimeout(timer); resolve(res); });
    req.on('error', (err) => { clearTimeout(timer); reject(err); });
    req.end();
  });
}

function cleanName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const base = raw.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').split(/[\\/]/).pop()!.trim();
  if (!base || /^\.+$/.test(base)) return '';
  if (base.length <= 200) return base;
  const ext = path.extname(base).slice(0, 20);
  return base.slice(0, 200 - ext.length) + ext;
}

export function remoteName(url: URL, disposition?: string): string {
  const d = disposition ?? '';
  const star = /filename\*\s*=\s*(?:utf-8|iso-8859-1)?'[^']*'([^;]+)/i.exec(d)?.[1];
  if (star) { try { const n = cleanName(decodeURIComponent(star.trim().replace(/^"|"$/g, ''))); if (n) return n; } catch { /* fall through */ } }
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(d);
  if (plain) {
    // Node reads header bytes as latin1; most servers send UTF-8.
    const text = (plain[1] ?? plain[2] ?? '').replace(/\\(.)/g, '$1');
    const utf8 = Buffer.from(text, 'latin1').toString('utf8');
    const n = cleanName(utf8.includes('\ufffd') ? text : utf8);
    if (n) return n;
  }
  const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
  let decoded = last;
  try { decoded = decodeURIComponent(last); } catch { /* keep it as written */ }
  return cleanName(decoded) || `${url.hostname}.bin`;
}

/** Fetch `raw` into `dest`. Resolves with what was stored; throws RemoteFetchError with a message for the user. */
export async function fetchRemote(raw: string, dest: string, opts: RemoteOptions): Promise<{ name: string; mimetype: string; size: number }> {
  try {
    let url = parseRemoteUrl(raw);
    let res: http.IncomingMessage;
    for (let hop = 0; ; hop++) {
      res = await open(url, opts);
      const status = res.statusCode ?? 0;
      if (![301, 302, 303, 307, 308].includes(status) || !res.headers.location) break;
      res.destroy();
      if (hop >= MAX_REDIRECTS) throw fail('redirects', 'That link redirects too many times.');
      let next: string;
      try { next = new URL(res.headers.location, url).href; } catch { throw fail('bad_link', 'That link redirects to an address that doesn’t work.'); }
      url = parseRemoteUrl(next);
    }
    const abandon = (err: RemoteFetchError) => { res.destroy(); return err; };
    const status = res.statusCode ?? 0;
    if (status === 401 || status === 403) throw abandon(fail('sign_in', 'That site won’t share this file without a sign-in.', `HTTP ${status}`));
    if (status === 404 || status === 410) throw abandon(fail('not_found', 'There’s no file at that link anymore.', `HTTP ${status}`));
    if (status !== 200) throw abandon(fail('http', `That site answered with an error (${status}). Try again later.`, `HTTP ${status}`));

    const mimetype = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase().slice(0, 255) || 'application/octet-stream';
    const attachment = /^\s*attachment/i.test(res.headers['content-disposition'] ?? '');
    if (/^(text\/html|application\/xhtml\+xml)$/.test(mimetype) && !attachment && !/\.x?html?$/i.test(url.pathname)) {
      throw abandon(fail('web_page', 'That link opens a web page, not a file. Copy the download button’s link instead.', `HTTP ${status}`));
    }
    const encoding = (res.headers['content-encoding'] ?? 'identity').toLowerCase();
    const unzip = encoding === 'gzip' || encoding === 'x-gzip' ? zlib.createGunzip()
      : encoding === 'br' ? zlib.createBrotliDecompress() : encoding === 'deflate' ? zlib.createInflate() : null;
    if (!unzip && encoding !== 'identity') throw abandon(fail('http', 'That site sent the file in a form VoidBox can’t read.'));
    const length = Number(res.headers['content-length']);
    const total = !unzip && Number.isSafeInteger(length) && length >= 0 ? length : null;
    const tooLarge = () => fail('too_large', `File is too large (max ${Math.round(opts.maxBytes / 1024 ** 3)} GB per upload).`);
    if (total !== null && total > opts.maxBytes) throw abandon(tooLarge());
    const name = remoteName(url, res.headers['content-disposition']);
    try { await opts.onStart?.({ name, mimetype, total }); } catch (err) { res.destroy(); throw err; }

    let size = 0;
    const started = Date.now(), floor = opts.minBytesPerSecond ?? 0, grace = opts.graceMs ?? 0;
    const pace = floor ? setInterval(() => {
      const ms = Date.now() - started;
      if (ms > grace && size < (floor * ms) / 1000) res.destroy(fail('too_slow', 'That site sends the file too slowly. Try again later, or upload it from your device.'));
    }, Math.min(15_000, Math.max(50, grace))) : undefined;
    res.setTimeout(IDLE_TIMEOUT_MS, () => res.destroy(fail('timeout', 'That site stopped sending the file. Try again.')));
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        if (size > opts.maxBytes) return cb(tooLarge());
        Promise.resolve(opts.onBytes?.(size)).then(() => cb(null, chunk), cb);
      },
    });
    const steps: Array<Readable | Transform | fsSync.WriteStream> = [res, ...(unzip ? [unzip] : []), counter, fsSync.createWriteStream(dest)];
    try { await pipeline(steps as any, { signal: opts.signal }); } finally { clearInterval(pace); }
    if (total !== null && size !== total) throw fail('cut_off', 'The connection dropped before the file was complete. Try again.');
    return { name, mimetype, size };
  } catch (err: any) {
    if (err instanceof RemoteFetchError) throw err;
    if (opts.signal?.aborted) throw fail('cancelled', 'Cancelled');
    const code = String(err?.code ?? '');
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') throw fail('not_found', 'VoidBox couldn’t find that site. Check the link.', code);
    if (code === 'ENOSPC') throw fail('no_space', 'The server is out of temporary space. Try again later.', code);
    if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/.test(code)) throw fail('http', 'That site’s security certificate isn’t valid, so VoidBox didn’t open it.', code);
    throw fail('cut_off', 'The connection to that site failed. Try again.', code || err?.name);
  }
}
