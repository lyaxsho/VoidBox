// The app as a whole, over the in-memory database: upload, list, read back, seek, delete.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, multipart, stop } from './helpers/app.mjs';
after(stop);

test('a file goes up, is listed, comes back whole and in parts, and is deleted', async () => {
  const me = await account();
  const up = await api('/upload', { as: me, method: 'POST', body: multipart({ access: 'restricted' }, { name: 'note.txt', bytes: 'hello world' }) });
  assert.equal(up.status, 201);
  const { slug } = await up.json();
  const list = await (await api('/mydrops?lite=1', { as: me })).json();
  assert.deepEqual(list.files.map((f) => [f.slug, f.name, f.access]), [[slug, 'note.txt', 'restricted']]);
  assert.equal(await (await api(`/download/${slug}`, { as: me })).text(), 'hello world');
  const part = await api(`/download/${slug}`, { as: me, headers: { range: 'bytes=6-' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'world');
  assert.equal((await api(`/download/${slug}`)).status, 401);
  assert.equal((await api(`/mydrops/${slug}`, { as: me, method: 'DELETE' })).status, 200);
  assert.equal((await api(`/download/${slug}`, { as: me })).status, 404);
});

test('a resumable upload: two chunks, complete, and the same bytes come back', async () => {
  const me = await account();
  const bytes = Buffer.alloc(300_000, 'ab');
  const s = await (await api('/upload/resumable', { as: me, method: 'POST', json: { name: 'big.bin', size: bytes.length } })).json();
  for (const [from, to] of [[0, 200_000], [200_000, 300_000]]) {
    const r = await api(`/upload/resumable/${s.id}?offset=${from}`, { as: me, method: 'PUT', body: bytes.subarray(from, to), headers: { 'content-type': 'application/octet-stream' } });
    assert.deepEqual(await r.json(), { offset: to });
  }
  const done = await api(`/upload/resumable/${s.id}/complete`, { as: me, method: 'POST', body: multipart({ access: 'link' }) });
  assert.equal(done.status, 201);
  const { slug } = await done.json();
  assert.ok(Buffer.from(await (await api(`/download/${slug}`)).arrayBuffer()).equals(bytes));
});
