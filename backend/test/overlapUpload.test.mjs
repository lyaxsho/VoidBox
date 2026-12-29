// The next chunk may arrive while the one before is still being written; nothing else may.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { account, api, base, stop } from './helpers/app.mjs';
after(stop);
const MB = 1024 * 1024, sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const open = async (as, size) => (await api('/upload/resumable', { as, method: 'POST', json: { name: 'a.bin', size, mimetype: 'x/y', lastModified: 1 } })).json();
/** A PUT that sends its bytes only when told to. */
function put(as, id, offset, bytes, hash = true) {
  const req = http.request(`${base}/upload/resumable/${id}?offset=${offset}`, { method: 'PUT', headers: { authorization: `Bearer ${as.token}`, 'content-type': 'application/octet-stream', 'content-length': bytes.length, ...(hash && { 'x-chunk-sha256': sha(bytes) }) } });
  const answer = new Promise((r) => { req.on('response', (res) => { let t = ''; res.on('data', (c) => t += c); res.on('end', () => r({ status: res.statusCode, ...JSON.parse(t || '{}') })); }); req.on('error', () => r({ status: 0 })); });
  return { send: (from, to) => req.write(bytes.subarray(from, to)), end: () => req.end(), answer };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('a chunk right after the one still arriving waits for it, and the file is whole', async () => {
  const me = await account(), data = crypto.randomBytes(2 * MB), s = await open(me, data.length);
  assert.equal(s.overlap, true);
  const a = put(me, s.id, 0, data.subarray(0, MB)), b = put(me, s.id, MB, data.subarray(MB));
  a.send(0, 1000); await wait(50);
  b.send(0, MB); b.end(); await wait(100);
  a.send(1000, MB); a.end();
  assert.deepEqual([(await a.answer).offset, (await b.answer).offset], [MB, 2 * MB]);
  const form = new FormData(); form.append('access', 'restricted');
  const { slug } = await (await api(`/upload/resumable/${s.id}/complete`, { as: me, method: 'POST', body: form })).json();
  assert.ok(Buffer.from(await (await api(`/download/${slug}`, { as: me })).arrayBuffer()).equals(data));
});
test('when the first one is damaged the waiting one is refused, not written in its place', async () => {
  const me = await account(), data = crypto.randomBytes(2 * MB), s = await open(me, data.length);
  const bad = Buffer.from(data.subarray(0, MB)), a = put(me, s.id, 0, bad), b = put(me, s.id, MB, data.subarray(MB));
  a.send(0, 1000); await wait(50); b.send(0, MB); b.end(); await wait(50);
  bad.fill(0, 1000, 2000); a.send(1000, MB); a.end();
  assert.equal((await a.answer).status, 422);
  const refused = await b.answer; assert.equal(refused.status, 409); assert.equal(refused.offset, 0);
});
test('any other offset still ends a dead one', async () => {
  const me = await account(), data = crypto.randomBytes(MB), s = await open(me, data.length);
  const a = put(me, s.id, 0, data); a.send(0, 1000); await wait(50);
  const again = put(me, s.id, 0, data); again.send(0, MB); again.end();
  assert.equal((await again.answer).offset, MB);
  assert.equal((await a.answer).status, 0);
});

test('uploads that another worker finished no longer count', async () => {
  const { partPath } = await import('../dist/resumableUpload.js');
  const me = await account(), start = (i) => api('/upload/resumable', { as: me, method: 'POST', json: { name: `${i}.bin`, size: 10, mimetype: 'x/y', lastModified: 1 } });
  const made = await Promise.all(Array.from({ length: 40 }, async (_, i) => (await start(i)).json()));
  assert.equal((await start('full')).status, 429);
  for (const { id } of made.slice(0, 5)) fs.unlinkSync(partPath(id).replace(/part$/, 'json')); // not through this process
  assert.equal((await start('again')).status, 201);
});
