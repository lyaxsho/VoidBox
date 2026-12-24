// "Confirm it's you" before an access token is made, kept on the server and only for that login.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { account, api, jwtAuth, mailedCode, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const post = (path, as, json) => api(path, { as, method: 'POST', json });
const make = (as) => post('/tokens', as, { name: 'cli', scopes: ['files:read'] });
const hash = await bcrypt.hash('the right password', 4);
const second = (a) => ({ token: jwtAuth.signToken({ ...jwtAuth.buildJwtPayload(a.user), sid: 'another-login' }) });

test('a token needs the password first, and nothing asks again for 15 minutes', async (t) => {
  const a = await account({ password_hash: hash });
  const no = await make(a);
  assert.equal(no.status, 403);
  assert.equal((await no.json()).code, 'confirm_needed');
  assert.equal((await post('/auth/confirm', a, { password: 'wrong' })).status, 422);
  assert.equal((await make(a)).status, 403);
  assert.equal((await post('/auth/confirm', a, { password: 'the right password' })).status, 200);
  assert.equal((await make(a)).status, 201);
  assert.equal((await make(a)).status, 201);
  assert.equal((await make(second(a))).status, 403); // another login of the same account asks for itself
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 15 * 60_000 + 1000 });
  t.after(() => mock.timers.reset());
  assert.equal((await make(a)).status, 403);
});
test('an account without a password confirms with a code', async () => {
  const a = await account();
  assert.equal((await post('/auth/confirm', a, { password: '' })).status, 422);
  assert.equal((await post('/auth/confirm', a, {})).status, 422);
  const { code } = await mailedCode(a.user.email, '/auth/confirm/code', a);
  assert.equal((await post('/auth/confirm', a, { code: code === '000000' ? '111111' : '000000' })).status, 422);
  assert.equal((await post('/auth/confirm', a, { code })).status, 200);
  assert.equal((await make(a)).status, 201);
  assert.equal((await post('/auth/confirm', a, { code })).status, 422); // once
});
test('the code goes to the account\'s own address, whatever the request says', async () => {
  const a = await account(), said = [], log = console.log;
  console.log = (...x) => said.push(x.join(' '));
  await post('/auth/confirm/code', a, { email: 'elsewhere@example.com' });
  await new Promise((r) => setTimeout(r, 100));
  console.log = log;
  assert.ok(said.some((l) => l.includes(`code for ${a.user.email}:`)));
  assert.ok(!said.some((l) => l.includes('elsewhere')));
});
test('signing out ends it, and it needs a login', async () => {
  const a = await account({ password_hash: hash });
  await post('/auth/confirm', a, { password: 'the right password' });
  await post('/auth/sign-out', a);
  assert.equal((await make(a)).status, 401);
  for (const p of ['/auth/confirm', '/auth/confirm/code']) assert.equal((await post(p, undefined, { password: 'x' })).status, 401);
});
test('wrong passwords are limited per account', async () => {
  const a = await account({ password_hash: hash });
  for (let i = 0; i < 10; i++) assert.equal((await post('/auth/confirm', i % 2 ? a : second(a), { password: 'wrong' })).status, 422);
  assert.equal((await post('/auth/confirm', a, { password: 'the right password' })).status, 429);
});
test('confirming with a code shows the drops shared with that address', async () => {
  const a = await account({ email_proven_at: undefined });
  const list = async () => (await api('/shared-with-me', { as: a })).json();
  assert.equal((await list()).confirm_email, true);
  const { code } = await mailedCode(a.user.email, '/auth/confirm/code', a);
  assert.equal((await post('/auth/confirm', a, { code })).status, 200);
  assert.equal((await list()).confirm_email, undefined);
  assert.ok(raw('users').find((u) => u._id === a.id).email_proven_at);
  assert.equal(await models.User.countDocuments({ _id: a.id }), 1);
});
test('an access token cannot confirm, or make another token', async () => {
  const a = await account({ password_hash: hash });
  await post('/auth/confirm', a, { password: 'the right password' });
  const { token } = await (await api('/tokens', { as: a, method: 'POST', json: { name: 'cli', scopes: ['files:read', 'files:write'] } })).json();
  for (const [path, json] of [['/auth/confirm', { password: 'the right password' }], ['/auth/confirm/code', {}], ['/auth/finish-signup', { firstName: 'X' }], ['/tokens', { name: 'x', scopes: ['files:read'] }]]) {
    const r = await post(path, { token }, json);
    assert.ok([401, 403].includes(r.status), `${path} ${r.status}`);
  }
});
