// Operations no other test calls: what they answer, what they change, and that they stay with their owner.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import AdmZip from 'adm-zip';
import { TelegramClient } from 'telegram';
import { account, api, drop, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);
// Nothing here may reach Telegram.
mock.method(TelegramClient.prototype, 'connect', async () => { throw new Error('offline'); });

const me = await account(), other = await account(), admin = await account({ is_admin: true });
const send = (method, path, json, as = me) => api(path, { as, method, json });
/** The status, and the body when it is JSON. */
const answer = async (pending) => { const r = await pending; const text = await r.text(); return { status: r.status, body: text && /json/.test(r.headers.get('content-type')) ? JSON.parse(text) : text }; };
const status = async (pending) => (await answer(pending)).status;
const row = (slug) => raw('userfiles').find((f) => f.slug === slug);
const b64 = (n, fill = 1) => Buffer.alloc(n, fill).toString('base64');

test('every one of them asks who you are', async () => {
  const open = [['GET', '/playback'], ['GET', '/playback/x'], ['PUT', '/playback/x'], ['DELETE', '/playback/x'], ['GET', '/gallery'], ['GET', '/secure-pushes'], ['POST', '/secure-pushes/resume'],
    ['POST', '/flag'], ['POST', '/links/revoke'], ['POST', '/mydrops/dupes/lookup'], ['POST', '/mydrops/dupes/sizes'], ['POST', '/mydrops/trash/purge'], ['PATCH', '/mydrops/x/expiry'],
    ['PUT', '/mydrops/x/enc'], ['PUT', '/mydrops/x/passphrase'], ['PATCH', '/saved-searches/x'], ['DELETE', '/saved-searches/x'], ['GET', '/folders/x/zip'], ['POST', '/telegram/sync'],
    ['GET', '/telegram/files'], ['POST', '/telegram/import'], ['POST', '/auth/link-telegram/qr'], ['DELETE', '/auth/link-telegram'], ['PATCH', '/auth/secure-upload']];
  for (const [method, path] of open) assert.equal(await status(api(path, { method, ...(method !== 'GET' && { json: {} }) })), 401, `${method} ${path}`);
  for (const [method, path] of [['GET', '/admin/notifications'], ['POST', '/admin/notifications'], ['PATCH', '/admin/notifications/x'], ['DELETE', '/admin/notifications/x'], ['GET', '/queue-stats']]) {
    assert.equal(await status(api(path, { as: me, method, ...(method !== 'GET' && { json: {} }) })), 403, `${method} ${path}`);
  }
});

test('announcements: an admin makes, lists, changes and deletes them', async () => {
  assert.equal(await status(send('POST', '/admin/notifications', { title: 'Only a title' }, admin)), 400);
  const made = await answer(send('POST', '/admin/notifications', { title: 'Hello', content: 'World' }, admin));
  assert.equal(made.status, 200); assert.equal(made.body.active, true);
  const path = `/admin/notifications/${made.body._id}`;
  const list = await answer(api('/admin/notifications?limit=1', { as: admin }));
  assert.equal(list.body.total, 1); assert.equal(list.body.notifications[0].title, 'Hello');
  for (const bad of [{}, { active: 'yes' }, { title: ' ' }, { content: 5 }]) assert.equal(await status(send('PATCH', path, bad, admin)), 400, JSON.stringify(bad));
  const changed = await answer(send('PATCH', path, { active: false, title: 'Bye' }, admin));
  assert.equal(changed.body.active, false); assert.equal(changed.body.title, 'Bye'); assert.equal(changed.body.content, 'World');
  assert.deepEqual((await answer(api('/notifications/active'))).body, []);
  assert.equal(await status(send('DELETE', path, undefined, admin)), 200);
  assert.equal(await status(send('DELETE', path, undefined, admin)), 404);
  assert.equal(await status(send('PATCH', path, { active: true }, admin)), 404);
});
test('an admin sees the upload queue', async () => {
  const { status: code, body } = await answer(api('/queue-stats', { as: admin }));
  assert.equal(code, 200); assert.equal(body.queue.waiting, 0); assert.ok(body.memory.totalMB > 0);
});

