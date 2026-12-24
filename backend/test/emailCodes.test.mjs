import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, stop } from './helpers/app.mjs';
after(stop);

test('asking for a new code answers the same for unknown, confirmed and unconfirmed addresses', async () => {
  const confirmed = await account();
  const waiting = await account({ email_verified: false, email_proven_at: undefined });
  const answers = new Set();
  for (const email of ['nobody@example.com', confirmed.user.email, waiting.user.email]) {
    const r = await api('/auth/resend-verification', { method: 'POST', json: { email } });
    answers.add(`${r.status} ${await r.text()}`);
  }
  assert.equal(answers.size, 1, [...answers].join(' | '));
});
