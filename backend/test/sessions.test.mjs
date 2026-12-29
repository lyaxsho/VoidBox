// Signing out, a new password and a deleted account end logins on the server.
import './helpers/multiWorker.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { account, api, confirmed, drop, jwtAuth, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const post = (path, as, json) => api(path, { as, method: 'POST', json });
const me = (as) => api('/auth/me', { as });
const status = async (as) => (await me(as)).status;
const PASSWORD = 'correct horse battery';
/** Signs in with a password: { token, user } as the app gets it. */
async function login(a, password = PASSWORD) {
  const { default: bcrypt } = await import('bcryptjs').catch(() => import('bcrypt'));
  if (!raw('users').find((u) => u._id === a.id).password_hash) await models.User.updateOne({ _id: a.id }, { $set: { password_hash: await bcrypt.hash(password, 4) } });
  const r = await post('/auth/login', undefined, { email: `${a.id}@example.com`, password });
  assert.equal(r.status, 200);
  return r.json();
}
/** A token as earlier versions made it: no sid, no version. */
const oldToken = (a, iat = Math.floor(Date.now() / 1000)) => ({ token: jwt.sign({ id: a.id, email: `${a.id}@example.com`, secure_upload_enabled: false, telegram_linked: false, iat }, process.env.JWT_SECRET, { expiresIn: '30d' }) });
async function newPassword(a, password = 'another good one') {
  const token = crypto.randomBytes(32).toString('hex');
  await models.User.updateOne({ _id: a.id }, { $set: { password_reset_hash: crypto.createHash('sha256').update(token).digest('hex'), password_reset_expires_at: new Date(Date.now() + 60_000) } });
  const r = await post('/auth/reset-password', undefined, { token, password });
  assert.equal(r.status, 200);
}

test('logins and API tokens from before go on working', async () => {
  const a = await account();
  const { token } = await (await post('/tokens', await confirmed(a), { name: 'cli', scopes: ['files:read'] })).json();
  assert.equal(await status(oldToken(a)), 200);
  assert.equal((await api('/mydrops', { as: { token } })).status, 200);
});

test('separate workers share confirmations and immediately observe sign-out and password changes', async () => {
  // Independent module state over the same in-memory database.
  const worker = await import('../dist/sessions.js?worker=other');
  const as = await account();
  const auth = jwtAuth.readToken({ headers: { authorization: `Bearer ${as.token}` }, query: {} });
  const make = () => post('/tokens', as, { name: 'cli' });
  assert.equal(await status(as), 200);
  const until = await worker.confirmLogin(auth);
  assert.equal((await make()).status, 201);
  assert.equal(await worker.isConfirmed(auth, until), false); // before MongoDB runs its TTL sweep
  await worker.endSession(auth);
  assert.equal(await status(as), 401);
  await worker.confirmLogin(auth); // delayed write from a concurrent confirmation
  assert.equal(await worker.isConfirmed(auth), false);
  assert.equal((await make()).status, 401);

  const another = await account();
  await confirmed(another);
  const otherAuth = jwtAuth.readToken({ headers: { authorization: `Bearer ${another.token}` }, query: {} });
  assert.equal(await worker.isConfirmed(otherAuth), true);
  await models.User.updateOne({ _id: another.id }, { $inc: { token_version: 1 } });
  assert.equal(await worker.isConfirmed(otherAuth), false);
  assert.equal(await status(another), 401);
});