test('watching goes on where it stopped, for this person only', async () => {
  const slug = await drop(me, { name: 'film.mp4', mimetype: 'video/mp4' }), path = `/playback/${slug}`;
  assert.deepEqual((await answer(api(path, { as: me }))).body, { position: 0, duration: 0, finished: false });
  assert.equal(await status(send('PUT', path, { position: 'x' })), 204, 'nothing to keep');
  assert.equal(await status(send('PUT', path, { position: 60, duration: 600 }, other)), 404);
  assert.deepEqual((await answer(send('PUT', path, { position: 60, duration: 600 }))).body, { position: 60, duration: 600, finished: false });
  const list = async (as = me) => (await answer(api('/playback', { as }))).body;
  assert.deepEqual((await list()).continue.map((f) => [f.slug, f.position]), [[slug, 60]]);
  assert.deepEqual(await list(other), { continue: [], positions: {} });
  assert.equal(await status(send('DELETE', path)), 204);
  assert.deepEqual((await list()).continue, []); assert.equal((await list()).positions[slug].p, 60, 'the place itself is kept');
  assert.equal((await answer(send('PUT', path, { position: 599, duration: 600 }))).body.finished, true);
});
test('the gallery pages through photos and videos, newest first', async () => {
  const as = await account(), day = (n) => new Date(Date.UTC(2026, 0, n));
  for (const [name, mimetype, n] of [['a.jpg', 'image/jpeg', 1], ['b.mp4', 'video/mp4', 2], ['c.png', 'image/png', 3], ['d.txt', 'text/plain', 4]]) await drop(as, { name, mimetype, row: { created_at: day(n), media: { err: true } } });
  const get = async (query) => (await answer(api(`/gallery?${query}`, { as }))).body;
  const first = await get('limit=2');
  assert.deepEqual(first.items.map((f) => f.name), ['c.png', 'b.mp4']); assert.deepEqual(first.months, [{ month: '2026-01', count: 3 }]);
  const second = await get(`limit=2&cursor=${encodeURIComponent(first.next_cursor)}`);
  assert.deepEqual(second.items.map((f) => f.name), ['a.jpg']); assert.equal(second.next_cursor, null);
  assert.deepEqual((await get('kind=videos')).items.map((f) => f.name), ['b.mp4']);
  assert.equal(await status(api('/gallery?cursor=nonsense', { as })), 400);
});

test('duplicates are found by size and hash among your own files', async () => {
  const sha256 = 'ab'.repeat(32), bytes = Buffer.alloc(77);
  const slug = await drop(me, { bytes, file: { sha256 }, row: { sha256 } });
  assert.deepEqual((await answer(send('POST', '/mydrops/dupes/sizes', { sizes: [77, 78, -1, 'x'] }))).body, { sizes: [77] });
  assert.deepEqual((await answer(send('POST', '/mydrops/dupes/sizes', { sizes: [77] }, other))).body, { sizes: [] });
  assert.equal(await status(send('POST', '/mydrops/dupes/sizes', { sizes: 77 })), 400);
  assert.equal((await answer(send('POST', '/mydrops/dupes/lookup', { sha256: sha256.toUpperCase(), size: 77 }))).body.drop.slug, slug);
  assert.equal((await answer(send('POST', '/mydrops/dupes/lookup', { sha256, size: 77 }, other))).body.drop, null);
  assert.equal(await status(send('POST', '/mydrops/dupes/lookup', { sha256: 'short', size: 77 })), 400);
});
test('a saved search is renamed and deleted by its owner', async () => {
  const make = async (name) => (await answer(send('POST', '/saved-searches', { name, query: {} }))).body.search.id;
  const id = await make('Big files'); await make('Taken');
  assert.equal((await answer(send('PATCH', `/saved-searches/${id}`, { name: 'Huge files' }))).body.search.name, 'Huge files');
  assert.equal(await status(send('PATCH', `/saved-searches/${id}`, { name: 'taken' })), 409);
  assert.equal(await status(send('PATCH', `/saved-searches/${id}`, {})), 400);
  assert.equal(await status(send('PATCH', `/saved-searches/${id}`, { name: 'Mine now' }, other)), 404);
  assert.equal(await status(send('DELETE', `/saved-searches/${id}`, undefined, other)), 404);
  assert.equal(await status(send('DELETE', `/saved-searches/${id}`)), 204);
  assert.equal(await status(send('DELETE', `/saved-searches/${id}`)), 404);
});

