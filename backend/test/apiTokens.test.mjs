// Personal access tokens: what they may reach, however the address is written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, stop } from './helpers/app.mjs';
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
