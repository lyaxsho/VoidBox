// The mail service refuses: the answer says so, the same way for every address.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VOIDBOX_LOCAL_DEV = '';
process.env.RESEND_API_KEY = 're_only_for_this_test';
const real = globalThis.fetch;
let refuse = true, mails = 0;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.resend.com')) return real(url, init);
  mails++;
  return refuse ? Response.json({ name: 'daily_quota_exceeded', message: 'You have reached your daily email sending quota.', statusCode: 429 }, { status: 429 }) : Response.json({ id: 'mail' });
};
const { account, api, stop } = await import('./helpers/app.mjs');
console.error = () => {};
after(stop);

test('a code that could not be sent is not announced, and says nothing about accounts', async () => {
  const me = await account();
  const answers = new Set();
  for (const [path, email] of [['/auth/magic-link/request', me.user.email], ['/auth/magic-link/request', 'nobody@example.com'], ['/auth/signup', me.user.email], ['/auth/signup', 'nobody2@example.com']]) {
    const from = Date.now();
    const r = await api(path, { method: 'POST', json: { email, password: 'long enough' } });
    assert.ok(Date.now() - from >= 490, 'answers wait for the full step');
    answers.add(`${r.status} ${await r.text()}`);
  }
  assert.deepEqual([...answers], ['503 {"error":"This server can\'t send email right now. Please try again later.","code":"email_unavailable"}']);
  assert.equal((await api('/auth/confirm/code', { as: me, method: 'POST', json: {} })).status, 503);
});
test('the next request sends a new code at once', async () => {
  refuse = false;
  const before = mails;
  assert.equal((await api('/auth/magic-link/request', { method: 'POST', json: { email: 'nobody@example.com' } })).status, 200);
  assert.equal(mails, before + 1);
});
