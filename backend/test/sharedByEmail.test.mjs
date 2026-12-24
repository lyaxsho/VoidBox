import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const setup = async (fields) => {
  const owner = await account();
  const guest = await account(fields);
  const slug = await drop(owner, { file: { shared_with: [guest.user.email] } });
  const opens = async () => (await api(`/download/${slug}`, { as: guest })).status === 200;
  const listed = async () => (await (await api('/shared-with-me', { as: guest })).json()).files.map((f) => f.slug);
  return { owner, guest, slug, opens, listed };
};

test('a drop shared by email opens for an account that confirmed the address', async () => {
  const s = await setup();
  assert.equal(await s.opens(), true);
  assert.deepEqual(await s.listed(), [s.slug]);
});
test('not for an account nobody confirmed, whatever its sign-in says', async () => {
  for (const fields of [{ email_verified: false, email_proven_at: undefined }, { email_verified: true, email_proven_at: undefined }]) {
    const s = await setup(fields);
    assert.equal(await s.opens(), false);
    assert.deepEqual(await s.listed(), []);
  }
});
test('the address in an old sign-in does not count once the account changed or is gone', async () => {
  const s = await setup();
  await models.User.updateOne({ _id: s.guest.id }, { $set: { email: 'moved@example.com' } });
  assert.equal(await s.opens(), false);
  await models.User.deleteOne({ _id: s.guest.id });
  assert.equal(await s.opens(), false);
});
test('an account from before codes existed keeps its shared drops, also after asking for a code', async () => {
  const s = await setup({ email_proven_at: undefined });
  await models.User.updateOne({ _id: s.guest.id }, { $unset: { email_code_attempts: 1 } });
  assert.equal(await s.opens(), true);
  await api('/auth/magic-link/request', { method: 'POST', json: { email: s.guest.user.email } });
  assert.ok(raw('users').find((u) => u._id === s.guest.id).email_code_hash);
  assert.equal(await s.opens(), true);
});
test('a sign-in with an emailed code opens the shared drops of an unconfirmed account', async () => {
  const s = await setup({ email_proven_at: undefined });
  const said = []; const log = console.log; console.log = (...a) => said.push(a.join(' '));
  await api('/auth/magic-link/request', { method: 'POST', json: { email: s.guest.user.email } });
  await new Promise((r) => setTimeout(r, 50));
  console.log = log;
  const code = /: (\d{6})/.exec(said.join('\n'))[1];
  assert.equal(await s.opens(), false);
  assert.equal((await api('/auth/email-code/verify', { method: 'POST', json: { email: s.guest.user.email, code } })).status, 200);
  assert.equal(await s.opens(), true);
});
