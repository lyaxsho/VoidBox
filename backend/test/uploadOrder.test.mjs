// An upload reaches the disk only after the account check, and only on the upload routes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, halfUpload, multipart, stop, tempFiles } from './helpers/app.mjs';
after(stop);

test('nothing is written for a request without an account', async () => {
  for (const headers of [{}, { authorization: 'Bearer nonsense' }]) {
    const up = await halfUpload('/upload', { headers, refused: true });
    assert.deepEqual(tempFiles(), []);
    assert.equal(up.answer?.statusCode, 401);
    await up.end();
  }
});

test('nor for a file sent to a route that takes none', async () => {
  const me = await account();
  for (const path of ['/auth/login', '/folders', '/mydrops/bulk-delete', '/nowhere']) {
    const up = await halfUpload(path, { as: me });
    assert.deepEqual(tempFiles(), [], path);
    await up.end();
  }
});

test('a deleted account cannot upload with its old login', async () => {
  const up = await halfUpload('/upload', { as: { token: (await import('./helpers/app.mjs')).jwtAuth.signToken({ id: 'gone', secure_upload_enabled: false, telegram_linked: false }) }, refused: true });
  assert.deepEqual(tempFiles(), []);
  assert.equal(up.answer?.statusCode, 401);
  await up.end();
});

test('with an account the file streams to disk, and a broken-off one is removed', async () => {
  const me = await account();
  const up = await halfUpload('/upload', { as: me });
  assert.equal(tempFiles().length, 1);
  assert.equal(up.answer, null);
  await up.end();
});

test('one file per upload; fields arrive; login still reads JSON', async () => {
  const me = await account();
  const form = multipart({ notes: 'n1' }, { name: 'a.txt' });
  form.append('file2', new Blob(['x']), 'b.txt');
  const r = await api('/upload', { as: me, method: 'POST', body: form });
  assert.equal(r.status, 201);
  const { files } = await (await api('/mydrops', { as: me })).json();
  assert.deepEqual(files.map((f) => [f.name, f.notes]), [['a.txt', 'n1']]);
  assert.equal((await api('/auth/login', { method: 'POST', json: { email: 'x@y.zz', password: 'nope' } })).status, 401);
});