test('a drop\'s end can be moved or taken away', async () => {
  const slug = await drop(me), path = `/mydrops/${slug}/expiry`, at = new Date(Date.now() + 86400_000).toISOString();
  assert.equal((await answer(send('PATCH', path, { expiry_at: at }))).body.expiry_at, at);
  for (const expiry_at of ['2020-01-01', 'soon', undefined, 5]) assert.equal(await status(send('PATCH', path, { expiry_at })), 400, String(expiry_at));
  assert.equal(await status(send('PATCH', path, { expiry_at: null }, other)), 404);
  assert.equal((await answer(send('PATCH', path, { expiry_at: null }))).body.expiry_at, null);
});
test('emptying Trash deletes what is in it, and only yours', async () => {
  const [gone, kept, theirs] = [await drop(me), await drop(me), await drop(other)];
  for (const [slug, as] of [[gone, me], [theirs, other]]) assert.equal(await status(send('POST', '/mydrops/trash', { slugs: [slug], operation: randomUUID() }, as)), 200);
  assert.equal(await status(send('POST', '/mydrops/trash/purge', {})), 400);
  assert.deepEqual((await answer(send('POST', '/mydrops/trash/purge', { slugs: [gone, kept, theirs] }))).body, { deleted: 1, folders: 0 });
  for (let i = 0; i < 100 && row(gone); i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(row(gone), undefined); assert.ok(row(kept)); assert.ok(row(theirs));
  assert.equal((await answer(send('POST', '/mydrops/trash/purge', { all: true }))).body.deleted, 0);
});
test('many links are turned off at once, only your own', async () => {
  const link = async (as) => (await answer(send('POST', `/mydrops/${await drop(as)}/links`, {}, as))).body;
  const [a, b, theirs] = [await link(me), await link(me), await link(other)];
  assert.equal(await status(send('POST', '/links/revoke', { ids: [] })), 400);
  assert.deepEqual((await answer(send('POST', '/links/revoke', { ids: [a.id, b.id, theirs.id, 5] }))).body, { revoked: 2 });
  assert.equal(await status(api(`/s/${a.token}`)), 410); assert.equal(await status(api(`/s/${theirs.token}`)), 200);
});
test('a folder comes as one ZIP, for its owner', async () => {
  const { body } = await answer(send('POST', '/folders', { name: 'Trip' })), id = body.folder?.id ?? body.folder?._id ?? body.id;
  await drop(me, { name: 'note.txt', bytes: Buffer.from('in the folder'), row: { folder_id: id } });
  assert.equal(await status(api(`/folders/${id}/zip`, { as: other })), 404);
  const r = await api(`/folders/${id}/zip`, { as: me });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/zip');
  const files = new AdmZip(Buffer.from(await r.arrayBuffer())).getEntries().filter((e) => !e.isDirectory);
  assert.deepEqual(files.map((e) => [e.name, e.getData().toString()]), [['note.txt', 'in the folder']]);
});

test('sealed details and a passphrase go only on your own encrypted file', async () => {
  const { ENC_MIME } = await import('../dist/vault.js');
  const slug = await drop(me, { mimetype: ENC_MIME }), plain = await drop(me);
  const enc = { head: Buffer.concat([Buffer.from('VBX1'), Buffer.alloc(72, 2)]).toString('base64'), box: b64(40) };
  assert.equal(await status(send('PUT', `/mydrops/${slug}/enc`, { head: b64(76), box: b64(40) })), 400);
  assert.equal(await status(send('PUT', `/mydrops/${slug}/enc`, enc, other)), 404);
  assert.equal(await status(send('PUT', `/mydrops/${plain}/enc`, enc)), 404);
  assert.equal(await status(send('PUT', `/mydrops/${slug}/enc`, enc)), 200); assert.deepEqual(row(slug).enc, enc);
  // The head is the key of the bytes: another one would make the file unreadable.
  assert.equal(await status(send('PUT', `/mydrops/${slug}/enc`, { ...enc, head: Buffer.concat([Buffer.from('VBX1'), Buffer.alloc(72, 3)]).toString('base64') })), 404);
  const slot = { v: 1, salt: b64(16), box: b64(72), m: 65536, t: 3 };
  assert.equal(await status(send('PUT', `/mydrops/${slug}/passphrase`, { slot: { ...slot, t: 99 } })), 400);
  assert.equal(await status(send('PUT', `/mydrops/${slug}/passphrase`, { slot }, other)), 404);
  assert.deepEqual((await answer(send('PUT', `/mydrops/${slug}/passphrase`, { slot }))).body, { has_passphrase: true });
  assert.deepEqual((await answer(send('PUT', `/mydrops/${slug}/passphrase`, { slot: null }))).body, { has_passphrase: false });
  await models.UserFile.updateOne({ slug }, { $set: { enc_thumb: b64(50, 7) } });
  const thumb = await api(`/enc-thumb/${slug}`, { as: me });
  assert.equal(thumb.status, 200); assert.ok(Buffer.from(await thumb.arrayBuffer()).equals(Buffer.alloc(50, 7)));
  assert.equal(await status(api(`/enc-thumb/${slug}`, { as: other })), 404); assert.equal(await status(api(`/enc-thumb/${plain}`, { as: me })), 404);
});

test('progress of unknown transfers is empty, not an error', async () => {
  assert.deepEqual((await answer(api('/upload-progress/nothing'))).body, { totalBytes: 0, processedBytes: 0, totalChunks: 0, processedChunks: 0, done: false });
  assert.deepEqual((await answer(api('/download-progress?ids=a,b'))).body, {});
});
test('reporting a file needs a reason and a file that exists', async () => {
  const slug = await drop(other);
  assert.equal(await status(send('POST', '/flag', { slug })), 400);
  assert.equal(await status(send('POST', '/flag', { slug: 'missing', reason: 'spam' })), 404);
  assert.equal(await status(send('POST', '/flag', { slug: { $ne: null }, reason: 'spam' })), 400, 'a query is not a slug');
  assert.equal(await status(send('POST', '/flag', { slug, reason: 'spam' })), 200);
  assert.equal(raw('abuseflags').length, 1);
});

test('Telegram: without a linked account each operation says so and changes nothing', async () => {
  assert.equal(await status(send('POST', '/auth/sendCode', {})), 400);
  assert.equal(await status(send('POST', '/auth/link-telegram/qr', {})), 502, 'Telegram is offline here');
  assert.equal(await status(send('PATCH', '/auth/secure-upload', { enabled: 'yes' })), 400);
  assert.equal((await answer(send('PATCH', '/auth/secure-upload', { enabled: true }))).body.code, 'telegram_link_required');
  assert.equal(await status(send('PATCH', '/auth/secure-upload', { enabled: false })), 200);
  for (const pending of [send('POST', '/telegram/sync', { manual: true }), api('/telegram/files?chat=me', { as: me }), send('POST', '/telegram/import', { chat: 'me', ids: [1] })]) {
    const r = await answer(pending); assert.equal(r.status, 409); assert.equal(r.body.code, 'telegram_not_linked');
  }
  assert.equal(await status(send('POST', '/telegram/import', { chat: 'me', ids: [0] })), 400);
  assert.deepEqual((await answer(api('/secure-pushes', { as: me }))).body, { paused: null, count: 0, bytes: 0, keep_until: null });
  assert.equal((await answer(send('POST', '/secure-pushes/resume', {}))).body.paused, null);
});
test('unlinking Telegram forgets its login and turns Secure Upload off', async () => {
  const as = await account({ telegram_id: 7, telegram_session: 'secret', channel_id: 9, secure_upload_enabled: true });
  const r = await answer(send('DELETE', '/auth/link-telegram', undefined, as));
  assert.equal(r.status, 200); assert.ok(r.body.token);
  const user = raw('users').find((u) => u._id === as.id);
  assert.equal(user.telegram_session, undefined); assert.equal(user.telegram_id, undefined); assert.equal(user.channel_id, undefined); assert.equal(user.secure_upload_enabled, false);
});
