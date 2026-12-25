// The general limit: per account when signed in, per address when not. And the public health answer.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

process.env.VOIDBOX_LOCAL_DEV = ''; // the strict limits
process.env.REQUESTS_PER_ACCOUNT = '6';
process.env.REQUESTS_PER_ADDRESS = '4';
const { account, api, confirmed, stop } = await import('./helpers/app.mjs');
after(stop);
const status = async (path, opts) => (await api(path, opts)).status;
const many = async (n, path, opts) => { const out = []; for (let i = 0; i < n; i++) out.push(await status(path, opts)); return out; };

test('people on one network each have their own share, and signed-out requests have another', async () => {
  const [a, b, c] = [await account(), await account(), await account()];
  assert.deepEqual(await many(7, '/folders', { as: a }), [200, 200, 200, 200, 200, 200, 429]);
  assert.equal(await status('/folders', { as: b }), 200);
  // An access token counts for its account too.
  const { token } = await (await api('/tokens', { as: await confirmed(c), method: 'POST', json: { name: 'cli', scopes: ['files:read'] } })).json();
  assert.deepEqual(await many(6, '/folders', { as: { token } }), [200, 200, 200, 200, 200, 429]);
  // Neither used up what signed-out people have; made-up logins count as signed out.
  assert.deepEqual(await many(2, '/limits'), [200, 200]);
  assert.deepEqual(await many(3, '/folders', { as: { token: 'made.up.token' } }), [401, 401, 429]);
  assert.equal(await status('/limits'), 429);
  assert.equal(await status('/folders', { as: b }), 200);
  assert.equal(await status('/notifications/active'), 200); // every page asks for these without a login
});
test('an ended login counts as signed out', async () => {
  const me = await account();
  assert.equal(await status('/auth/sign-out', { as: me, method: 'POST' }), 204);
  assert.equal(await status('/folders', { as: me }), 429); // the address used its share up above
});
test('wrong access tokens are looked up only so many times', async () => {
  assert.deepEqual(await many(5, '/folders', { as: { token: 'vbp_wrong' } }), [401, 401, 401, 401, 429]);
});
test('health says up or down and nothing else, also to an address with nothing left', async (t) => {
  const up = await api('/health');
  assert.equal(up.status, 200);
  assert.equal(await up.text(), '{"status":"ok"}');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
  t.mock.method(mongoose.connection.db, 'command', async () => { throw new Error('secret-host.example refused'); });
  const down = await api('/health');
  assert.equal(down.status, 503);
  assert.equal(await down.text(), '{"status":"down"}');
});
