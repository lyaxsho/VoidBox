// The admin page's Server card: files on their way to Telegram, and the disk they wait on.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

// A Telegram that holds its answer until the end, so the first push stays "sending".
let held = [], hold = true, id = 0;
const answer = (res) => { id++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, result: { message_id: id, document: { file_id: `f${id}`, file_unique_id: `u${id}`, file_size: 5 } } })); };
const telegram = http.createServer((req, res) => { req.resume().on('end', () => (hold ? held.push(res) : answer(res))); });
await new Promise((r) => telegram.listen(0, '127.0.0.1', r));
Object.assign(process.env, {
  TELEGRAM_BOT_API_BASE: `http://127.0.0.1:${telegram.address().port}`, TELEGRAM_BOT_TOKEN: '1:made-up', TELEGRAM_CHANNEL_ID: '-1001',
  STANDARD_TRANSPORT: 'bot_api', PUSH_CONCURRENCY: '1',
});
const { account, api, drop, stop } = await import('./helpers/app.mjs');
const { startPush, pushQueueStats } = await import('../dist/telegramPush.js');
after(async () => {
  hold = false; held.forEach(answer);
  for (let i = 0; i < 200 && (pushQueueStats().active || pushQueueStats().waiting); i++) await new Promise((r) => setTimeout(r, 20));
  stop(); telegram.closeAllConnections(); telegram.close();
});

const health = async () => (await api('/admin/health', { headers: { 'x-admin-secret': process.env.ADMIN_SECRET } })).json();

test('counts the files being sent to Telegram, and those waiting for their turn', async () => {
  assert.deepEqual((await health()).uploads, { running: 0, waiting: 0, concurrency: 1 });
  const me = await account();
  for (const name of ['a.bin', 'b.bin']) startPush(await drop(me, { name, file: { tg_upload_status: 'pending' } }));
  let uploads;
  for (let i = 0; i < 100; i++) {
    ({ uploads } = await health());
    if (uploads.running && uploads.waiting) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(uploads, { running: 1, waiting: 1, concurrency: 1 });
});

test('reports the disk uploads wait on', async () => {
  const { disk } = await health();
  const real = fs.statfsSync(path.resolve(process.env.UPLOAD_TEMP_DIR));
  assert.equal(disk.total, real.blocks * real.bsize);
  assert.ok(disk.free > 0 && disk.used > 0 && disk.used + disk.free <= disk.total);
  assert.ok(Math.abs(disk.free - real.bavail * real.bsize) < 1024 ** 3);
});
