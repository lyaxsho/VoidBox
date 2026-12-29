/**
 * The real app on a random local port, over the in-memory database and a throwaway temp dir.
 * Files are kept on disk (the local-development store), so nothing talks to Telegram.
 */
import './memoryDb.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-test-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
// Set before anything is awaited: other modules a test imports are evaluated meanwhile.
const defaults = {
  TRUSTED_PROXY_IPS: '127.0.0.1,::1', // Loopback simulates the proxy in tests that set X-Forwarded-For.
  JWT_SECRET: 'a-secret-only-used-by-the-tests-0123456789', ADMIN_SECRET: 'admin-secret-only-used-by-the-tests',
  UPLOAD_TEMP_DIR: path.join(dir, 'temp'), VOIDBOX_LOCAL_UPLOAD_DIR: path.join(dir, 'store'), VOIDBOX_LOCAL_DEV: '1', UPLOAD_IDLE_SECONDS: '1', FRONTEND_URL: 'https://app.test',
};
for (const [k, v] of Object.entries(defaults)) process.env[k] ??= v;
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
process.env.PORT ??= String(await freePort());
fs.mkdirSync(process.env.UPLOAD_TEMP_DIR, { recursive: true });
if (!process.env.TEST_VERBOSE) console.log = () => {};

const { default: app } = await import('../../dist/app.js');
export const models = await import('../../dist/models.js');
export const jwtAuth = await import('../../dist/jwtAuth.js');
export const server = http.createServer(app);
await new Promise((r) => server.listen(Number(process.env.PORT), 'localhost', r));
server.unref();
export const base = `http://localhost:${process.env.PORT}/api`;
export const stop = () => { server.closeAllConnections(); server.close(); };

let n = 0;
/** An account with a signed-in token. */
export async function account(fields = {}) {
  const _id = `user${++n}`;
  const user = await models.User.create({ _id, email: `${_id}@example.com`, email_verified: true, email_proven_at: new Date(), first_name: 'Test', ...fields });
  return { id: _id, user, token: jwtAuth.signToken(jwtAuth.buildJwtPayload(user)) };
}
/** That login just said it's them (what POST /auth/confirm does after the right password). */
export const confirmed = async (as) => {
  const { confirmLogin } = await import('../../dist/sessions.js');
  await confirmLogin(jwtAuth.readToken({ headers: { authorization: `Bearer ${as.token}` }, query: {} }));
  return as;
};
/** The last code mailed to an address: local development prints it. Asks `path` for one first. */
export async function mailedCode(email, path = '/auth/magic-link/request', as) {
  const said = [], log = console.log; console.log = (...a) => said.push(a.join(' '));
  try {
    const r = await api(path, { as, method: 'POST', json: { email } });
    for (let i = 0; i < 100 && !said.some((l) => l.includes(`code for ${email}:`)); i++) await new Promise((ok) => setTimeout(ok, 10));
    return { status: r.status, body: await r.json(), code: /: (\d{6})/.exec(said.filter((l) => l.includes(`code for ${email}:`)).at(-1) ?? '')?.[1] };
  } finally { console.log = log; }
}
/** A stored drop with real bytes on disk. */
export async function drop(owner, { name = 'a.txt', bytes = Buffer.from('hello'), mimetype = 'text/plain', file = {}, row = {} } = {}) {
  const slug = `slug${++n}xxxxxxxx`;
  const store = process.env.VOIDBOX_LOCAL_UPLOAD_DIR;
  fs.mkdirSync(store, { recursive: true });
  const temp_file_path = path.join(store, slug);
  fs.writeFileSync(temp_file_path, bytes);
  await models.File.create({ slug, name, size: bytes.length, mimetype, uploader_ip: 'test', storage_mode: 'standard', access: 'restricted', tg_upload_status: 'done', temp_file_path, ...file });
  await models.UserFile.create({ user_id: owner.id, slug, name, size: bytes.length, mimetype, storage_mode: 'standard', ...row });
  return slug;
}
/** fetch against the API. `as`: an account; `json`: a body. */
export async function api(pathname, { as, json, headers, ...init } = {}) {
  const res = await fetch(base + pathname, {
    redirect: 'manual', ...init,
    headers: { ...(as && { authorization: `Bearer ${as.token}` }), ...(json !== undefined && { 'content-type': 'application/json' }), ...headers },
    ...(json !== undefined && { body: JSON.stringify(json) }),
  });
  documented(init.method ?? 'GET', pathname, res.status);
  return res;
}
const spec = Object.entries((await import('../../dist/openapi.js')).buildSpec().paths)
  .map(([path, ops]) => ({ path, ops, re: new RegExp(`^${path.replace(/\{\w+\}/g, '[^/]+')}$`) }))
  .sort((a, b) => a.path.split('{').length - b.path.split('{').length); // /mydrops/trash before /mydrops/{slug}
/** Every answer of a public operation has to be one its documentation lists. */
function documented(method, pathname, status) {
  const hit = spec.find((o) => o.re.test(pathname.split('?')[0]) && o.ops[method.toLowerCase()]);
  if (hit) assert.ok(hit.ops[method.toLowerCase()].responses[status], `openapi.ts doesn't list ${status} for ${method} ${hit.path}`);
}
/** How many files the temp dir holds now (without its sub-folders). */
export const tempFiles = () => fs.readdirSync(process.env.UPLOAD_TEMP_DIR, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
export const multipart = (fields, file) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append('file', new Blob([file.bytes ?? 'hello'], { type: file.type ?? 'text/plain' }), file.name ?? 'a.txt');
  return form;
};
/** Starts a multipart upload, sends `sent` bytes of the file and pauses there. `answer` is the response, or null while it waits. */
export async function halfUpload(pathname, { as, headers = {}, sent = 512 * 1024, refused = false } = {}) {
  const b = 'test-boundary';
  const req = http.request(`${base}${pathname}`, { method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${b}`, 'content-length': 50 * 1024 * 1024, ...(as && { authorization: `Bearer ${as.token}` }), ...headers } });
  let answer = null, reset = false;
  req.on('response', (r) => { answer = r; r.resume(); });
  req.on('error', () => { reset = true; });
  req.write(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  req.write(Buffer.alloc(sent, 1));
  await new Promise((r) => setTimeout(r, 200));
  // The server hangs up on a refused upload that is still sending. The system then sometimes drops the answer: ask again.
  for (let i = 0; refused && !answer && !reset && i < 300; i++) await new Promise((r) => setTimeout(r, 10));
  if (refused && !answer && reset) return halfUpload(pathname, { as, headers, sent, refused });
  return { get answer() { return answer; }, end: async () => { req.destroy(); await new Promise((r) => setTimeout(r, 100)); } };
}
