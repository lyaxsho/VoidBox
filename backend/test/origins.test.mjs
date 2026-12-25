// Which sites may call the API with credentials.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.FRONTEND_URL = 'https://app.test, http://localhost:5173/';
const { api, stop } = await import('./helpers/app.mjs');
after(stop);
const allowed = async (origin) => (await api('/limits', { headers: { origin } })).headers.get('access-control-allow-origin');

test('the exact origins from FRONTEND_URL, and nothing that merely starts like one', async () => {
  assert.equal(await allowed('https://app.test'), 'https://app.test');
  assert.equal(await allowed('http://localhost:5173'), 'http://localhost:5173');
  for (const o of ['https://app.test.example.org', 'https://app.testing', 'http://app.test', 'https://app.test:8443', 'http://localhost:51730', 'null']) assert.equal(await allowed(o), null, o);
  assert.equal((await api('/limits')).status, 200); // no Origin: a direct call
});

test('a page of another site gets a normal answer it may not read, not a server error', async () => {
  const headers = { origin: 'https://other.example', 'access-control-request-method': 'POST' };
  for (const method of ['GET', 'OPTIONS']) {
    const r = await api('/limits', { method, headers });
    assert.ok(r.status < 500, `${method} ${r.status}`);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  }
});
