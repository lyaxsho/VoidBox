import test, { after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'development';
process.env.VOIDBOX_LOCAL_DEV = '';
const { api, stop } = await import('./helpers/app.mjs');
after(stop);

test('request limits are the strict ones unless local development is asked for', async () => {
  const limit = async (path, init) => Number((await api(path, init)).headers.get('ratelimit-limit'));
  assert.equal(await limit('/auth/me'), 300);
  assert.equal(await limit('/auth/login', { method: 'POST', json: {} }), 20);
});
