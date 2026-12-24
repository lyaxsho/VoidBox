import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

test('the admin lists hold named fields only, never credentials, notes or pictures', async () => {
  const admin = await account({ is_admin: true });
  const user = await account({ password_hash: 'h', telegram_session: 's', telegram_id: 7 });
  await drop(user, { row: { notes: 'private note', thumbnail: 'data:image/png;base64,AAAA' } });
  // Whatever is stored, now or by a later version.
  Object.assign(raw('users').find((u) => u._id === user.id), { password_reset_hash: 'x', magic_link_token: 'y', some_new_secret: 'z' });
  const users = (await (await api('/admin/users', { as: admin })).json()).users;
  const u = users.find((x) => x._id === user.id);
  assert.deepEqual(Object.keys(u).sort(), ['_id', 'created_at', 'email', 'email_verified', 'file_count', 'first_name', 'is_admin', 'secure_upload_enabled', 'telegram_id', 'total_size']);
  assert.equal(u.file_count, 1);
  const [f] = (await (await api('/admin/files', { as: admin })).json()).files;
  assert.deepEqual(Object.keys(f).sort(), ['_id', 'created_at', 'mimetype', 'name', 'size', 'slug', 'storage_mode', 'type', 'user_email', 'user_id']);
});
