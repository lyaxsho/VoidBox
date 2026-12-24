// What the pages learn from the server about confirming who they are, and about what is not shown yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, load, requests } from './helpers/browser.mjs';

localStorage.setItem('voidbox_token', 'token-a');
const { api } = await load({ api: 'lib/api' });
const refused = (status: number, body: object) => new Response(JSON.stringify(body), { status });

test('a refused token says that it needs a confirmation, and a wrong password does not end the login', async () => {
  answer({ 'POST /tokens': refused(403, { error: 'Confirm it’s you first.', code: 'confirm_needed' }), 'POST /auth/confirm': refused(422, { error: 'That isn’t your password.', code: 'wrong_password' }) });
  await assert.rejects(api.createToken({ name: 'x', scopes: [] }), (e: any) => e.data.code === 'confirm_needed');
  await assert.rejects(api.confirmIdentity({ password: 'no' }), (e: any) => e.status === 422 && /isn’t your password/.test(e.message));
  assert.equal(localStorage.getItem('voidbox_token'), 'token-a');
  assert.deepEqual(JSON.parse(String(requests[1].body)), { password: 'no' });
});
test('shared drops come with whether the address still has to be confirmed', async () => {
  answer({ 'GET /shared-with-me': { files: [], confirm_email: true } });
  assert.deepEqual(await api.fetchSharedWithMe(), { files: [], confirm_email: true });
  answer({ 'GET /shared-with-me': { files: [{ slug: 's' }] } });
  assert.deepEqual(await api.fetchSharedWithMe(), { files: [{ slug: 's' }], confirm_email: undefined });
});
