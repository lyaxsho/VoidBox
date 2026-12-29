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

const LINK = 'abcdef010203040506070809abcdef01';
const GRANT = 'expires.synthetic-link-grant';
const COOKIE = `vb_sl_${LINK.slice(0, 12)}=${GRANT}`;

test('share URLs keep their action and safe query parameters without the link or grant', () => {
  for (const path of ['/s/', '/api/s/', 'https://app.test/API/S/']) {
    assert.equal(redact(`${path}${LINK}/download?grant=${GRANT}&preview=1`),
      `${path}<redacted>/download?grant=<redacted>&preview=1`);
    assert.equal(redact(`${path}${LINK}`), `${path}<redacted>`);
  }
  assert.doesNotMatch(redact(encodeURIComponent(`/api/s/${LINK}/zip?grant=${GRANT}`)), /abcdef010203|synthetic/);
  const error = { isAxiosError: true, message: 'failed', config: { url: `/api/s/${LINK}/unlock`, method: 'post' }, response: { status: 403 } };
  assert.equal(formatSafe([error]), 'AxiosError: failed status 403 POST /api/s/<redacted>/unlock');
});

test('grant and internal headers, cookie lists and individual share and reading cookies are private', () => {
  const headers = {
    'X-Link-Grant': GRANT, 'x-admin-secret': 'synthetic admin secret', 'X-VB-Internal': 'synthetic-internal',
    Cookie: `other=synthetic-other; ${COOKIE}`,
    'set-cookie': [`${COOKIE}; Path=/api/s/${LINK}; HttpOnly`, 'vb_r_0123456789ab=synthetic-reading; Secure'],
  };
  for (const line of [
    formatSafe([{ headers, status: 403 }]), JSON.stringify({ headers, status: 403 }),
    formatSafe([Object.entries(headers).flat(), 'status: 403']),
    Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('') + 'status: 403',
    `${COOKIE}; vb_r_0123456789ab=synthetic-reading; status: 403`,
  ]) {
    const result = redact(line);
    assert.doesNotMatch(result, /synthetic|abcdef010203/);
    assert.match(result, /403/);
  }
});

test('inspected and serialized credentials are removed without losing error fields', () => {
  const fields = {
    token: LINK, grant: GRANT, password: 'synthetic "quoted" value', passphrase: "synthetic's value",
    telegram_session: 'synthetic-session', phoneCodeHash: 'synthetic-hash', code: 'confirm_needed',
  };
  for (const result of [formatSafe([fields]), formatSafe(['%j', fields])]) {
    assert.doesNotMatch(result, /synthetic|abcdef010203|quoted|value/);
    assert.match(result, /confirm_needed/);
  }
  assert.doesNotMatch(redact('issued vbp_syntheticPersonalAccessToken01234'), /synthetic/);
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
