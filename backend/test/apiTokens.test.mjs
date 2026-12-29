// Personal access tokens: what they may reach, however the address is written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, models, stop } from './helpers/app.mjs';
const { issueToken } = await import('../dist/apiTokens.js');
after(stop);
const token = async (me, scopes) => ({ token: (await issueToken(me.id, 't', scopes)).token });

test('account, admin, Telegram, token and vault routes are closed in any letter case', async () => {
  const me = await account({ is_admin: true });
  const pat = await token(me, ['files:read', 'files:write', 'share']);
  for (const p of ['/auth/me', '/admin/users', '/admin/stats', '/telegram/chats', '/tokens', '/vault']) {
    for (const path of [p, p.toUpperCase(), `${p}/`, p[0] + p[1].toUpperCase() + p.slice(2)]) {
      const r = await api(path, { as: pat });
      assert.equal(r.status, 403, path);
      assert.equal((await r.json()).code, 'token_forbidden', path);
    }
  }
  const slug = await drop(me);
  assert.equal((await api(`/MyDrops/${slug}/Passphrase`, { as: pat, method: 'PUT', json: { slot: null } })).status, 403);
  assert.equal((await api('/ADMIN/restart', { as: pat, method: 'POST' })).status, 403);
  assert.equal((await api('/tokens/me', { as: pat })).status, 200);
  assert.equal((await api('/Tokens/Me/', { as: pat })).status, 200);
});

test('scopes: reading, writing and links', async () => {
  const me = await account();
  const slug = await drop(me);
  const read = await token(me, ['files:read']), share = await token(me, ['files:read', 'share']);
  assert.equal((await api('/mydrops', { as: read })).status, 200);
  for (const path of [`/mydrops/${slug}`, `/MYDROPS/${slug}`]) assert.equal((await api(path, { as: read, method: 'DELETE' })).status, 403);
  assert.equal((await api(`/mydrops/${slug}/links`, { as: read, method: 'POST', json: {} })).status, 403);
  for (const path of [`/mydrops/${slug}/links`, `/MyDrops/${slug}/Links/`]) assert.equal((await api(path, { as: share, method: 'POST', json: {} })).status, 201, path);
  assert.equal((await api(`/mydrops/${slug}`, { as: share, method: 'DELETE' })).status, 403);
});

test('a token made after a password reset, before tokens carried a version, keeps working until the next reset', async () => {
  const { ApiToken, giveVersions } = await import('../dist/apiTokens.js');
  const reset = await account({ token_version: 2 }), never = await account();
  const made = await Promise.all([reset, never].map((me) => issueToken(me.id, 'cli', ['files:read'])));
  const revoked = await issueToken(reset.id, 'old', ['files:read']);
  const ids = [...made, revoked].map((t) => t.record.id);
  await ApiToken.updateMany({ _id: { $in: ids } }, { $unset: { token_version: 1 } }); // as the server stored them before
  await ApiToken.updateOne({ _id: revoked.record.id }, { $set: { revoked_at: new Date() } });
  const status = ({ token }) => api('/mydrops', { as: { token } }).then((r) => r.status);

  assert.equal(await giveVersions(), 2);
  assert.deepEqual(await Promise.all([...made, revoked].map(status)), [200, 200, 401]);
  // The next reset ends it, and another start of the server doesn't bring it back.
  await models.User.updateMany({ _id: { $in: [reset.id, never.id] } }, { $inc: { token_version: 1 } });
  assert.equal(await giveVersions(), 0);
  assert.deepEqual(await Promise.all(made.map(status)), [401, 401]);
});
