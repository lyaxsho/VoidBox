// Compressed request bodies: whatever follows the end of the data must not stop the server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { setTimeout as wait } from 'node:timers/promises';
import { api, base, stop } from './helpers/app.mjs';
after(stop);

test('bytes after the end of a compressed body do not stop the server', async () => {
  const uncaught = [];
  const note = (e) => uncaught.push(e.code ?? e.message);
  process.on('uncaughtException', note);
  try {
    const req = http.request(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } });
    req.on('error', () => {}); // hanging up on the rest is fine
    const answered = new Promise((r) => req.on('response', (res) => { res.resume(); r(res.statusCode); }));
    req.write(Buffer.concat([gzipSync('{}'), Buffer.alloc(1)]));
    assert.ok(await answered < 500); // read and answered: the rest comes only now
    req.write(Buffer.alloc(100, 1));
    await wait(100);
    req.destroy();
    assert.deepEqual(uncaught, []);
    assert.equal((await api('/limits')).status, 200);
  } finally { process.off('uncaughtException', note); }
});