test('database failures never authorize a cached login or mint a token', async (t) => {
  const as = await confirmed(await account());
  assert.equal(await status(as), 200);
  const unavailable = () => { throw new Error('simulated outage'); };
  t.mock.method(models.User.db.model('ConfirmedLogin'), 'exists', unavailable);
  assert.equal((await post('/tokens', as, { name: 'cli' })).status, 500);
  assert.equal(await models.User.db.model('ApiToken').countDocuments({ user_id: as.id }), 0);
  t.mock.method(models.User.db.model('EndedSession'), 'exists', unavailable);
  assert.equal(await status(as), 503);
});
test('signing out ends that login and what was made with it, not the others', async () => {
  const a = await account(), slug = await drop(a);
  const phone = await login(a), laptop = await login(a);
  const url = (s) => api(`/download/${slug}?token=${s.user.download_token}`);
  assert.equal((await url(phone)).status, 200);
  assert.equal((await post('/auth/sign-out', phone)).status, 204);
  assert.equal(await status(phone), 401);
  assert.equal((await api('/mydrops', { as: phone })).status, 401);
  assert.notEqual((await url(phone)).status, 200);
  assert.equal(await status(laptop), 200);
  assert.equal((await url(laptop)).status, 200);
  assert.equal((await post('/auth/sign-out', phone)).status, 204); // again: nothing to do
});
test('a token renewed on the way ends with the login it came from, old ones too', async () => {
  const a = await account();
  for (const start of [await login(a), oldToken(a, Math.floor(Date.now() / 1000) - 500)]) {
    const renewed = await (await api('/auth/change-name', { as: start, method: 'PATCH', json: { firstName: 'New' } })).json();
    assert.equal(await status(renewed), 200);
    await post('/auth/sign-out', renewed);
    assert.equal(await status(start), 401);
    assert.equal(await status(renewed), 401);
  }
  assert.equal(await status(await login(a)), 200);
});
test('a new password ends every login and API token; signing in again works', async () => {
  const a = await account(), slug = await drop(a);
  const s = await login(a);
  const old = oldToken(a);
  const { token } = await (await post('/tokens', await confirmed(s), { name: 'cli', scopes: ['files:read'] })).json();
  assert.equal((await api('/mydrops', { as: { token } })).status, 200);
  await newPassword(a);
  assert.equal(await status(s), 401);
  assert.equal(await status(old), 401);
  assert.equal((await api('/mydrops', { as: { token } })).status, 401);
  assert.notEqual((await api(`/download/${slug}?token=${s.user.download_token}`)).status, 200);
  const again = await login(a, 'another good one');
  assert.equal(await status(again), 200);
  assert.equal((await api(`/download/${slug}?token=${again.user.download_token}`)).status, 200);
  const list = await (await api('/tokens', { as: again })).json();
  assert.ok(list.tokens[0].revoked_at);
});
test('a deleted account has no logins, and shares reach it no more', async () => {
  const a = await account(), owner = await account();
  const slug = await drop(owner, { file: { allowed_emails: [`${a.id}@example.com`] } });
  assert.equal(await status(a), 200);
  const admin = await account({ is_admin: true });
  assert.equal((await api(`/admin/users/${a.id}`, { as: admin, method: 'DELETE' })).status, 200);
  assert.equal(await status(a), 401);
  assert.notEqual((await api(`/download/${slug}`, { as: a })).status, 200);
});
test('an ended login still opens what is public', async () => {
  const a = await account(), owner = await account();
  const slug = await drop(owner, { file: { access: 'link' } });
  await post('/auth/sign-out', a);
  assert.equal((await api(`/download/${slug}`, { as: a })).status, (await api(`/download/${slug}`)).status);
});
test('API tokens stop at their end, not up to a minute later', async () => {
  const a = await account();
  const { token, id } = await (await post('/tokens', await confirmed(a), { name: 'short', scopes: ['files:read'], expires_days: 1 })).json();
  await models.User.db.model('ApiToken').updateOne({ _id: id }, { $set: { expires_at: new Date(Date.now() + 1500) } });
  assert.equal((await api('/mydrops', { as: { token } })).status, 200);
  await new Promise((r) => setTimeout(r, 1700));
  assert.equal((await api('/mydrops', { as: { token } })).status, 401);
});
test('a queued link upload does not run after its token or login ended', async () => {
  const { stillAllowed } = await import('../dist/apiTokens.js');
  const a = await account();
  const { token, id } = await (await post('/tokens', await confirmed(a), { name: 'cli', scopes: ['files:write'] })).json();
  const seen = jwtAuth.readToken({ headers: { authorization: `Bearer ${a.token}` }, query: {} });
  assert.equal(await stillAllowed(seen), true);
  const pat = { ...seen, via: 'pat', pat_id: id };
  assert.equal(await stillAllowed(pat), true);
  await api(`/tokens/${id}`, { as: a, method: 'DELETE' });
  assert.equal(await stillAllowed(pat), false);
  await post('/auth/sign-out', a);
  assert.equal(await stillAllowed(seen), false);
  assert.ok(token);
});

test('reset invalidates used and unused API tokens even when marking them revoked fails', async (t) => {
  const { ApiToken, issueToken, stillAllowed } = await import('../dist/apiTokens.js');
  const a = await account();
  const used = await issueToken(a.id, 'used', ['files:read']);
  const legacy = await issueToken(a.id, 'legacy', ['files:read']);
  await ApiToken.updateOne({ _id: legacy.record.id }, { $unset: { token_version: 1 } });
  const check = async ({ token }) => (await api('/mydrops', { as: { token } })).status;
  assert.equal(await check(used), 200);
  const queued = { id: a.id, via: 'pat', pat_id: used.record.id };
  assert.equal(await stillAllowed(queued), true);
  const cleanup = t.mock.method(ApiToken, 'updateMany', async () => { throw new Error('simulated failure'); });
  await newPassword(a);
  assert.equal(cleanup.mock.callCount(), 1);
  assert.equal(await check(used), 401);
  assert.equal(await check(legacy), 401);
  assert.equal(await stillAllowed(queued), false);
  await assert.rejects(issueToken(a.id, 'stale', [], undefined, 0), { status: 401 });
  const session = await confirmed(await login(a, 'another good one'));
  const fresh = await post('/tokens', session, { name: 'new' });
  assert.equal(fresh.status, 201);
  assert.equal(await check(await fresh.json()), 200);
});
