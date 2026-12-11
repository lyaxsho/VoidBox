/**
 * Measures real Telegram upload and download speed from this server, using the same code paths
 * as Standard storage (the shared bot over MTProto). Run it on the server the backend runs on (the Azure VM),
 * from the backend folder so it reads the same .env:
 *
 *   npm run build && node dist/bench-transfer.js 256          # 256 MB test file
 *
 * Compare settings by env, e.g. the pre-change defaults:
 *   SECURE_UPLOAD_CONCURRENCY=2 SECURE_UPLOAD_INFLIGHT=1 SECURE_DOWNLOAD_INFLIGHT=1 SECURE_DOWNLOAD_CHUNK_KB=512 node dist/bench-transfer.js 256
 *
 * Sends one test file to the Standard channel and deletes it afterwards.
 */
import './env.js';
import { patchGramJsCrypto } from './wasmIge.js';
patchGramJsCrypto();
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import express from 'express';
import os from 'os';
import path from 'path';
import { botChannelId, botSessionString, getBotClient, isBotMtprotoConfigured } from './botMtproto.js';
import { splitParts, uploadPartsInWorker } from './secureUpload.js';
import { deleteMessage, streamPartsToResponse } from './telegram.js';
import { TELEGRAM_FILE_MAX } from './telegramPool.js';

const mb = Math.max(1, parseInt(process.argv[2] || '256', 10));
const size = mb * 1024 * 1024;
const rate = (bytes: number, ms: number) => `${(bytes / 1024 / 1024 / (ms / 1000)).toFixed(1)} MB/s`;

async function main() {
  if (!isBotMtprotoConfigured()) throw new Error('Needs TELEGRAM_BOT_TOKEN, TELEGRAM_CHANNEL_ID, TG_API_ID and TG_API_HASH.');
  const file = path.join(os.tmpdir(), `voidbox-bench-${process.pid}.bin`);
  const fd = fs.openSync(file, 'w');
  for (let left = size; left > 0; left -= 8 * 1024 * 1024) fs.writeSync(fd, crypto.randomBytes(Math.min(left, 8 * 1024 * 1024)));
  fs.closeSync(fd);
  console.log(`settings: upload ${process.env.SECURE_UPLOAD_CONCURRENCY || 4} conn x ${process.env.SECURE_UPLOAD_INFLIGHT || 2} in flight;`
    + ` download ${process.env.SECURE_DOWNLOAD_CONCURRENCY || 4} conn x ${process.env.SECURE_DOWNLOAD_INFLIGHT || 2} in flight,`
    + ` ${process.env.SECURE_DOWNLOAD_CHUNK_KB || 1024} KB requests`);

  const t0 = Date.now();
  const parts = await uploadPartsInWorker({
    sessionStr: await botSessionString(), channelId: botChannelId(), filePath: file,
    filename: 'voidbox-bench.bin', mimetype: 'application/octet-stream', fileSize: size,
    parts: splitParts(size, TELEGRAM_FILE_MAX),
  });
  const upMs = Date.now() - t0;
  console.log(`upload   ${mb} MB in ${(upMs / 1000).toFixed(1)} s = ${rate(size, upMs)}`);

  const client = await getBotClient();
  const app = express();
  app.get('/', (_req, res) => {
    void streamPartsToResponse(client, botChannelId(), parts.map((p) => ({ messageId: Number(p.message_id), size: p.size })),
      res, { fileSize: size, mimetype: 'application/octet-stream', filename: 'bench.bin', range: null });
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  const t1 = Date.now();
  let got = 0;
  let firstByteMs = 0;
  await new Promise<void>((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/`, (res) => {
      res.on('data', (c: Buffer) => { if (!got) firstByteMs = Date.now() - t1; got += c.length; });
      res.on('end', resolve);
      res.on('error', reject);
    }).on('error', reject);
  });
  const downMs = Date.now() - t1;
  console.log(`download ${(got / 1024 / 1024).toFixed(0)} MB in ${(downMs / 1000).toFixed(1)} s = ${rate(got, downMs)} (first byte ${firstByteMs} ms)`);
  if (got !== size) console.log(`WARNING: expected ${size} bytes, got ${got}`);

  server.close();
  for (const p of parts) await deleteMessage(client, botChannelId(), Number(p.message_id)).catch(() => {});
  fs.unlinkSync(file);
  process.exit(0);
}

main().catch((err) => { console.error(err); process.exit(1); });
