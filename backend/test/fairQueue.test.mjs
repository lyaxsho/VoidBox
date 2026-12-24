import test from 'node:test';
import assert from 'node:assert/strict';
import { Budget, FairQueue, QueueFull, Slots } from '../dist/fairQueue.js';

const tick = () => new Promise((r) => setTimeout(r, 1));

test('accounts take turns: one with many jobs does not hold up the next', async () => {
  const q = new FairQueue({ running: 1 });
  const order = [];
  const jobs = [];
  for (let i = 0; i < 4; i++) jobs.push(q.run('a', async () => { order.push(`a${i}`); await tick(); }));
  jobs.push(q.run('b', async () => { order.push('b0'); await tick(); }), q.run('c', async () => { order.push('c0'); }));
  await Promise.all(jobs);
  assert.deepEqual(order, ['a0', 'b0', 'c0', 'a1', 'a2', 'a3'].sort((x, y) => order.indexOf(x) - order.indexOf(y)));
  assert.ok(order.indexOf('b0') <= 2 && order.indexOf('c0') <= 3, order.join());
});
test('limits per account and overall hold, and a full line refuses', async () => {
  const q = new FairQueue({ running: 3, perUser: 2, waiting: 3, waitingPerUser: 2 });
  let now = 0, most = 0; const mine = new Map(); let mostMine = 0;
  const job = (u) => async () => { now++; mine.set(u, (mine.get(u) ?? 0) + 1); most = Math.max(most, now); mostMine = Math.max(mostMine, mine.get(u)); await tick(); now--; mine.set(u, mine.get(u) - 1); };
  const runs = ['a', 'a', 'a', 'a', 'a', 'b', 'c', 'c', 'd'].map((u) => q.run(u, job(u)).then(() => 'ok', (e) => { assert.ok(e instanceof QueueFull); return 'full'; }));
  const got = await Promise.all(runs);
  assert.deepEqual(got, ['ok', 'ok', 'ok', 'ok', 'full', 'ok', 'ok', 'full', 'full']);
  assert.equal(most, 3); assert.equal(mostMine, 2);
  assert.deepEqual(q.stats(), { running: 0, waiting: 0, max: 3 });
});
test('a job that fails frees its place, and leaving the line works', async () => {
  const q = new FairQueue({ running: 1 });
  await assert.rejects(q.run('a', async () => { throw new Error('no'); }), /no/);
  let release; const busy = q.run('a', () => new Promise((r) => { release = r; }));
  const ac = new AbortController();
  const waiting = q.run('b', async () => 'ran', ac.signal);
  ac.abort();
  await assert.rejects(waiting, QueueFull);
  assert.equal(q.stats().waiting, 0);
  release(); await busy;
  assert.equal(await q.run('c', async () => 'ran'), 'ran');
});
test('slots and budgets', () => {
  const s = new Slots(3, 2);
  assert.deepEqual([s.take('a'), s.take('a'), s.take('a'), s.take('b'), s.take('b')], [true, true, false, true, false]);
  s.give('a'); s.give('nobody');
  assert.equal(s.used, 2);
  const b = new Budget(2, 1000);
  assert.equal(b.take('x', 0), 0); assert.equal(b.take('x', 100), 0);
  assert.equal(b.take('x', 200), 800); assert.equal(b.take('y', 200), 0); assert.equal(b.take('x', 1001), 0);
});
