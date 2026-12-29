// The server's own copy of file bytes: right bytes only, encrypted on disk, given back when space or the drop goes.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { Api } from 'telegram';
import bigInt from 'big-integer';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-cache-'));
Object.assign(process.env, { UPLOAD_TEMP_DIR: dir, CACHE_GB: String(40 / 1024), SECURE_DOWNLOAD_CHUNK_KB: '512' });
const { BLOCK, CACHE_DIR, cacheUse, dropOld, forgetMessages, giveBack, isCached, keepBlock, keepStored, readBlock, storedKey } = await import('../dist/blockCache.js');
const { streamFileToResponse, streamPartsToResponse } = await import('../dist/telegram.js');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const MB = 1024 * 1024;
const settle = async (ok) => { for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };

/** A made-up Telegram that counts what is asked of it. */
function telegram(files, { delay = 0 } = {}) {
  const log = { blocks: 0, lookups: 0, opened: 0 };
  const client = {
    session: { dcId: 2 },
    getInputEntity: async () => new Api.InputPeerChannel({ channelId: bigInt.one, accessHash: bigInt.one }),
    invoke: async (q) => { log.lookups++; const id = Number(q.id[0].id), size = files[id].length;
      return { messages: [{ media: new Api.MessageMediaDocument({ document: new Api.Document({ id: bigInt(id), accessHash: bigInt.one, fileReference: Buffer.alloc(0), date: 0, mimeType: 'x/y', size: bigInt(size), dcId: 2, attributes: [] }) }) }] }; },
    _createExportedSender: () => { log.opened++; return { async disconnect() {} }; },
    _connectSender: async () => {},
    invokeWithSender: async (q) => { log.blocks++; if (delay) await new Promise((r) => setTimeout(r, delay)); const at = Number(q.offset); return { bytes: Buffer.from(files[Number(q.location.id)].subarray(at, at + q.limit)) }; },
  };
  return { client, log };
}
async function read(client, message, size, { range, cache = true, parts } = {}) {
  const res = new PassThrough(), got = [];
  Object.assign(res, { headersSent: false, setHeader() {}, status(c) { res.code = c; return res; }, json() { res.end(); } });
  res.on('data', (c) => got.push(c));
  const over = new Promise((r) => res.once('end', r));
  const o = { fileSize: size, mimetype: 'x/y', filename: 'f', range, cache };
  await (parts ? streamPartsToResponse(client, 1, parts, res, o) : streamFileToResponse(client, 1, message, res, o));
  await over;
  return Buffer.concat(got);
}

