// Uploads from a link through the whole server: ordinary small files, and what happens while the disk is full.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';

Object.assign(process.env, { MAX_UPLOAD_GB: '0.02', UPLOAD_SPACE_GB: '0.03', UPLOAD_SPACE_PER_USER_GB: '0.03', REMOTE_FIRST_CLAIM_MB: '1', SPACE_RETRY_SECONDS: '0.15' });
const { account, api, stop, tempFiles } = await import('./helpers/app.mjs');
const { claimSpace, releaseSpace, spaceUsed } = await import('../dist/diskSpace.js');
const MB = 1024 ** 2;

const hits = [];
let open = 0;
const text = 'name,city\nZo\u00eb,Pune\n';
const site = http.createServer((req, res) => {
  hits.push(req.url); open++; res.on('close', () => open--);
  const send = (headers, body) => { res.writeHead(200, headers); res.end(body); };
  if (req.url === '/sized.csv') return send({ 'content-type': 'text/csv', 'content-length': Buffer.byteLength(text) }, text);
  if (req.url === '/chunked.txt') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.write(text.slice(0, 5)); return setTimeout(() => res.end(text.slice(5)), 20); }
  if (req.url === '/gzip.csv') return send({ 'content-type': 'text/csv', 'content-encoding': 'gzip' }, zlib.gzipSync(text));
  if (req.url === '/moved.txt') { res.writeHead(302, { location: '/chunked.txt' }); return res.end(); }
  if (req.url === '/notype') return send({}, text);
  if (req.url === '/empty.txt') return send({ 'content-type': 'text/plain', 'content-length': 0 }, '');
  if (req.url === '/reset.txt') { res.writeHead(200, { 'content-length': 100 }); res.write('abc'); return setImmediate(() => req.socket.resetAndDestroy()); }
  if (req.url === '/5mb.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(Buffer.alloc(5 * MB, 'a')); }
  if (req.url === '/18mb.bin') return send({ 'content-length': 18 * MB }, Buffer.alloc(18 * MB));
  if (req.url === '/private.txt') { res.writeHead(403); return res.end(); }
  if (req.url === '/broken.txt') { res.writeHead(500); return res.end(); }
  if (req.url === '/page') return send({ 'content-type': 'text/html' }, '<html>');
  if (req.url === '/round.txt') { res.writeHead(302, { location: '/round.txt' }); return res.end(); }
  if (req.url === '/inside.txt') { res.writeHead(302, { location: 'http://127.0.0.1/secret.txt' }); return res.end(); }
  if (req.url === '/huge.txt') { res.writeHead(200, { 'content-length': 9000 * MB }); return res.write('x'); }
  res.writeHead(404); res.end();
});
await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
// The app opens public addresses only: files.example stands for one and ends up at the site above.
const real = http.request;
http.request = (url, opts, ...rest) => (url?.hostname === 'files.example' ? real({ host: '127.0.0.1', port: site.address().port, path: url.pathname, ...opts, lookup: undefined }) : real(url, opts, ...rest));
after(() => { http.request = real; site.closeAllConnections(); site.close(); stop(); });
beforeEach(() => { hits.length = 0; });

const start = async (as, path) => (await (await api('/upload/url', { as, method: 'POST', json: { url: `http://files.example${path}` } })).json()).id;
const look = async (as, id) => (await (await api('/upload/url', { as })).json()).jobs.find((j) => j.id === id);
async function until(as, id, ok) {
  for (let i = 0; i < 300; i++) { const j = await look(as, id); if (ok(j)) return j; await new Promise((r) => setTimeout(r, 20)); }
  throw new Error(`still ${JSON.stringify(await look(as, id))}`);
}
const ended = (j) => j.state === 'stored' || j.state === 'failed';
const waits = (j) => j.waiting_for === 'space';

