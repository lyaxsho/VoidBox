import test, { after } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.RESEND_API_KEY;
delete process.env.REQUIRE_EMAIL_VERIFICATION;
const { api, models, stop } = await import('./helpers/app.mjs');
const said = [];
console.log = (...a) => said.push(a.join(' '));
after(stop);

test('sign-up asks for the emailed code, and the code signs in', async () => {
  const email = 'new@example.com';
  const r = await api('/auth/signup', { method: 'POST', json: { email, password: 'long enough' } });
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.equal(body.token, undefined);
  assert.equal(body.verify, 'code');
  assert.equal((await api('/auth/login', { method: 'POST', json: { email, password: 'long enough' } })).status, 403);
  const code = /code for new@example\.com: (\d{6})/.exec(said.join('\n'))[1]; // local development prints it
  const ok = await api('/auth/email-code/verify', { method: 'POST', json: { email, code } });
  assert.equal(ok.status, 200);
  assert.ok((await ok.json()).token);
  assert.equal((await models.User.findOne({ email })).email_verified, true);
  assert.equal((await api('/auth/login', { method: 'POST', json: { email, password: 'long enough' } })).status, 200);
});
