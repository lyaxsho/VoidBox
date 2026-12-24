// What clean-up removes from a person's Telegram channel, and what it must leave alone.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { channels, down, post, session } from './helpers/telegram.mjs';
import { account, drop, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
import { cleanupExpiredFiles } from '../dist/cron.js';
import { deleteUserDrop } from '../dist/routes.js';
import { ShareLink } from '../dist/shareLinks.js';
after(stop);

const past = (ms = 60_000) => new Date(Date.now() - ms);
const left = (slug) => raw('files').concat(raw('userfiles')).some((f) => f.slug === slug);
const secure = (owner, message, file = {}) => drop(owner, {
  file: { storage_mode: 'secure', temp_file_path: undefined, telegram_message_id: String(message.id), telegram_file_id: message.doc, expiry_at: past(), ...file },
  row: { storage_mode: 'secure' },
});

test('an expired file in an unknown channel goes from the channel that holds it, and nothing else does', async () => {
  const me = await account({ telegram_session: session, channel_id: 10, channel_ids: [10, 11] });
  post(10, 5, { name: 'something else' });
  const slug = await secure(me, post(11, 5));
  await ShareLink.create({ _id: 'l1', token: 't'.repeat(32), slug, user_id: me.id });
  await cleanupExpiredFiles();
  assert.ok(channels.get(10).has(5)); assert.ok(!channels.get(11).has(5));
  assert.ok(!left(slug)); assert.ok(!raw('sharelinks').some((l) => l.slug === slug));
});
test('a message that holds another file is left alone, in a known channel too', async () => {
  const me = await account({ telegram_session: session, channel_id: 20 });
  post(20, 5); post(20, 6);
  const one = await secure(me, { id: 5, doc: '1' }), two = await secure(me, { id: 6, doc: '1' }, { channel_id: 20 });
  await cleanupExpiredFiles();
  assert.equal(channels.get(20).size, 2);
  assert.ok(!left(one) && !left(two));
});
test('old rows without a stored file id go by the label in the caption', async () => {
  const me = await account({ telegram_session: session, channel_id: 30 });
  const slug = await secure(me, { id: 5, doc: '' });
  const label = (s) => `vb1|s=${s}|p=0/1|sz=1|h=|fs=1|fh=`;
  post(30, 5, { caption: label('someone-elses-one') });
  await deleteUserDrop(slug, { id: me.id });
  assert.ok(channels.get(30).has(5));
  const mine = await secure(me, { id: 6, doc: '' });
  post(30, 6, { caption: label(mine) });
  await deleteUserDrop(mine, { id: me.id });
  assert.ok(!channels.get(30).has(6));
});
test('a channel that can\'t be read is tried again, for a day', async () => {
  const me = await account({ telegram_session: session, channel_id: 40, channel_ids: [40, 41] });
  const m = post(41, 5);
  const slug = await secure(me, m), old = await secure(me, post(41, 6), { expiry_at: past(25 * 3600_000) });
  down.add(41);
  await cleanupExpiredFiles();
  assert.ok(left(slug)); assert.ok(!left(old));
  down.clear();
  await cleanupExpiredFiles();
  assert.ok(!left(slug)); assert.ok(!channels.get(41).has(5));
});
test('every part of a large file goes, and only those', async () => {
  const me = await account({ telegram_session: session, channel_id: 50 });
  const parts = [post(50, 1), post(50, 2), post(50, 3)];
  post(50, 4);
  const slug = await secure(me, { id: '', doc: '' }, { is_chunked: true, channel_id: 50 });
  await models.FileChunk.insertMany(parts.map((p, i) => ({ file_slug: slug, chunk_index: i, telegram_file_id: p.doc, telegram_message_id: String(p.id), size: 1 })));
  await cleanupExpiredFiles();
  assert.deepEqual([...channels.get(50).keys()], [4]);
  assert.ok(!raw('filechunks').some((c) => c.file_slug === slug));
});
