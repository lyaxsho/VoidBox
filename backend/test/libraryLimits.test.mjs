// Requests that are small to send but could mean a lot of work.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { account, api, drop, models, stop } from './helpers/app.mjs';
import { calls, raw } from './helpers/memoryDb.mjs';
import * as limits from '../dist/limits.js';
const { FOLDERS } = limits;
after(stop);

const post = (path, as, json) => api(path, { as, method: 'POST', json });
const folder = async (as, name, parent_id = null) => (await (await post('/folders', as, { name, parent_id })).json()).folder.id;

test('a folder upload counts every folder on the way, before making any', async () => {
  const me = await account();
  const tree = (dirs) => post('/folders/tree', me, { parent_id: null, root: 'Up', dirs, mode: 'merge' });
  const deep = await tree(['a/'.repeat(FOLDERS.depth + 1) + 'b']);
  assert.equal(deep.status, 413);
  assert.equal(raw('folders').length, 0);
  const many = Array.from({ length: 700 }, (_, i) => Array.from({ length: 20 }, (_, d) => `${i}.${d}`).join('/'));
  assert.ok(JSON.stringify(many).length < 100_000);
  assert.equal((await tree(many)).status, 413);
  assert.equal(raw('folders').length, 0);
  const ok = await tree(['Day 1/Raw', 'Day 1', 'Day 2\\Edit']);
  assert.equal(ok.status, 201);
  assert.deepEqual(Object.keys((await ok.json()).map).sort(), ['', 'Day 1', 'Day 1/Raw', 'Day 2', 'Day 2/Edit']);
});
test('a ZIP of many folders reads the library once', async () => {
  const me = await account();
  const ids = []; for (let i = 0; i < 12; i++) ids.push(await folder(me, `F${i}`));
  const inner = await folder(me, 'Inner', ids[0]);
  await drop(me, { name: 'x.txt', row: { folder_id: inner } });
  await drop(me, { name: 'y.txt', row: { folder_id: ids[1] } });
  calls.length = 0;
  const r = await post('/zip', me, { slugs: [], folders: ids });
  assert.equal(r.status, 201);
  const t = await r.json();
  assert.equal(t.files, 2);
  assert.ok(calls.length < 12, `${calls.length} database calls`);
  const zip = await api(`/zip/${t.id}`, { as: me });
  const bytes = Buffer.from(await zip.arrayBuffer()).toString('latin1');
  for (const p of ['F0/Inner/x.txt', 'F1/y.txt', 'F2/']) assert.ok(bytes.includes(p), p);
});
test('one account keeps few ZIP lists, and never pushes out another account\'s', async () => {
  const a = await account(), b = await account();
  const sa = await drop(a), sb = await drop(b);
  const first = await (await post('/zip', b, { slugs: [sb], folders: [] })).json();
  const mine = []; for (let i = 0; i < 8; i++) mine.push((await (await post('/zip', a, { slugs: [sa], folders: [] })).json()).id);
  assert.equal((await api(`/zip/${mine[0]}`, { as: a })).status, 404);
  assert.equal((await api(`/zip/${mine[7]}`, { as: a })).status, 200);
  assert.equal((await api(`/zip/${first.id}`, { as: b })).status, 200);
});
test('Trash: pictures stay out of the list, and restoring many reads once', async () => {
  const me = await account();
  await drop(me, { row: { trashed_at: new Date(), thumbnail: `data:image/png;base64,${'A'.repeat(1000)}` } });
  const list = await (await api('/mydrops/trash', { as: me })).json();
  assert.equal(list.files.length, 1); assert.equal(list.files[0].thumbnail, undefined); assert.equal(list.files[0].has_thumbnail, true);
  const parent = await folder(me, 'P'), kid = await folder(me, 'K', parent);
  const { operation } = await (await api(`/folders/${parent}`, { as: me, method: 'DELETE' })).json();
  calls.length = 0;
  const r = await post('/mydrops/trash/restore', me, { operations: [operation, ...Array.from({ length: 1000 }, () => crypto.randomUUID())] });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).folders.map((f) => f.name), ['P']);
  assert.ok(calls.length < 15, `${calls.length} database calls`);
  assert.equal(raw('folders').find((f) => f._id === kid).deleted_at, undefined);
});
test('saved searches stay within their number, however many are made at once', async () => {
  const me = await account();
  const got = await Promise.all(Array.from({ length: 30 }, (_, i) => post('/saved-searches', me, { name: `s${i}`, query: {} })));
  assert.equal(got.filter(r => r.status === 409).length, 10);
  assert.equal(raw('savedsearches').filter((s) => s.user_id === me.id).length, 20);
  assert.equal(got.filter((r) => r.status === 201).length, 20);
});
test('copies of one file are limited', async () => {
  const me = await account();
  const slug = await drop(me, { file: { storage_ref: 'r1' } });
  const copy = () => post(`/mydrops/${slug}/copy`, me, {});
  assert.equal((await copy()).status, 201);
  await models.File.insertMany(Array.from({ length: limits.COPIES?.perFile ?? 500 }, (_, i) => ({ slug: `c${i}`, name: 'c', size: 1, mimetype: 'x/y', uploader_ip: 't', storage_ref: 'r1' })));
  assert.equal((await copy()).status, 409);
});
test('an import of a long folder chain and many drops is quick, and still correct', async () => {
  const me = await account();
  const starred = await drop(me, { name: 'a' }), byHash = await drop(me, { name: 'b', row: { sha256: 'a'.repeat(64) } });
  const chain = Array.from({ length: 900 }, (_, i) => ({ id: `f${i}`, parent_id: i ? `f${i - 1}` : null, name: `n${i}` }));
  const loop = [{ id: 'x', parent_id: 'y', name: 'x' }, { id: 'y', parent_id: 'x', name: 'y' }];
  const drops = [{ slug: starred, starred: true, tags: ['t'], folder_id: 'f1' }, { sha256: 'a'.repeat(64), size: 5, tags: ['u'] }, ...Array.from({ length: 500 }, (_, i) => ({ slug: `gone${i}` }))];
  calls.length = 0;
  const r = await post('/me/organisation/import', me, { data: { schema: 'voidbox.organisation', version: 1, folders: [...chain.reverse(), ...loop], drops, saved_searches: [] } });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.folders.will_add, 32); assert.equal(out.skipped_drops, 500);
  assert.ok(calls.length < 100, `${calls.length} database calls`);
  const row = (s) => raw('userfiles').find((f) => f.slug === s);
  assert.equal(row(starred).starred, true); assert.deepEqual(row(starred).tags, ['t']); assert.deepEqual(row(byHash).tags, ['u']);
  assert.equal(raw('folders').find((f) => f._id === row(starred).folder_id).name, 'n1');
});

test('saved searches share capacity across imports and creation and reuse freed legacy slots', async () => {
  const me = await account(), Saved = mongoose.model('SavedSearch');
  await Saved.insertMany(Array.from({ length: 19 }, (_, i) => ({
    _id: crypto.randomUUID(), user_id: me.id, name: 'old' + i, name_key: 'old' + i, query: {},
  })));
  const data = { schema: 'voidbox.organisation', version: 1, saved_searches: [{ name: 'imported' }] };
  const [created, imported] = await Promise.all([
    post('/saved-searches', me, { name: 'manual' }),
    post('/me/organisation/import', me, { data }),
  ]);
  assert.equal(imported.status, 200);
  assert.ok([201, 409].includes(created.status));
  assert.equal((await imported.json()).saved_searches.will_add + Number(created.status === 201), 1);
  assert.equal(await Saved.countDocuments({ user_id: me.id }), 20);
  await Saved.deleteOne({ user_id: me.id, name_key: 'old1' });
  assert.equal((await post('/saved-searches', me, { name: 'replacement' })).status, 201);
  assert.equal((await post('/saved-searches', me, { name: 'overflow' })).status, 409);
});
