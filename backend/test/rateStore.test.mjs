import './helpers/multiWorker.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { raw } from './helpers/memoryDb.mjs';
import rateLimit, { MongoRateStore, RateCounter } from '../dist/rateStore.js';

test('workers share first-hit windows including a simultaneous rollover before TTL cleanup', async () => {
  const a = new MongoRateStore('shared', 1000), b = new MongoRateStore('shared', 1000);
  const key = 'user@example.invalid';
  for (const now of [100, 1100]) {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).increment(key, now)));
    assert.deepEqual(results.map(r => r.totalHits).sort((x, y) => x - y), Array.from({ length: 20 }, (_, i) => i + 1));
    assert.ok(results.every(r => r.resetTime.getTime() === now + 1000));
    assert.equal((await a.increment(key, now + 999)).totalHits, 21);
  }
  assert.equal((await new MongoRateStore('other', 1000).increment(key, 1100)).totalHits, 1);
  assert.equal((await a.increment('another', 1100)).totalHits, 1);
  assert.ok(!JSON.stringify(raw(RateCounter.collection.name)).includes(key));
  assert.ok(RateCounter.schema.indexes().some(([k, o]) => k.expires_at === 1 && o.expireAfterSeconds === 0));
});

test('refunds and resets propagate across workers, without negative counts', async () => {
  const a = new MongoRateStore('refund', 60000), b = new MongoRateStore('refund', 60000);
  await a.increment('key');
  await b.increment('key');
  await b.decrement('key');
  assert.equal((await a.increment('key')).totalHits, 2);
  for (let i = 0; i < 3; i++) await b.decrement('key');
  assert.equal((await a.increment('key')).totalHits, 1);
  await a.resetKey('key');
  assert.equal((await b.increment('key')).totalHits, 1);
});

test('independent middleware shares one quota, sends Retry-After and fails closed on storage errors', async (t) => {
  const app = express();
  for (const path of ['/a', '/b']) {
    app.get(path, rateLimit('test', { windowMs: 60_000, max: 2, keyGenerator: () => 'caller' }), (_req, res) => res.sendStatus(200));
  }
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const get = path => fetch('http://127.0.0.1:' + server.address().port + path);
  assert.equal((await get('/a')).status, 200);
  assert.equal((await get('/b')).status, 200);
  const denied = await get('/a');
  assert.equal(denied.status, 429);
  assert.ok(Number(denied.headers.get('retry-after')) > 0);
  t.mock.method(RateCounter, 'findOneAndUpdate', () => { throw new Error('database offline'); });
  assert.equal((await get('/b')).status, 503);
});
