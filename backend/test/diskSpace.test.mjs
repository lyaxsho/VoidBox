// Space for uploads is claimed before a byte is written, per account and for the whole server.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const KB = 1024 / 1024 ** 3; // in GB
Object.assign(process.env, { MAX_UPLOAD_GB: '0.001', UPLOAD_SPACE_PER_USER_GB: String(1024 * KB * 1.5), UPLOAD_SPACE_GB: String(1024 * KB * 3), DISK_RESERVE_GB: '0' });
const { account, api, halfUpload, multipart, stop } = await import('./helpers/app.mjs');
const { spaceUsed } = await import('../dist/diskSpace.js');
after(stop);

const open = (as, size, name = `f${Math.random()}.bin`) => api('/upload/resumable', { as, method: 'POST', json: { name, size } });
const K = 1024;

test('open uploads count with their whole size, and the space comes back when they end', async () => {
  const a = await account(), b = await account(), c = await account();
  const one = await open(a, 900 * K);
  assert.equal(one.status, 201);
  const { id } = await one.json();
  const second = await open(a, 900 * K); // 1.8 MB of a 1.5 MB share, although nothing was sent yet
  assert.equal(second.status, 429);
  assert.equal((await second.json()).code, 'too_much_waiting');
  assert.equal((await open(b, 1000 * K)).status, 201);
  assert.equal((await open(b, 400 * K)).status, 201);
  const full = await open(c, 1000 * K); // everybody together: 3 MB
  assert.equal(full.status, 507);
  assert.equal((await api(`/upload/resumable/${id}`, { as: a, method: 'DELETE' })).status, 204);
  assert.equal((await open(c, 700 * K)).status, 201);
  assert.equal(spaceUsed(a.id).bytes, 0);
});
test('requests at the same moment cannot take the same space', async () => {
  const me = await account();
  for (const c of [...fs.readdirSync(path.join(process.env.UPLOAD_TEMP_DIR, 'resumable'))]) fs.rmSync(path.join(process.env.UPLOAD_TEMP_DIR, 'resumable', c));
  const got = await Promise.all(Array.from({ length: 6 }, () => open(me, 500 * K)));
  assert.deepEqual(got.map((r) => r.status).sort(), [201, 201, 201, 429, 429, 429]);
});
test('a single-request upload claims its size first and gives it back', async () => {
  const me = await account();
  for (const c of [...fs.readdirSync(path.join(process.env.UPLOAD_TEMP_DIR, 'resumable'))]) fs.rmSync(path.join(process.env.UPLOAD_TEMP_DIR, 'resumable', c));
  const first = await halfUpload('/upload', { as: me, sent: 1000 });
  assert.equal(first.answer, null);
  assert.ok(spaceUsed(me.id).bytes > 0);
  const second = await halfUpload('/upload', { as: me, sent: 1000 });
  assert.equal(second.answer?.statusCode, 429);
  await first.end(); await second.end();
  assert.equal(spaceUsed(me.id).bytes, 0);
  const ok = await api('/upload', { as: me, method: 'POST', body: multipart({}, { bytes: Buffer.alloc(200 * K) }) });
  assert.equal(ok.status, 201);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await (await open(me, 1000 * K)).status, 201);
});
test('what waits on the disk still counts after a restart', async () => {
  const { recoverInterruptedUploads } = await import('../dist/resumableUpload.js');
  const me = await account();
  for (const c of [...fs.readdirSync(path.join(process.env.UPLOAD_TEMP_DIR, 'resumable'))]) fs.rmSync(path.join(process.env.UPLOAD_TEMP_DIR, 'resumable', c));
  const { id } = await (await open(me, 1000 * K)).json();
  const { releaseSpace } = await import('../dist/diskSpace.js');
  releaseSpace(path.join(process.env.UPLOAD_TEMP_DIR, 'resumable', `${id}.part`)); // a new process knows nothing
  assert.equal(spaceUsed(me.id).bytes, 0);
  await recoverInterruptedUploads(true);
  assert.equal(spaceUsed(me.id).bytes, 1000 * K);
});
