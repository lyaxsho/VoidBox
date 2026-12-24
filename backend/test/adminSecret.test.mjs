import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, stop } from './helpers/app.mjs';
after(stop);

const secret = process.env.ADMIN_SECRET;
const verify = (s, from, as) => api('/admin/verify', { as, method: 'POST', json: { secret: s }, headers: { 'x-forwarded-for': from } });
const stats = (s, from, as) => api('/admin/stats', { as, headers: { 'x-admin-secret': s, 'x-forwarded-for': from } });

test('wrong secrets lock the address out, on every admin route, even for the right one', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await (i % 2 ? verify : stats)(`guess ${i}`, '203.0.113.1')).status, 403);
  for (const ask of [verify, stats]) {
    const r = await ask(secret, '203.0.113.1');
    assert.equal(r.status, 429);
    assert.ok(Number(r.headers.get('retry-after')) > 0);
    assert.equal((await ask(secret, '203.0.113.2')).status, 200);
  }
});
test('guesses from many addresses stop working too, and admin accounts are never locked out', async () => {
  for (let i = 0; i < 95; i++) await verify(`guess ${i}`, `198.51.100.${i}`);
  assert.equal((await verify(secret, '192.0.2.1')).status, 429);
  const admin = await account({ is_admin: true });
  assert.equal((await stats('', '203.0.113.1', admin)).status, 200);
});
test('the check asks the database whether the account is still an admin', async () => {
  const { models } = await import('./helpers/app.mjs');
  const admin = await account({ is_admin: true });
  await models.User.updateOne({ _id: admin.id }, { $set: { is_admin: false } });
  assert.equal((await verify('', '192.0.2.9', admin)).status, 403);
});
