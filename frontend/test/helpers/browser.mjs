/**
 * Runs app modules under node: bundled with esbuild (which Vite brings) and given just enough of a
 * browser to work with. `load({ api: 'lib/api' })` returns their exports; all modules of one call
 * share state, like on a page.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'node_modules', '.vb-test');

class Storage {
  #m = new Map();
  get length() { return this.#m.size; }
  key(i) { return [...this.#m.keys()][i] ?? null; }
  getItem(k) { return this.#m.has(String(k)) ? this.#m.get(String(k)) : null; }
  setItem(k, v) { this.#m.set(String(k), String(v)); }
  removeItem(k) { this.#m.delete(String(k)); }
  clear() { this.#m.clear(); }
  keys() { return [...this.#m.keys()]; }
}
const target = () => Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
export const channels = [];
const every = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = every(...a); t.unref(); return t; }; // a page's timers don't keep the test open
globalThis.localStorage = new Storage();
globalThis.sessionStorage = new Storage();
globalThis.window = Object.assign(target(), { location: { origin: 'https://app.test', href: 'https://app.test/', pathname: '/' }, setTimeout, clearTimeout, setInterval: (f, ms) => { const t = setInterval(f, ms); t.unref(); return t; }, clearInterval });
globalThis.location = window.location;
globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible', hidden: false, querySelectorAll: () => [], body: { appendChild() {}, style: {} }, createElement: () => ({ style: {}, remove() {}, click() {}, setAttribute() {}, removeAttribute() {}, load() {} }) });
globalThis.BroadcastChannel = class { constructor(name) { this.name = name; this.sent = []; channels.push(this); } postMessage(m) { this.sent.push(m); } close() {} };
/** Object URLs that exist now. */
export const blobUrls = new Map();
URL.createObjectURL = (b) => { const u = `blob:test/${blobUrls.size + 1}-${Math.random()}`; blobUrls.set(u, b); return u; };
URL.revokeObjectURL = (u) => { blobUrls.delete(u); };

/** Answers requests by `METHOD path` (without the API base): a function, or a Response/body. */
export const requests = [];
let routes = {};
export const answer = (r) => { routes = r; requests.length = 0; };
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url), 'https://app.test'), method = (init.method ?? 'GET').toUpperCase();
  const at = u.pathname.replace(/^\/api/, '');
  const call = { method, path: at, search: u.searchParams, headers: new Headers(init.headers), body: init.body, signal: init.signal };
  requests.push(call);
  const hit = routes[`${method} ${at}`] ?? routes[at] ?? routes['*'];
  if (!hit) return new Response(JSON.stringify({ error: `no route ${method} ${at}` }), { status: 404 });
  const r = typeof hit === 'function' ? await hit(call) : hit;
  if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return r instanceof Response ? r.clone() : new Response(JSON.stringify(r), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
/** A promise to settle by hand. */
export function later() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

let n = 0;
export async function load(modules) {
  fs.mkdirSync(outDir, { recursive: true });
  const outfile = path.join(outDir, `${process.pid}-${++n}.mjs`);
  await build({
    stdin: { contents: Object.entries(modules).map(([as, file]) => `export * as ${as} from ${JSON.stringify(path.join(root, 'src', file))};`).join('\n'), resolveDir: root },
    bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile, logLevel: 'error', jsx: 'automatic',
    define: { 'import.meta.env.VITE_BACKEND_URL': '"https://app.test/api"', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
    loader: { '.css': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'empty' },
  });
  try { return await import(pathToFileURL(outfile).href); } finally { fs.rmSync(outfile, { force: true }); }
}
