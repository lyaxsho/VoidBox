import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, jwtAuth, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const row = (id) => raw('users').find((u) => u._id === id);
const said = [];
console.log = (...a) => said.push(a.join(' '));
const askForLink = async (me) => {
  said.length = 0;
  assert.equal((await api('/auth/request-password-change', { as: me, method: 'POST' })).status, 200);
  return /change-password\?token=(\w+)/.exec(said.join('\n'))[1];
};
const reset = (token, password = 'a new password') => api('/auth/reset-password', { method: 'POST', json: { token, password } });

test('a password link is stored as a hash, works once and expires', async () => {
  const me = await account();
  const token = await askForLink(me);
  assert.ok(!JSON.stringify(row(me.id)).includes(token));
  const both = await Promise.all([reset(token), reset(token, 'another password')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await reset(token)).status, 400);

  // The new password ended the login above: this is the next one.
  const again = { token: jwtAuth.signToken(jwtAuth.buildJwtPayload(await models.User.findById(me.id))) };
  const late = await askForLink(again);
  await models.User.updateOne({ _id: me.id }, { $set: { password_reset_expires_at: new Date(Date.now() - 1) } });
  assert.equal((await reset(late)).status, 400);
});
test('what is stored does not work as a link', async () => {
  const me = await account();
  await askForLink(me);
  for (const v of Object.values(row(me.id))) if (typeof v === 'string') assert.equal((await reset(v)).status, 400);
});
test('old sign-in and verification links sign nobody in', async () => {
  const me = await account({ magic_link_token: 'old-magic', magic_link_expires_at: new Date(Date.now() + 60_000), email_verify_token: 'old-verify' });
  for (const p of ['/auth/magic-link/verify?token=old-magic', '/auth/verify-email?token=old-verify']) {
    const r = await api(p);
    assert.equal(r.status, 400);
    assert.equal((await r.json()).token, undefined);
  }
  assert.ok(row(me.id));
});
test('the start clears plain tokens, twice is fine, and a fresh password link keeps working', async () => {
  const { expireOldLinks } = await import('../dist/auth.js');
  const fresh = await account({ password_reset_token: 'plain-fresh', password_reset_expires_at: new Date(Date.now() + 60_000) });
  const old = await account({ password_reset_token: 'plain-old', password_reset_expires_at: new Date(Date.now() - 60_000), email_verify_token: 'old-verify-2' });
  await expireOldLinks();
  await expireOldLinks();
  assert.ok(!/plain-|old-verify/.test(JSON.stringify([row(fresh.id), row(old.id)])));
  assert.equal((await reset('plain-old')).status, 400);
  assert.equal((await reset('plain-fresh')).status, 200);
});
