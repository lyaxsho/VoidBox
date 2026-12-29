// Independent backend modules share only their database and signing key.
import './helpers/multiWorker.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { account, api, drop, stop } from './helpers/app.mjs';
after(stop);

const a = await import('../dist/openings.js?worker-a');
const b = await import('../dist/openings.js?worker-b');
const req = { ip: '192.0.2.3', query: { preview: '1' }, headers: { range: 'bytes=0-99', 'user-agent': 'reader' } };
const response = () => Object.assign(new EventEmitter(), { append() {}, socket: { bytesWritten: 0 } });

test('parallel ranges on two workers cannot spend the same bytes twice', async () => {
  let charged = 0;
  const options = { cookiePath: '/test', authorize: async (charge) => !charge || ++charged === 1 };
  const ranges = await Promise.all([a, b, a, b, a].map(worker => worker.recordOpening(req, response(), 'range', 100, options)));
  assert.equal(ranges.filter(Boolean).length, 3); // one preview plus the seek allowance
  assert.equal(await b.hasFreeDownload(req, 'range'), true);
  const full = { ...req, query: {}, headers: { 'user-agent': 'reader' } };
  const downloads = await Promise.all([a, b].map(worker => worker.recordOpening(full, response(), 'range', 100, options)));
  assert.equal(downloads.filter(Boolean).length, 1);
  assert.equal(await a.hasFreeDownload(req, 'range'), false);
});

test('a failed decision releases its lease and delayed refunds cannot refresh an expired reading', async () => {
  const key = 'expiry', old = response();
  await assert.rejects(a.recordOpening(req, old, key, 100, { authorize: async () => { throw Error('offline'); } }), /offline/);
  assert.equal(await b.isReading(req, key), false);
  await b.recordOpening(req, old, key, 100, { cookiePath: '/test' });
  await a.Reading.updateMany({}, { $set: { until: new Date(0) } });
  assert.equal(await a.isReading(req, key), false);
  await a.recordOpening(req, response(), key, 100, { cookiePath: '/test' });
  old.emit('close');
  await new Promise(resolve => setImmediate(resolve));
  const active = await b.Reading.findOne({ until: { $gt: new Date() } }).lean();
  assert.equal(active.left, 200);
});

test('different readers compete for the final count on the same link', async () => {
  const owner = await account(), slug = await drop(owner);
  const { token } = await (await api(`/mydrops/${slug}/links`, { as: owner, method: 'POST', json: { max_downloads: 1 } })).json();
  const results = await Promise.all(['first', 'second', 'third'].map(async browser => {
    const r = await api(`/s/${token}/download`, { headers: { 'user-agent': browser } });
    await r.arrayBuffer();
    return r.status;
  }));
  assert.deepEqual(results.sort(), [200, 410, 410]);
});
