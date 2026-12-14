// Admin health + restart: admin-only, 202 before exiting, server stops listening, once per cooldown.
// No database needed: the x-admin-secret path of requireAdmin never touches Mongo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

process.env.ADMIN_SECRET = 'test-admin-secret';
const { default: adminRouter, restartControl } = await import('../dist/admin.js');

function start() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/api/admin` }));
  });
}
const auth = { 'x-admin-secret': 'test-admin-secret' };

test('health and restart refuse non-admins', async () => {
  const { server, base } = await start();
  try {
    assert.equal((await fetch(`${base}/health`)).status, 403);
    assert.equal((await fetch(`${base}/restart`, { method: 'POST' })).status, 403);
    assert.equal((await fetch(`${base}/restart`, { method: 'POST', headers: { 'x-admin-secret': 'wrong' } })).status, 403);
  } finally { server.close(); }
});

test('health reports process facts', async () => {
  const { server, base } = await start();
  try {
    const res = await fetch(`${base}/health`, { headers: auth });
    assert.equal(res.status, 200);
    const h = await res.json();
    assert.equal(typeof h.uptime_s, 'number');
    assert.ok(!Number.isNaN(Date.parse(h.started_at)));
    assert.equal(h.node, process.version);
    assert.ok(h.memory.rss > 0 && h.memory.heapUsed > 0);
    assert.equal(typeof h.version, 'string');
    assert.deepEqual(Object.keys(h.uploads).sort(), ['concurrency', 'running', 'waiting']);
    assert.equal(h.restart_cooldown_s, 0);
  } finally { server.close(); }
});

test('restart answers 202 first, then closes the server and exits 0; a second restart is rate limited', async () => {
  restartControl.delayMs = 50;
  const exits = [];
  restartControl.exit = (code) => exits.push(code);

  const { server, base } = await start();
  const res = await fetch(`${base}/restart`, { method: 'POST', headers: auth });
  assert.equal(res.status, 202);
  const body = await res.json();
  assert.equal(body.restarting, true);
  assert.ok(!Number.isNaN(Date.parse(body.at)));
  assert.deepEqual(exits, [], 'must not exit before the response is out');

  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(exits, [0]);
  assert.equal(server.listening, false, 'server stops accepting connections');

  const again = await start();
  try {
    const r2 = await fetch(`${again.base}/restart`, { method: 'POST', headers: auth });
    assert.equal(r2.status, 429);
    assert.ok(Number(r2.headers.get('retry-after')) > 0);
    const h = await (await fetch(`${again.base}/health`, { headers: auth })).json();
    assert.ok(h.restart_cooldown_s > 0);
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(exits, [0], 'a refused restart never exits');
  } finally { again.server.close(); }
});
