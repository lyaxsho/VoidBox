// People who open one file at the same moment share what comes from Telegram, and nobody's leaving hurts the others.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';
import { Api } from 'telegram';
import bigInt from 'big-integer';
process.env.SECURE_DOWNLOAD_CHUNK_KB = '512';
const { streamFileToResponse } = await import('../dist/telegram.js');
const MB = 1024 * 1024;

function telegram(data, { delay = 20, failFirst = 0 } = {}) {
  const log = { blocks: 0 };
  const document = new Api.Document({ id: bigInt.one, accessHash: bigInt.one, fileReference: Buffer.alloc(0), date: 0, mimeType: 'x/y', size: bigInt(data.length), dcId: 2, attributes: [] });
  return { log, client: {
    session: { dcId: 2 },
    getInputEntity: async () => new Api.InputPeerChannel({ channelId: bigInt.one, accessHash: bigInt.one }),
    invoke: async () => ({ messages: [{ media: new Api.MessageMediaDocument({ document }) }] }),
    _createExportedSender: () => ({ async disconnect() {} }), _connectSender: async () => {},
    invokeWithSender: async (q) => { log.blocks++; await new Promise((r) => setTimeout(r, delay)); if (failFirst-- > 0) throw new Error('HICCUP'); const at = Number(q.offset); return { bytes: Buffer.from(data.subarray(at, at + q.limit)) }; },
  } };
}
function open(client, message, size, range) {
  const res = new PassThrough(), got = [];
  Object.assign(res, { headersSent: false, setHeader() {}, status() { return res; }, json() { res.end(); } });
  res.on('data', (c) => got.push(c));
  const end = new Promise((r) => { res.once('end', r); res.once('close', r); });
  const work = streamFileToResponse(client, 1, message, res, { fileSize: size, mimetype: 'x/y', filename: 'f', range });
  return { res, bytes: work.then(() => end).then(() => Buffer.concat(got)) };
}

test('ten readers at once cost Telegram about as much as one', async () => {
  const data = crypto.randomBytes(8 * MB + 9), { client, log } = telegram(data);
  for (const b of await Promise.all(Array.from({ length: 10 }, () => open(client, 1, data.length).bytes))) assert.ok(b.equals(data));
  assert.ok(log.blocks <= 25, `${log.blocks} blocks asked for, 17 needed`);
});
test('one leaves, the other gets every byte', async () => {
  const data = crypto.randomBytes(4 * MB), { client } = telegram(data);
  const a = open(client, 2, data.length), b = open(client, 2, data.length);
  setTimeout(() => a.res.destroy(), 10);
  assert.ok((await b.bytes).equals(data));
  await a.bytes;
});
test('an error in between is asked again; pieces of one file fit', async () => {
  const data = crypto.randomBytes(3 * MB), { client } = telegram(data, { failFirst: 1 });
  const range = { start: 700_001, end: 2 * MB + 5 };
  const [all, piece] = await Promise.all([open(client, 3, data.length).bytes, open(client, 3, data.length, range).bytes]);
  assert.ok(all.equals(data)); assert.ok(piece.equals(data.subarray(range.start, range.end + 1)));
});