test('a second reader gets the same bytes without asking Telegram', async () => {
  const data = crypto.randomBytes(5 * MB + 77), { client, log } = telegram({ 1: data });
  assert.ok((await read(client, 1, data.length)).equals(data));
  await settle(() => isCached('1:1', Math.floor(data.length / BLOCK)));
  const before = { ...log };
  assert.ok((await read(client, 1, data.length)).equals(data));
  const range = { start: BLOCK - 5, end: 3 * MB + 3 };
  assert.ok((await read(client, 1, data.length, { range })).equals(data.subarray(range.start, range.end + 1)));
  assert.deepEqual(log, before);
});
test('what is on disk can not be read there, and damage is noticed', async () => {
  const data = Buffer.alloc(3 * MB, 'a secret line. '), { client, log } = telegram({ 2: data });
  await read(client, 2, data.length);
  await settle(() => isCached('1:2', 5));
  const files = fs.readdirSync(CACHE_DIR).map((f) => path.join(CACHE_DIR, f));
  for (const f of files) assert.ok(!fs.readFileSync(f).includes('a secret line'));
  for (const f of files) fs.writeFileSync(f, Buffer.alloc(fs.statSync(f).size, 1));
  const asked = log.blocks, warn = console.warn; console.warn = () => {};
  try { assert.ok((await read(client, 2, data.length)).equals(data)); } finally { console.warn = warn; }
  assert.ok(log.blocks > asked);
});
test('two readers at once share one trip per block', async () => {
  const data = crypto.randomBytes(4 * MB), { client, log } = telegram({ 3: data }, { delay: 20 });
  const both = await Promise.all([read(client, 3, data.length), read(client, 3, data.length)]);
  for (const b of both) assert.ok(b.equals(data));
  assert.ok(log.blocks <= 9, `${log.blocks} blocks asked for, 8 needed`);
});
test('a reader who leaves takes nothing from the other one', async () => {
  const data = crypto.randomBytes(4 * MB), { client } = telegram({ 4: data }, { delay: 30 });
  const res = new PassThrough();
  Object.assign(res, { headersSent: false, setHeader() {}, status() { return res; }, json() {} });
  const first = streamFileToResponse(client, 1, 4, res, { fileSize: data.length, mimetype: 'x/y', filename: 'f', cache: true });
  const second = read(client, 4, data.length);
  setTimeout(() => res.destroy(), 10);
  assert.ok((await second).equals(data));
  await first;
});
test('without `cache` nothing is kept', async () => {
  const data = crypto.randomBytes(MB), { client, log } = telegram({ 5: data });
  await read(client, 5, data.length, { cache: false });
  await read(client, 5, data.length, { cache: false });
  assert.equal(log.blocks, 4); assert.ok(!isCached('1:5', 0));
});
test('an upload is kept part by part, and read back across the parts', async () => {
  const data = crypto.randomBytes(3 * MB + 9), cut = 2 * MB + 5, file = path.join(dir, 'up.bin');
  fs.writeFileSync(file, data);
  await keepStored(storedKey(1, 6), file, 0, cut); await keepStored(storedKey(1, 7), file, cut, data.length - cut);
  const { client, log } = telegram({});
  const parts = [{ messageId: 6, size: cut }, { messageId: 7, size: data.length - cut }];
  assert.ok((await read(client, 0, data.length, { parts })).equals(data));
  const range = { start: cut - 10, end: cut + BLOCK + 10 };
  assert.ok((await read(client, 0, data.length, { parts, range })).equals(data.subarray(range.start, range.end + 1)));
  assert.deepEqual(log, { blocks: 0, lookups: 0, opened: 0 });
});
test('of a large upload only whole blocks are kept', async () => {
  const data = crypto.randomBytes(2 * MB), file = path.join(dir, 'large.bin');
  fs.writeFileSync(file, data);
  await keepStored('1:8', file, 0, data.length, MB + 1000);
  assert.deepEqual([0, 1, 2, 3].map((b) => isCached('1:8', b)), [true, true, false, false]);
  const { client, log } = telegram({ 8: data });
  assert.ok((await read(client, 8, data.length)).equals(data));
  assert.equal(log.blocks, 2);
});
test('a deleted message goes, others stay', async () => {
  await keepBlock('1:9', 0, Buffer.from('x')); await keepBlock('1:91', 0, Buffer.from('y'));
  forgetMessages(1, [9]);
  assert.equal(await readBlock('1:9', 0), null);
  assert.equal(String(await readBlock('1:91', 0)), 'y');
});
test('it stays within its size, and the longest unread goes first', async () => {
  giveBack(Infinity);
  for (let m = 100; m < 200; m++) { await keepBlock(`1:${m}`, 0, crypto.randomBytes(BLOCK)); await readBlock('1:100', 0); }
  assert.ok(cacheUse().bytes <= 40 * MB, `${cacheUse().bytes}`);
  assert.ok(isCached('1:100', 0) && isCached('1:199', 0) && !isCached('1:101', 0));
  await settle(() => fs.readdirSync(CACHE_DIR).length === cacheUse().segments);
  assert.equal(fs.readdirSync(CACHE_DIR).length, cacheUse().segments);
});
test('nothing stays that nobody read for a day', () => {
  dropOld(Date.now() + 25 * 3600_000);
  assert.deepEqual(cacheUse(), { bytes: 0, segments: 0 });
});
test('an upload that needs the space gets it', async () => {
  const { claimSpace } = await import('../dist/diskSpace.js');
  await keepBlock('1:300', 0, crypto.randomBytes(BLOCK));
  const real = fs.promises.statfs, tight = 3 * 1024 ** 3; // exactly the reserve
  fs.promises.statfs = async () => ({ bsize: 1, bavail: tight + (cacheUse().segments ? 0 : 10 * MB) });
  try { assert.equal(await claimSpace('claim', 'someone', MB), null); } finally { fs.promises.statfs = real; }
  assert.equal(cacheUse().segments, 0);
});
