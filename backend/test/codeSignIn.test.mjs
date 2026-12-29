// Signing in with a code: known and new addresses look the same from outside, and the account comes with the code.
import './helpers/multiWorker.mjs';
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { account, api, jwtAuth, mailedCode, models, stop } from './helpers/app.mjs';
import { calls, raw } from './helpers/memoryDb.mjs';
import { EMAIL_CODES } from '../dist/limits.js';
after(stop);

const post = (path, json, as) => api(path, { as, method: 'POST', json });
const verify = (email, code) => post('/auth/email-code/verify', { email, code });
const text = async (r) => `${r.status} ${await r.text()}`;
const row = (email) => raw('users').find((u) => u.email === email);
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

test('no answer tells a known address from a new one', async () => {
  const known = await account({ password_hash: await bcrypt.hash('the right password', 4) });
  const noPassword = await account(), waiting = await account({ email_verified: false, email_proven_at: undefined });
  const list = [known.user.email, noPassword.user.email, waiting.user.email, 'nobody-here@example.com'];
  const same = async (what, ask) => { const seen = new Set(); for (const e of list) seen.add(await ask(e)); assert.equal(seen.size, 1, `${what}: ${[...seen].join(' | ')}`); };
  await same('check-email', async (email) => text(await post('/auth/check-email', { email })));
  await same('a code never asked for', async (email) => text(await verify(email, '123456')));
  await same('a wrong password', async (email) => text(await post('/auth/login', { email, password: 'not the password' })));
  await same('signup', async (email) => text(await post('/auth/signup', { email, password: 'long enough' })));
  await new Promise((r) => setTimeout(r, 100));
  await same('asking again', async (email) => text(await post('/auth/magic-link/request', { email })));
  for (let i = 0; i < 6; i++) await same(`wrong code ${i}`, async (email) => text(await verify(email, i % 2 ? '000000' : '999999')));
});
test('an old code reads the same for both once the row of a new address could be gone', async (t) => {
  const known = await account(), emails = [known.user.email, 'came-once@example.com'];
  for (const e of emails) assert.ok((await mailedCode(e)).code);
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60_000 });
  t.after(() => mock.timers.reset());
  const expired = []; for (const e of emails) expired.push(await text(await verify(e, '000000')));
  assert.match(expired[0], /expired/); assert.equal(expired[0], expired[1]);
  mock.timers.tick(2 * 60 * 60_000);
  const later = [await text(await verify(emails[0], '000000')), await text(await verify('never-came@example.com', '000000'))];
  assert.equal(later[0], later[1]);
});
test('a wrong password costs the same work for every address', async () => {
  const known = await account({ password_hash: await bcrypt.hash('the right password', 12) });
  const compare = mock.method(bcrypt, 'compare');
  await post('/auth/login', { email: 'nobody-at-all@example.com', password: 'x' });
  await post('/auth/login', { email: known.user.email, password: 'x' });
  await post('/auth/login', { email: (await account()).user.email, password: 'x' });
  assert.equal(compare.mock.callCount(), 3);
  assert.equal(new Set(compare.mock.calls.map((c) => bcrypt.getRounds(c.arguments[1]))).size, 1);
  compare.mock.restore();
});
test('the answer to asking for a code does not wait for the database', async () => {
  const known = await account(); calls.length = 0;
  const stuck = mock.method(models.User, 'findOne', () => new Promise(() => {}));
  for (const email of [known.user.email, 'nobody-yet@example.com']) assert.equal((await post('/auth/magic-link/request', { email })).status, 200);
  stuck.mock.restore();
});
test('a new address becomes an account when its code is entered, once', async () => {
  const email = 'fresh@example.com';
  const { code } = await mailedCode(email);
  assert.equal(row(email), undefined);
  assert.equal((await verify(email, wrong(code))).status, 400);
  const both = await Promise.all([verify(email, code), verify(email, code)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  const got = await both.find((r) => r.status === 200).json();
  assert.equal(got.new_account, true);
  assert.equal(got.user.has_password, false);
  assert.equal(raw('users').filter((u) => u.email === email).length, 1);
  assert.equal(raw('signupcodes').filter((c) => c._id === email).length, 0);
  assert.ok(row(email).email_proven_at);
  // Coming back later it is an account like any other.
  const again = await mailedCode(email);
  assert.equal((await (await verify(email, again.code)).json()).new_account, false);
});
test('name and first password come after the code; a password that is there is never replaced', async () => {
  const email = 'named@example.com';
  const s = await (await verify(email, (await mailedCode(email)).code)).json();
  assert.equal((await post('/auth/finish-signup', { firstName: ' ' }, s)).status, 400);
  assert.equal((await post('/auth/finish-signup', { firstName: 'Asha', password: 'short' }, s)).status, 400);
  const done = await (await post('/auth/finish-signup', { firstName: 'Asha', lastName: 'Rao', password: 'a good password' }, s)).json();
  assert.deepEqual([done.user.first_name, done.user.last_name, done.user.has_password], ['Asha', 'Rao', true]);
  assert.equal((await api('/auth/me', { as: done })).status, 200);
  assert.equal((await post('/auth/login', { email, password: 'a good password' })).status, 200);
  assert.equal((await post('/auth/finish-signup', { firstName: 'Asha', password: 'somebody elses' }, s)).status, 409);
  assert.equal((await post('/auth/login', { email, password: 'somebody elses' })).status, 401);
  assert.equal((await post('/auth/finish-signup', { firstName: 'X', password: 'a good password' })).status, 401);
});
test('a first password needs a fresh code', async () => {
  const a = await account({ email_proven_at: new Date(Date.now() - 16 * 60_000) });
  assert.equal((await post('/auth/finish-signup', { firstName: 'A', password: 'a good password' }, a)).status, 409);
  assert.equal(raw('users').find((u) => u._id === a.id).password_hash, undefined);
});
test('a password set before anybody proved the address goes when its reader comes; others stay', async () => {
  const claimed = await account({ email_verified: false, email_proven_at: undefined, password_hash: await bcrypt.hash('set by a stranger', 4) });
  const s = await (await verify(claimed.user.email, (await mailedCode(claimed.user.email)).code)).json();
  assert.equal(s.new_account, true);
  assert.equal((await post('/auth/login', { email: claimed.user.email, password: 'set by a stranger' })).status, 401);
  const old = await account({ password_hash: await bcrypt.hash('my own password', 4) });
  assert.equal((await (await verify(old.user.email, (await mailedCode(old.user.email)).code)).json()).new_account, false);
  assert.equal((await post('/auth/login', { email: old.user.email, password: 'my own password' })).status, 200);
});
test('codes per inbox are limited, the same for known and new, and one caller cannot use up another one\'s', async () => {
  const known = await account(), from = (ip) => ({ 'x-forwarded-for': ip });
  const ask = (email, ip) => api('/auth/magic-link/request', { method: 'POST', json: { email }, headers: from(ip) });
  for (const email of [known.user.email, 'flooded@example.com']) {
    for (let i = 0; i < EMAIL_CODES.perInboxAndCaller.max; i++) assert.equal((await ask(email, '1.1.1.1')).status, 200);
    const no = await ask(email, '1.1.1.1');
    assert.equal(no.status, 429);
    assert.equal((await no.json()).code, 'too_many_codes');
    assert.equal((await ask(email, '2.2.2.2')).status, 200);
  }
});
test('an address with markup in it is not mailed', async () => {
  for (const email of ['<b>x</b>@example.com', 'a b@example.com', 'none', '', { $ne: 1 }]) assert.equal((await post('/auth/magic-link/request', { email })).status, 400);
});
test('old accounts sign in with their password as before', async () => {
  const a = await account({ password_hash: await bcrypt.hash('from long ago', 10) });
  const s = await (await post('/auth/login', { email: ` ${a.user.email.toUpperCase()} `, password: 'from long ago' })).json();
  assert.equal(s.user.has_password, true);
  assert.equal(jwtAuth.readToken({ headers: { authorization: `Bearer ${s.token}` }, query: {} }).id, a.id);
});

test('email requests stop before sending a code if the shared budget store is unavailable', async (t) => {
  const { BudgetWindow } = await import('../dist/budget.js');
  t.mock.method(BudgetWindow, 'findById', () => { throw new Error('database unavailable'); });
  const email = 'budget-outage@example.invalid';
  const response = await post('/auth/magic-link/request', { email });
  assert.equal(response.status, 503);
  assert.equal(raw('signupcodes').some(entry => entry._id === email), false);
});
