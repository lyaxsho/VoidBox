// Small files go to Telegram over the connection that is already open: no thread, no new logins.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import threads from 'node:worker_threads';
import { TelegramClient } from 'telegram';

let workers = 0;
threads.Worker = class extends EventEmitter { constructor() { super(); workers++; setTimeout(() => this.emit('message', { type: 'done', parts: [{ message_id: 'w' }] }), 5); } async terminate() {} };
syncBuiltinESMExports();
process.env.UPLOAD_SMALL_TIMEOUT_S = '1';
Object.assign(process.env, { TG_API_ID: '1', TG_API_HASH: 'only-for-tests' });
const { account, dir, drop, stop } = await import('./helpers/app.mjs');
const { raw } = await import('./helpers/memoryDb.mjs');
const { uploadPartsInWorker, SMALL_FILE } = await import('../dist/secureUpload.js');
const { startPush } = await import('../dist/telegramPush.js');
after(stop);

const bytes = crypto.randomBytes(700_000), file = path.join(dir, 'small-upload.bin');
fs.writeFileSync(file, bytes);
/** What Telegram was asked, and a Telegram that keeps what it gets. `damaged`: its copy differs. */
const telegram = (damaged = false) => {
  const calls = [], pieces = [];
  const invoke = async (r) => {
    calls.push(r.className);
    if (r.className === 'upload.SaveFilePart') { pieces[r.filePart] = Buffer.from(r.bytes); return true; }
    if (r.className === 'messages.SendMedia') return { updates: [{ className: 'UpdateMessageID', id: 42, randomId: r.randomId }, { className: 'UpdateNewChannelMessage', message: { id: 42, media: { document: { id: 9n } } } }] };
    if (r.className === 'channels.GetMessages') return { messages: [{ media: DOCUMENT }] };
    if (r.className === 'upload.GetFileHashes') {
      const all = Buffer.concat(pieces), out = [];
      for (let o = Number(r.offset); o < Math.min(all.length, Number(r.offset) + 1024 * 1024); o += 131072) out.push({ offset: o, limit: 131072, hash: damaged ? Buffer.alloc(32) : crypto.createHash('sha256').update(all.subarray(o, o + 131072)).digest() });
      return out;
    }
    return {};
  };
  return { calls, pieces, invoke };
};
const { Api } = await import('telegram');
const { default: bigInt } = await import('big-integer');
const DOCUMENT = new Api.MessageMediaDocument({ document: new Api.Document({ id: bigInt(9), accessHash: bigInt(1), fileReference: Buffer.alloc(1), date: 0, mimeType: 'x/y', size: bigInt(bytes.length), dcId: 2, attributes: [] }) });
const send = (tg, more = {}) => uploadPartsInWorker({
  sessionStr: 's', channelId: 1, accessHash: '5', filePath: file, filename: 'x.bin', mimetype: 'x/y', fileSize: bytes.length, job: crypto.randomUUID(), totalParts: 1,
  parts: [{ index: 0, offset: 0, size: bytes.length, caption: 'c' }], openClient: async () => tg, ...more,
});

test('a small file is sent, checked and recorded over the open connection', async () => {
  const tg = telegram(), recorded = [];
  workers = 0;
  const [part] = await send(tg, { onPart: async (index, info) => { recorded.push([index, info.message_id]); } });
  assert.equal(workers, 0); assert.equal(part.message_id, '42'); assert.deepEqual(recorded, [[0, '42']]);
  assert.ok(Buffer.concat(tg.pieces).equals(bytes));
  assert.deepEqual(tg.calls, ['upload.SaveFilePart', 'upload.SaveFilePart', 'messages.SendMedia', 'channels.GetMessages', 'upload.GetFileHashes'], 'nothing is asked that a small file does not need');
});
test('a large file, and one that is tried again, keep their own thread', async () => {
  for (const more of [{ fileSize: SMALL_FILE + 1 }, { reconcile: true }, { openClient: undefined }]) {
    workers = 0; const tg = telegram();
    assert.deepEqual(await send(tg, more), [{ message_id: 'w' }]);
    assert.equal(workers, 1); assert.deepEqual(tg.calls, []);
  }
});
test('a damaged copy, a refusal and a record that fails all fail the upload', async () => {
  const bad = telegram(true);
  await assert.rejects(send(bad), /REMOTE_HASH_MISMATCH/); assert.ok(bad.calls.includes('channels.DeleteMessages'));
  const fine = telegram();
  await assert.rejects(send({ invoke: async (r) => { if (r.className !== 'messages.SendMedia') return fine.invoke(r); throw Object.assign(new Error('401: x (caused by y)'), { errorMessage: 'AUTH_KEY_UNREGISTERED' }); } }), { message: 'AUTH_KEY_UNREGISTERED' });
  await assert.rejects(send(telegram(), { onPart: async () => { throw new Error('no database'); } }), /no database/);
});
test('a connection that stopped answering is given up, and records nothing later', async () => {
  const tg = telegram(), recorded = []; let answer;
  const slow = { invoke: async (r) => { if (r.className === 'messages.SendMedia') await new Promise((ok) => { answer = ok; }); return tg.invoke(r); } };
  await assert.rejects(send(slow, { onPart: (i) => { recorded.push(i); } }), /TIMEOUT/);
  answer(); await new Promise((ok) => setTimeout(ok, 50));
  assert.deepEqual(recorded, []);
});

test('a small drop goes through the push without a thread, and is finished', async () => {
  const tg = telegram();
  mock.method(TelegramClient.prototype, 'connect', async () => true);
  mock.method(TelegramClient.prototype, 'getMe', async () => ({}));
  mock.method(TelegramClient.prototype, 'getInputEntity', async () => new Api.InputPeerChannel({ channelId: bigInt(77), accessHash: bigInt(5) }));
  mock.method(TelegramClient.prototype, 'invoke', tg.invoke);
  const login = `1${Buffer.concat([Buffer.from([2, 127, 0, 0, 1, 1, 187]), Buffer.alloc(256, 7)]).toString('base64')}`;
  const me = await account({ telegram_session: login, channel_id: 77, telegram_id: 1, secure_upload_enabled: true });
  const temp = path.join(dir, 'small-push.bin'); fs.writeFileSync(temp, bytes);
  const slug = await drop(me, { bytes, file: { storage_mode: 'secure', channel_id: 77, tg_upload_status: 'pending', temp_file_path: temp }, row: { storage_mode: 'secure' } });
  const row = () => raw('files').find((f) => f.slug === slug);
  workers = 0; startPush(slug);
  for (let i = 0; i < 200 && row()?.tg_upload_status !== 'done'; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(row().tg_upload_status, 'done'); assert.equal(row().telegram_message_id, '42'); assert.equal(workers, 0);
});
