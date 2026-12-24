// Uploads from a link: space, speed and what is kept in memory afterwards.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fetchRemote } from '../dist/remoteFetch.js';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-pace-'));
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/zip' });
  const t = setInterval(() => res.write(req.url === '/drip' ? 'x' : Buffer.alloc(20_000)), 10);
  if (req.url !== '/drip') setTimeout(() => { clearInterval(t); res.end(); }, 400);
  res.on('close', () => clearInterval(t));
});
await new Promise((ok) => server.listen(8443, '127.0.0.1', ok));
after(async () => { server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); });
const get = (p) => fetchRemote(`http://127.0.0.1:8443${p}`, path.join(dir, 'f'), { maxBytes: 1e9, allow: () => true, minBytesPerSecond: 50_000, graceMs: 100 });

test('a server that only drips is given up, a normal one is not', async () => {
  const start = Date.now();
  await assert.rejects(get('/drip'), { code: 'too_slow' });
  assert.ok(Date.now() - start < 3000);
  assert.ok((await get('/steady')).size > 100_000);
});
