// One request that stars or moves many files.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const me = await account(), other = await account(), SEALED = 'application/vnd.voidbox.encrypted';
const send = async (path, json, as = me) => { const r = await api(path, { as, method: 'POST', json }); return { status: r.status, ...(await r.json()) }; };
const update = (json, as = me) => send('/mydrops/update', json, as);
const folder = async (name, as = me) => (await send('/folders', { name }, as)).folder.id;
const row = (slug) => raw('userfiles').find((f) => f.slug === slug);

test('stars and moves many files at once', async () => {
  const id = await folder('Here'), slugs = [];
  for (let i = 0; i < 5; i++) slugs.push(await drop(me));
  let r = await update({ slugs, starred: true });
  assert.equal(r.status, 200); assert.deepEqual(r.updated.sort(), [...slugs].sort()); assert.ok(slugs.every((s) => row(s).starred));
  r = await update({ slugs: slugs.slice(0, 3), folder_id: id });
  assert.deepEqual(slugs.map((s) => row(s).folder_id ?? null), [id, id, id, null, null]);
  assert.ok(row(slugs[0]).folder_at); assert.equal(row(slugs[4]).folder_at, undefined);
  const at = +row(slugs[0]).folder_at;
  await update({ slugs, folder_id: id }); assert.equal(+row(slugs[0]).folder_at, at, 'already there: not a move');
  await update({ slugs, folder_id: null, starred: false }); assert.ok(slugs.every((s) => row(s).folder_id === null && !row(s).starred));
});
test('leaves other people\'s files and Trash alone', async () => {
  const id = await folder('Mine'), theirs = await drop(other), gone = await drop(me, { row: { trashed_at: new Date() } }), ok = await drop(me);
  const r = await update({ slugs: [theirs, gone, ok, 'no-such-file'], folder_id: id, starred: true });
  assert.deepEqual(r.updated, [ok]);
  for (const s of [theirs, gone]) { assert.equal(row(s).folder_id ?? null, null); assert.ok(!row(s).starred); }
});
test('never into somebody else\'s folder, or one that is gone', async () => {
  const slug = await drop(me), theirs = await folder('Theirs', other);
  for (const folder_id of [theirs, 'fld_gone', 5, { $ne: null }]) { const r = await update({ slugs: [slug], folder_id, starred: true }); assert.equal(r.status, 400); assert.equal(r.code, 'folder_gone'); }
  assert.equal(row(slug).folder_id ?? null, null); assert.ok(!row(slug).starred, 'refused as a whole');
});
test('a readable file never lands in an encrypted folder', async () => {
  const id = await folder('Secret'); raw('folders').find((f) => f._id === id).encrypted = true;
  const plain = await drop(me), sealed = await drop(me, { row: { mimetype: SEALED } });
  let r = await update({ slugs: [sealed, plain], folder_id: id });
  assert.equal(r.status, 400); assert.equal(r.code, 'vault_folder'); assert.equal(row(sealed).folder_id ?? null, null);
  r = await update({ slugs: [sealed], folder_id: id }); assert.equal(r.status, 200); assert.equal(row(sealed).folder_id, id);
});
test('odd requests are refused', async () => {
  const slug = await drop(me);
  for (const bad of [{}, { slugs: [] }, { slugs: 'x', starred: true }, { slugs: [{ $ne: null }], starred: true }, { slugs: [slug] }, { slugs: [slug], starred: 'yes' }, { slugs: Array(2001).fill('x'), starred: true }]) assert.equal((await update(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.equal((await api('/mydrops/update', { method: 'POST', json: { slugs: [slug], starred: true } })).status, 401);
  assert.ok(!row(slug).starred);
});
