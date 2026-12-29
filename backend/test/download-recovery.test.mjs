// A Telegram connection that dies silently must cost seconds, not fail the download (#51).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import { streamFileToResponse } from '../dist/telegram.js';

const never = () => new Promise(() => {});
function setup(size, { deadSenders = 0, deadLookups = 0 } = {}) {
  const data = Buffer.alloc(size); for (let i = 0; i < size; i += 997) data[i] = i % 251;
  const document = new Api.Document({ id: bigInt(size), accessHash: bigInt.one, fileReference: Buffer.alloc(0), date: 0, mimeType: 'x/y', size: bigInt(size), dcId: 2, attributes: [] });
  const log = { opened: 0, closed: 0, reconnects: 0 };
  const client = {
    session: { dcId: 2 },
    _sender: { reconnect() { log.reconnects++; } },
    getInputEntity: async () => new Api.InputPeerChannel({ channelId: bigInt.one, accessHash: bigInt.one }),
    invoke: () => (deadLookups-- > 0 ? never() : Promise.resolve({ messages: [{ media: new Api.MessageMediaDocument({ document }) }] })),
    _createExportedSender: () => ({ dead: log.opened++ < deadSenders, async disconnect() { log.closed++; } }),
    _connectSender: async () => {},
    invokeWithSender: (q, s) => (s.dead ? never() : Promise.resolve({ bytes: data.subarray(Number(q.offset), Number(q.offset) + q.limit) })),
  };
  const res = new PassThrough({ highWaterMark: 64 * 1024 * 1024 });
  Object.assign(res, { headersSent: false, setHeader() {}, status(c) { res.code = c; return res; }, json() { res.end(); } });
  return { data, client, log, res };
}
/** Runs the download on a fake clock; resolves with the seconds it took. */
async function run(t, s, size) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let done = false, sec = 0;
  const work = streamFileToResponse(s.client, 1, 5, s.res, { fileSize: size, mimetype: 'x/y', filename: 'f', inline: true }).finally(() => { done = true; });
  for (; !done && sec < 90; sec++) { for (let i = 0; i < 50 && !done; i++) await new Promise(setImmediate); if (!done) t.mock.timers.tick(1000); }
  await work;
  return sec;
}
const same = (s) => assert.ok(Buffer.from(s.res.read() ?? []).equals(s.data), 'same bytes');

test('small file: one connection is opened, a dead one costs 5 s', async (t) => {
  const s = setup(206, { deadSenders: 1 });
  const sec = await run(t, s, 206);
  same(s); assert.ok(sec >= 4 && sec <= 7, `${sec} s`);
  assert.equal(s.log.opened, 2); assert.equal(s.log.closed, 1);
});

test('no answer to the file lookup: the main connection is renewed and asked again', async (t) => {
  const s = setup(206, { deadLookups: 1 });
  const sec = await run(t, s, 206);
  same(s); assert.ok(sec <= 7, `${sec} s`); assert.equal(s.log.reconnects, 1); assert.equal(s.log.opened, 1);
});

test('large file: with one of four connections dead, every byte still arrives', async (t) => {
  const size = 12 * 1024 * 1024 + 5, s = setup(size, { deadSenders: 1 });
  const sec = await run(t, s, size);
  same(s); assert.ok(sec <= 23, `${sec} s`); assert.equal(s.log.closed, 4);
});

test('nothing answers at all: it gives up with an error instead of hanging', async (t) => {
  const s = setup(206, { deadSenders: 99 });
  const sec = await run(t, s, 206);
  assert.equal(s.res.code, 500); assert.ok(sec <= 27, `${sec} s`); assert.equal(s.log.closed, 2);
});

test('MTProto uses the first file block for previews, never a later part', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { streamPartsToResponse } = await import('../dist/telegram.js');
  for (const [start, expectInline] of [[0, true], [16, false]]) {
    const { data, client, res } = setup(16);
    data.set(Buffer.from('89504e470d0a1a0a', 'hex'));
    const headers = new Map();
    res.setHeader = (name, value) => headers.set(name, value);
    await streamPartsToResponse(client, 1, [{ size: 16, messageId: 1 }, { size: 16, messageId: 2 }], res, {
      fileSize: 32, mimetype: 'image/png', filename: 'sample.png', inline: true, range: { start, end: 31 },
    });
    assert.deepEqual(res.read(), Buffer.concat([data, data]).subarray(start));
    assert.equal(headers.get('Content-Type'), expectInline ? 'image/png' : 'application/octet-stream');
    assert.equal(headers.get('Content-Disposition').split(';')[0], expectInline ? 'inline' : 'attachment');
  }
});
