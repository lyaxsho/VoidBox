// A folder's last change: the newest file added to it or moved into it.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const me = await account(), other = await account();
const send = async (method, path, json, as = me) => { const r = await api(path, { as, method, json }); return { status: r.status, ...(await r.json()) }; };
const folder = async (name) => (await send('POST', '/folders', { name })).folder.id;
const changed = async (id) => { const f = (await send('GET', '/folders')).folders.find((x) => x.id === id).changed_at; return f && new Date(f).getTime(); };
const put = (folder_id, day, more = {}) => drop(me, { row: { folder_id, created_at: new Date(Date.UTC(2026, 0, day)), ...more.row }, file: more.file });
const row = (slug) => raw('userfiles').find((f) => f.slug === slug);

test('the newest file counts; an empty folder has no date', async () => {
  const id = await folder('Added');
  assert.equal(await changed(id), null);
  await put(id, 5); await put(id, 9); await put(id, 7);
  assert.equal(await changed(id), Date.UTC(2026, 0, 9));
});
test('trashed and expired files do not count', async () => {
  const id = await folder('Gone');
  await put(id, 2); await put(id, 20, { row: { trashed_at: new Date() } }); await put(id, 21, { file: { expiry_at: new Date(Date.now() - 1000) } });
  assert.equal(await changed(id), Date.UTC(2026, 0, 2));
});
test('moving an old file in counts as a change; saving it where it is does not', async () => {
  const from = await folder('From'), to = await folder('To'), slug = await put(from, 3), before = Date.now();
  await send('PATCH', `/mydrops/${slug}`, { folder_id: from });
  assert.equal(row(slug).folder_at, undefined); assert.equal(await changed(from), Date.UTC(2026, 0, 3));
  await send('PATCH', `/mydrops/${slug}`, { folder_id: to });
  assert.ok(await changed(to) >= before); assert.equal(await changed(from), null);
  const at = +row(slug).folder_at;
  await send('PATCH', `/mydrops/${slug}`, { starred: true, name: 'b.txt' });
  assert.equal(+row(slug).folder_at, at, 'a rename or a star is not a move');
});
test('nobody else can move it, or see the date', async () => {
  const id = await folder('Mine'), slug = await put(id, 4);
  assert.equal((await send('PATCH', `/mydrops/${slug}`, { folder_id: null }, other)).status, 404);
  assert.equal(row(slug).folder_id, id); assert.equal(row(slug).folder_at, undefined);
  assert.deepEqual((await send('GET', '/folders', undefined, other)).folders, []);
});
