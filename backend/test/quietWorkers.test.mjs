// Upload workers that stop talking, and what stays in memory afterwards.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import threads from 'node:worker_threads';

let behave = () => {}, ended = 0;
threads.Worker = class extends EventEmitter { constructor() { super(); setTimeout(() => behave(this), 5); } async terminate() { ended++; } };
syncBuiltinESMExports();
process.env.UPLOAD_WORKER_SILENCE_MIN = '1';
const stored = [];
const set = Map.prototype.set;
Map.prototype.set = function (k, v) { stored.push([k, v]); return set.call(this, k, v); };
const { account, api, stop } = await import('./helpers/app.mjs');
const { uploadPartsInWorker } = await import('../dist/secureUpload.js');
const { secureMaxBytes } = await import('../dist/telegramPool.js');
after(stop);

const send = () => uploadPartsInWorker({ sessionStr: 's', channelId: 1, filePath: '/x', filename: 'x', mimetype: 'x/y', fileSize: 1 });
test('a worker that says nothing is ended, one that keeps reporting is not', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let worker; behave = (w) => { worker = w; };
  const quiet = assert.rejects(send(), /TIMEOUT/);
  t.mock.timers.tick(5); t.mock.timers.tick(60_000);
  await quiet; assert.equal(ended, 1);
  const busy = send();
  t.mock.timers.tick(5);
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(50_000); worker.emit('message', { type: 'progress', bytes: i }); }
  worker.emit('message', { type: 'done', result: { id: 7 } });
  assert.deepEqual(await busy, [{ id: 7 }]);
});
test('a worker that ends without an answer counts as failed', async () => {
  behave = (w) => w.emit('exit', 0);
  await assert.rejects(send(), /exited/);
});
test('login text is no key of the size cache', async () => {
  await secureMaxBytes('a-login-that-stays-secret');
  assert.ok(stored.some(([, v]) => v?.bytes && v?.at));
  assert.ok(!stored.some(([k]) => String(k).includes('a-login-that-stays-secret')));
});
test('a finished upload from a link lets go of what it was given', async () => {
  const me = await account();
  const r = await api('/upload/url', { as: me, method: 'POST', json: { url: 'http://nowhere.invalid/x', notes: 'n'.repeat(4000) } });
  assert.equal(r.status, 202);
  const job = stored.find(([, v]) => v?.uploadId && v?.fields)[1];
  for (let i = 0; i < 50 && !job.endedAt; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(job.state, 'failed'); assert.deepEqual(job.fields, {}); assert.deepEqual(job.auth, { id: me.id }); assert.equal(job.ip, '');
});
