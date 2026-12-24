import test, { after } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.RESEND_API_KEY;
delete process.env.REQUIRE_EMAIL_VERIFICATION;
const { api, mailedCode, models, stop } = await import('./helpers/app.mjs');
after(stop);
const post = (path, json, as) => api(path, { as, method: 'POST', json });

test('a page from before can still sign somebody up: by code, and a password typed before it does not count', async () => {
  const email = 'new@example.com';
  const said = [], log = console.log; console.log = (...a) => said.push(a.join(' '));
  const r = await post('/auth/signup', { email, password: 'long enough', firstName: 'New' });
  await new Promise((ok) => setTimeout(ok, 100));
  console.log = log;
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.equal(body.token, undefined);
  assert.equal(body.verify, 'code');
  assert.equal(await models.User.countDocuments({ email }), 0); // nobody has shown yet that it's theirs
  const code = /code for new@example\.com: (\d{6})/.exec(said.join('\n'))[1]; // local development prints it
  const ok = await post('/auth/email-code/verify', { email, code });
  assert.equal(ok.status, 200);
  const session = await ok.json();
  assert.ok(session.token);
  assert.equal((await models.User.findOne({ email })).email_verified, true);
  assert.equal((await post('/auth/login', { email, password: 'long enough' })).status, 401);
  assert.equal((await post('/auth/finish-signup', { firstName: 'New', password: 'long enough' }, session)).status, 200);
  assert.equal((await post('/auth/login', { email, password: 'long enough' })).status, 200);
});
test('both older ways to ask for a code work for a new address', async () => {
  for (const path of ['/auth/magic-link/request', '/auth/resend-verification']) {
    const got = await mailedCode(`${path.length}@example.com`, path);
    assert.equal(got.status, 200);
    assert.match(got.code, /^\d{6}$/);
  }
});
