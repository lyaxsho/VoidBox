import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import axios from 'axios';

process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.TELEGRAM_CHANNEL_ID = '-1001';
const { account, api, drop, models, stop } = await import('./helpers/app.mjs');
const { raw } = await import('./helpers/memoryDb.mjs');
const { ShareLink } = await import('../dist/shareLinks.js');
const { Vault } = await import('../dist/vault.js');
const { issueToken } = await import('../dist/apiTokens.js');
const { sweepTrash } = await import('../dist/trash.js');
after(stop);

/** The bot's Telegram: which messages it was told to delete, and whether it does. */
const telegram = { down: false, deleted: [] };
axios.defaults.adapter = async (config) => {
  const body = JSON.parse(config.data ?? '{}');
  if (telegram.down) throw new Error('Telegram is down');
  if (/deleteMessage$/.test(config.url)) telegram.deleted.push(Number(body.message_id));
  return { data: { ok: true, result: true }, status: 200, statusText: 'OK', headers: {}, config };
};
const inParts = async (owner, ids, more = {}) => {
  const slug = await drop(owner, { file: { access: 'link', is_chunked: true, total_chunks: ids.length, ...more } });
  await models.FileChunk.insertMany(ids.map((id, i) => ({ file_slug: slug, chunk_index: i, telegram_file_id: `f${id}`, telegram_message_id: String(id), size: 1 })));
  return slug;
};
const link = (owner, slug) => ShareLink.create({ _id: `l_${slug}`, token: slug.replace(/\W/g, '').padEnd(32, '0').slice(0, 32), slug, user_id: owner.id });
const left = (slug) => ['files', 'userfiles', 'filechunks', 'sharelinks'].filter((c) => raw(c).some((d) => (d.slug ?? d.file_slug) === slug));
const rowId = (slug) => raw('userfiles').find((f) => f.slug === slug)._id;
const admin = await account({ is_admin: true });
const del = (path) => api(path, { as: admin, method: 'DELETE' });

test('deleting a drop closes it at once and removes its parts, links and rows, trying again when Telegram fails', async () => {
  const user = await account();
  const slug = await inParts(user, [11, 12]);
  await link(user, slug);
  telegram.down = true;
  assert.equal((await del(`/admin/files/${rowId(slug)}`)).status, 200);
  for (const as of [undefined, user]) assert.notEqual((await api(`/download/${slug}`, { as })).status, 200);
  await sweepTrash();
  assert.deepEqual(left(slug), ['files', 'userfiles', 'filechunks']);
  telegram.down = false;
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 16 * 60_000 });
  await sweepTrash();
  mock.timers.reset();
  assert.deepEqual(telegram.deleted.sort(), [11, 12]);
  assert.deepEqual(left(slug), []);
});
test('bytes another drop still uses stay', async () => {
  const a = await account(), b = await account();
  const one = await inParts(a, [21], { storage_ref: 'ref-1' });
  const two = await inParts(b, [21], { storage_ref: 'ref-1' });
  telegram.deleted.length = 0;
  await del(`/admin/files/${rowId(one)}`);
  await sweepTrash();
  assert.deepEqual(left(one), []);
  assert.deepEqual(left(two), ['files', 'userfiles', 'filechunks']);
  assert.deepEqual(telegram.deleted, []);
});
test('deleting an account removes everything it had, and nothing of others', async () => {
  const user = await account({ password_hash: 'h', telegram_id: 5, is_admin: false }), other = await account();
  const email = user.user.email;
  const slug = await inParts(user, [31]);
  const kept = await inParts(other, [32]);
  const stored = raw('files').find((f) => f.slug === slug).temp_file_path;
  await link(user, slug); await link(other, kept);
  await Vault.create({ _id: user.id, slot: { v: 1, salt: 's', m: 19456, t: 2, box: 'b' }, recovery: { box: 'r' } }).catch(() => raw('vaults').push({ _id: user.id }));
  const { token } = await issueToken(user.id, 'cli', ['files:read']);
  telegram.deleted.length = 0;
  telegram.down = true;

  assert.equal((await del(`/admin/users/${user.id}`)).status, 200);
  await sweepTrash();
  // Telegram is down: the drop waits, but the account is already over and shows nowhere.
  const row = raw('users').find((u) => u._id === user.id);
  assert.deepEqual(Object.keys(row).filter((k) => !['_id', '__v', 'created_at', 'deleted_at', 'channel_ids'].includes(k)), []);
  assert.equal((await api('/auth/me', { as: user })).status, 401);
  assert.ok(!(await (await api('/admin/users', { as: admin })).json()).users.some((u) => u._id === user.id));
  assert.equal((await (await api('/auth/check-email', { method: 'POST', json: { email } })).json()).exists, false);
  assert.equal(raw('apitokens').filter((t) => t.user_id === user.id).length, 0, token.slice(0, 4));
  assert.equal(raw('vaults').filter((v) => v._id === user.id).length, 0);

  telegram.down = false;
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 16 * 60_000 });
  await sweepTrash();
  mock.timers.reset();
  assert.deepEqual(telegram.deleted, [31]);
  assert.deepEqual(left(slug), []);
  assert.equal(fs.existsSync(stored), false);
  assert.equal(raw('users').some((u) => u._id === user.id), false);
  assert.deepEqual(left(kept), ['files', 'userfiles', 'filechunks', 'sharelinks']);
});
test('an unknown id is a 404', async () => {
  assert.equal((await del('/admin/users/nobody')).status, 404);
  assert.equal((await del('/admin/files/64b000000000000000000000')).status, 404);
});
