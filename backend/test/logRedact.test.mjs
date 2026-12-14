// Logs must never carry the Telegram bot token, Authorization headers or download JWTs,
// however the error is logged (axios error, wrapped error, nested object, plain string).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import axios from 'axios';
import { redact, formatSafe } from '../dist/logRedact.js';

const TOKEN = '1234567890:AAH_fakeSecretTokenValue-abcdefghijklmno';
const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6InUxIiwic2NvcGUiOiJkb3dubG9hZCJ9.c2lnbmF0dXJlLXZhbHVlLWhlcmU';

function assertClean(text) {
  assert.ok(!text.includes('fakeSecretTokenValue'), `bot token leaked: ${text}`);
  assert.ok(!text.includes(JWT), `jwt leaked: ${text}`);
  assert.ok(!text.includes('s3cr3t-basic'), `auth header leaked: ${text}`);
}

test('plain strings: bot URLs, file URLs, encoded colon, bare token, query tokens, headers', () => {
  const lines = [
    `GET https://api.telegram.org/bot${TOKEN}/getFile?file_id=x`,
    `https://api.telegram.org/file/bot${TOKEN}/documents/file_1.pdf`,
    `https://api.telegram.org/bot${TOKEN.replace(':', '%3A')}/sendDocument`,
    `token is ${TOKEN}`,
    `https://voidbox.example/api/download/abc?token=${JWT}&preview=1`,
    `ffmpeg -i http://localhost:4000/api/download/x?download_token=${JWT}`,
    `jwt alone ${JWT}`,
    `Authorization: Bearer ${JWT}`,
    `{ Authorization: 'Basic s3cr3t-basic' }`,
    `"authorization":"s3cr3t-basic"`,
  ];
  for (const l of lines) assertClean(redact(l));
  assert.match(redact(lines[0]), /bot<redacted>\/getFile/);
});

test('a real axios error, logged directly, nested and as a cause', async () => {
  const server = http.createServer((_req, res) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"ok":false,"description":"Internal"}'); });
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/bot${TOKEN}/getFile?token=${JWT}`;
  let err;
  try {
    await axios.get(url, { headers: { Authorization: 'Basic s3cr3t-basic' } });
  } catch (e) { err = e; }
  server.close();
  assert.ok(err?.isAxiosError);

  const direct = formatSafe(['Note content error:', err]);
  assertClean(direct);
  assert.match(direct, /AxiosError: .*status 500/);

  assertClean(formatSafe(['[x] failed', { err }])); // nested: full inspect, scrubbed by patterns
  assertClean(formatSafe([new Error('wrapped', { cause: err })]));
  assertClean(formatSafe(['%s', err.stack, err.config]));
});
