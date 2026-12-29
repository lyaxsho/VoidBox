// pipeSlice must return exactly bytes [from, to] whether or not the upstream honours Range.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { pipeSlice } from '../dist/telegramBot.js';

const body = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

function upstream(honoursRange) {
  return http.createServer((req, res) => {
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
    if (honoursRange && m) {
      res.writeHead(206, { 'Content-Range': `bytes ${m[1]}-${m[2]}/${body.length}` });
      res.end(body.subarray(+m[1], +m[2] + 1));
    } else {
      res.writeHead(200);
      res.write(body.subarray(0, 1000)); // several chunks, so skipping crosses chunk edges
      setTimeout(() => res.end(body.subarray(1000)), 5);
    }
  });
}

async function fetchSlice(honoursRange, from, to) {
  const up = upstream(honoursRange);
  await new Promise((r) => up.listen(0, r));
  const front = http.createServer(async (_req, res) => {
    await pipeSlice(`http://127.0.0.1:${up.address().port}/f`, from, to, res);
    res.end();
  });
  await new Promise((r) => front.listen(0, r));
  const got = await fetch(`http://127.0.0.1:${front.address().port}/`).then((r) => r.arrayBuffer());
  up.close(); front.close();
  return Buffer.from(got);
}

for (const honours of [true, false]) {
  test(`exact slice, upstream ${honours ? 'honours' : 'ignores'} Range`, async () => {
    assert.deepEqual(await fetchSlice(honours, 1234, 3456), body.subarray(1234, 3457));
    assert.deepEqual(await fetchSlice(honours, 0, 0), body.subarray(0, 1));
    assert.deepEqual(await fetchSlice(honours, 4990, 4999), body.subarray(4990, 5000));
  });
}

test('Bot API previews validate the first bytes and preserve partial downloads', async (t) => {
  const { fileHeaders } = await import('../dist/safeServe.js');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const bytes = Buffer.concat([png, png]);
  const up = http.createServer((_req, res) => res.end(bytes));
  const front = http.createServer(async (req, res) => {
    const from = req.url === '/later' ? png.length : 0;
    const o = { filename: 'sample', fileSize: bytes.length, mimetype: req.url === '/wrong' ? 'image/jpeg' : 'image/png', inline: true };
    fileHeaders(res, o);
    await pipeSlice(`http://127.0.0.1:${up.address().port}/f`, from, bytes.length - 1, res, o);
    res.end();
  });
  for (const server of [up, front]) {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
  }
  for (const path of ['/preview', '/later', '/wrong']) {
    const r = await fetch(`http://127.0.0.1:${front.address().port}${path}`);
    assert.equal(r.headers.get('content-type'), path === '/preview' ? 'image/png' : 'application/octet-stream');
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), path === '/later' ? png : bytes);
  }
});