test('small text files arrive whole: with and without a size, zipped on the way, redirected, without a type', async () => {
  const me = await account();
  for (const path of ['/sized.csv', '/chunked.txt', '/gzip.csv', '/moved.txt', '/notype']) {
    const j = await until(me, await start(me, path), ended);
    assert.equal(j.state, 'stored', `${path}: ${j.error}`);
    assert.equal(await (await api(`/download/${j.slug}`, { as: me })).text(), text, path);
  }
  assert.deepEqual(tempFiles(), []);
});
test('every kind of failure has its own message, and the log its HTTP status and storage mode', async (t) => {
  const me = await account(), said = [], messages = new Set();
  t.mock.method(console, 'error', (...a) => said.push(a.join(' ')));
  const kinds = { '/private.txt': ['sign_in', 'HTTP 403'], '/gone.txt': ['not_found', 'HTTP 404'], '/broken.txt': ['http', 'HTTP 500'], '/page': ['web_page', 'HTTP 200'], '/round.txt': ['redirects', ''], '/inside.txt': ['blocked', ''], '/huge.txt': ['too_large', ''], '/reset.txt': ['cut_off', 'ECONNRESET'] };
  for (const [path, [code, detail]] of Object.entries(kinds)) {
    const j = await until(me, await start(me, path), ended);
    assert.equal(j.code, code, path);
    messages.add(j.error);
    assert.ok(said.at(-1).startsWith(`[url-upload] failed: ${code} ${detail}`) && said.at(-1).includes('| mode=standard |'), said.at(-1));
  }
  assert.equal(messages.size, Object.keys(kinds).length);
});
test('failures give a reason, and the log gives the cause without the link', async (t) => {
  const me = await account(), said = [];
  t.mock.method(console, 'error', (...a) => said.push(a.join(' ')));
  assert.match((await until(me, await start(me, '/empty.txt'), ended)).error, /empty/i);
  assert.equal((await until(me, await start(me, '/reset.txt'), ended)).code, 'cut_off');
  assert.equal((await until(me, await start(me, '/nothing-here.txt'), ended)).code, 'not_found');
  assert.equal(said.length, 3);
  assert.ok(said.some((l) => /cut_off \w+/.test(l)), said.join('\n'));
  assert.ok(!said.some((l) => /example|\.txt|nothing-here/.test(l)), said.join('\n'));
});
test('a full disk: the link waits, leaves the site alone, lets others pass, and goes on by itself', async () => {
  const [me, other] = [await account(), await account()];
  assert.equal(await claimSpace('big', 'somebody', 20 * MB), null);
  const id = await start(me, '/18mb.bin');
  await until(me, id, waits);
  await new Promise((r) => setTimeout(r, 500)); // a few more looks
  assert.deepEqual(hits, ['/18mb.bin']);
  assert.equal(open, 0);
  assert.equal(spaceUsed(me.id).bytes, 0);
  assert.equal((await until(other, await start(other, '/sized.csv'), ended)).state, 'stored');
  releaseSpace('big');
  assert.equal((await until(me, id, ended)).state, 'stored');
  assert.deepEqual(tempFiles(), []);
});
test('a file of unknown size claims a little and grows; without room for more it starts over later', async () => {
  const me = await account();
  assert.equal(await claimSpace('big', 'somebody', 20 * MB), null); // 8 MB of claims fit beside it, 20 would not
  assert.equal((await until(me, await start(me, '/5mb.txt'), ended)).state, 'stored');
  assert.equal(await claimSpace('big', 'somebody', 28 * MB), null);
  const id = await start(me, '/5mb.txt');
  await until(me, id, waits);
  assert.deepEqual(tempFiles(), []);
  assert.equal(spaceUsed(me.id).bytes, 0);
  releaseSpace('big');
  const j = await until(me, id, ended);
  assert.equal(j.state, 'stored');
  assert.equal((await (await api(`/download/${j.slug}`, { as: me })).arrayBuffer()).byteLength, 5 * MB);
});
test('a waiting link can be cancelled and does not come back', async () => {
  const me = await account();
  assert.equal(await claimSpace('big', 'somebody', 20 * MB), null);
  const id = await start(me, '/18mb.bin');
  await until(me, id, waits);
  assert.equal((await api(`/upload/url/${id}`, { as: me, method: 'DELETE' })).status, 204);
  releaseSpace('big');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(hits, ['/18mb.bin']);
  assert.equal(await look(me, id), undefined);
});
