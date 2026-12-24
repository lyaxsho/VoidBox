import test, { after } from 'node:test';
import assert from 'node:assert/strict';

// A server whose settings say nothing about verification, and which has no way to send mail.
process.env.VOIDBOX_LOCAL_DEV = '';
process.env.REQUIRE_EMAIL_VERIFICATION = 'false';
delete process.env.RESEND_API_KEY;
const said = [];
for (const k of ['log', 'warn', 'error', 'info']) console[k] = (...a) => said.push(a.map(String).join(' '));
const { account, api, models, stop } = await import('./helpers/app.mjs');
for (const k of ['log', 'warn', 'error', 'info']) console[k] = (...a) => said.push(a.map(String).join(' '));
after(stop);

test('sign-up never hands out a session for an email nobody confirmed', async () => {
  const r = await api('/auth/signup', { method: 'POST', json: { email: 'someone@example.com', password: 'long enough' } });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).token, undefined);
  assert.equal(await models.User.countDocuments({ email: 'someone@example.com' }), 0);
});
test('codes and reset links are refused, and never written to the log', async () => {
  const me = await account();
  for (const email of [me.user.email, 'nobody@example.com']) {
    assert.equal((await api('/auth/magic-link/request', { method: 'POST', json: { email } })).status, 503);
    assert.equal((await api('/auth/resend-verification', { method: 'POST', json: { email } })).status, 503);
  }
  assert.equal((await api('/auth/request-password-change', { as: me, method: 'POST' })).status, 503);
  assert.ok(!said.some((l) => /code for|reset link for|change-password\?/.test(l)), said.join('\n'));
});
