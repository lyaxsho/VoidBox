// Links to a folder or to several files: what they open, and what they never tell.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, base, drop, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
import { openId, sealId } from '../dist/sealedIds.js';
after(stop);

const owner = await account({ first_name: 'Olive', last_name: 'Owner' }), other = await account();
const post = (path, json, as = owner) => api(path, { as, method: 'POST', json });
const folder = async (name, parent_id = null) => { const r = await post('/folders', { name, parent_id }); const b = await r.json(); return b.folder?.id ?? b.id; };
const put = (folder_id, name, access = 'links', { file = {}, row = {}, ...rest } = {}, as = owner) => drop(as, { name, ...rest, file: { access, ...file }, row: { ...(folder_id && { folder_id }), ...row } });
const accessOf = (slug) => raw('files').find((f) => f.slug === slug).access;
const link = async (path, body = {}) => { const r = await post(path, body); const b = await r.json(); assert.equal(r.status, 201, JSON.stringify(b)); return b; };
const open = async (l, headers = {}) => { const r = await api(`/s/${l.token}`, { headers }); return { status: r.status, ...(await r.json()) }; };
const names = (o) => o.files.map((f) => f.name);
const get = (l, id, more = '', headers = {}) => fetch(`${base}/s/${l.token}/download?file=${id}${more}`, { headers });
let n = 0;
const trip = async () => { const top = await folder(`Trip ${++n}`); const photos = await folder('Photos', top); return { top, photos }; };

test('a folder link follows its folder and goes below it', async () => {
  const { top, photos } = await trip();
  await put(top, 'plan.txt'); await put(photos, 'sea.png');
  const l = await link(`/folders/${top}/links`);
  let o = await open(l);
  assert.equal(o.kind, 'folder'); assert.equal(o.title, `Trip ${n}`); assert.equal(o.shared_by, 'Olive Owner');
  assert.deepEqual(names(o), ['plan.txt', 'sea.png']); assert.deepEqual(o.folders.map((f) => [f.name, f.parent]), [['Photos', null]]);
  assert.equal(o.files[1].folder, o.folders[0].id);
  await put(photos, 'later.png');
  o = await open(l); assert.deepEqual(names(o), ['later.png', 'plan.txt', 'sea.png']);
});
test('restricted files stay out until they are included', async () => {
  const { top, photos } = await trip();
  await put(top, 'a.txt'); const shut = await put(top, 'passport.pdf', 'restricted'), deep = await put(photos, 'hidden.png', 'restricted');
  const l = await link(`/folders/${top}/links`);
  assert.deepEqual(l.summary.restricted.map((f) => f.name), ['hidden.png', 'passport.pdf']); assert.equal(l.summary.files, 3);
  let o = await open(l);
  assert.deepEqual(names(o), ['a.txt']); assert.deepEqual(o.folders, [], 'a folder with nothing to open is not named');
  assert.ok(!JSON.stringify(o).includes('passport'));
  assert.equal((await get(l, sealId(l.token, shut))).status, 404);
  const elsewhere = await put(null, 'x.txt', 'restricted');
  await post(`/folders/${top}/links/include`, { slugs: [shut, elsewhere] });
  assert.equal(accessOf(shut), 'links'); assert.equal(accessOf(deep), 'restricted'); assert.equal(accessOf(elsewhere), 'restricted');
  assert.deepEqual(names(await open(l)), ['a.txt', 'passport.pdf']);
  await api(`/mydrops/${shut}/share`, { as: owner, method: 'PATCH', json: { access: 'restricted' } });
  assert.deepEqual(names(await open(l)), ['a.txt'], 'restricting it again takes it out');
});
test('include when making the link', async () => {
  const { top } = await trip(); const shut = await put(top, 'a.txt', 'restricted');
  const l = await link(`/folders/${top}/links`, { include: [shut] });
  assert.deepEqual(names(await open(l)), ['a.txt']);
});
test('encrypted, trashed, expired and other people\'s files are never in a link', async () => {
  const { top } = await trip();
  await put(top, 'ok.txt');
  const bad = [await put(top, 'sealed', 'links', { row: { mimetype: 'application/vnd.voidbox.encrypted' } }), await put(top, 'bin.txt', 'links', { row: { trashed_at: new Date() } }), await put(top, 'old.txt', 'links', { file: { expiry_at: new Date(Date.now() - 1000) } }),
    await put(top, 'theirs.txt', 'links', {}, other)];
  const l = await link(`/folders/${top}/links`, { include: bad });
  assert.equal(l.summary.sealed, 1);
  assert.deepEqual(names(await open(l)), ['ok.txt']);
  for (const s of bad) assert.equal((await get(l, sealId(l.token, s))).status, 404);
  const row = raw('userfiles').find((r) => r.slug === bad[1]); row.trashed_at = null;
  assert.deepEqual(names(await open(l)), ['bin.txt', 'ok.txt'], 'restored: back in the link');
});
test('a link opens nothing outside its folder, and gives no address that works without it', async () => {
  const { top, photos } = await trip();
  const inside = await put(photos, 'in.txt'), above = await put(top, 'above.txt');
  const l = await link(`/folders/${photos}/links`), l2 = await link(`/folders/${top}/links`);
  const o = await open(l), body = JSON.stringify(o);
  assert.ok(!body.includes(inside) && !body.includes(top) && !body.includes(photos));
  const id = o.files[0].id;
  assert.equal(await (await get(l, id)).text(), 'hello');
  assert.equal((await get(l2, id)).status, 404, 'an id of another link');
  for (const bad of ['', inside, above, sealId(l.token, above), `${id.slice(0, -2)}AA`, '../x']) assert.equal((await get(l, encodeURIComponent(bad))).status, 404, bad);
  assert.equal((await api(`/s/${l.token}/zip?folder=${sealId(l.token, top)}`)).status, 404);
  assert.equal(openId(l.token, sealId(l.token, inside)), inside);
});
test('several files: fixed, with a title; the rest is left out', async () => {
  const a = await put(null, 'a.txt'), b = await put(null, 'b.txt', 'restricted'), c = await put(null, 'c.txt', 'restricted'), t = await put(null, 't.txt', 'links', {}, other);
  const { summary } = await (await post('/links/check', { slugs: [a, b, c, t] })).json();
  assert.deepEqual([summary.files, summary.restricted.map((f) => f.name), summary.not_yours], [3, ['b.txt', 'c.txt'], 1]);
  const l = await link('/links', { slugs: [a, b, c, t], include: [b], title: 'For the bank' });
  assert.equal(l.kind, 'files'); assert.equal(accessOf(c), 'restricted');
  const o = await open(l); assert.deepEqual([o.title, names(o)], ['For the bank', ['a.txt', 'b.txt']]);
  await api(`/mydrops/${c}/share`, { as: owner, method: 'PATCH', json: { access: 'links' } });
  assert.deepEqual(names(await open(l)), ['a.txt', 'b.txt'], 'what was left out stays out');
  assert.equal((await post('/links', { slugs: [c, t].slice(1) })).status, 400);
  assert.equal((await (await api('/links', { as: owner })).json()).links.find((x) => x.id === l.id).set.files, 2);
});
test('the password gate names only the sender', async () => {
  const { top } = await trip(); await put(top, 'secret-name.txt');
  const l = await link(`/folders/${top}/links`, { password: 'long enough' });
  const shut = await open(l);
  assert.deepEqual(Object.keys(shut).sort(), ['needs_password', 'shared_by', 'status', 'unlocked']);
  const { grant } = await (await api(`/s/${l.token}/unlock`, { method: 'POST', json: { password: 'long enough' } })).json();
  const o = await open(l, { 'X-Link-Grant': grant }); assert.deepEqual(names(o), ['secret-name.txt']);
  assert.equal((await get(l, o.files[0].id)).status, 401); assert.equal((await api(`/s/${l.token}/zip`)).status, 401); assert.equal((await api(`/s/${l.token}/thumb?file=${o.files[0].id}`)).status, 404);
  assert.equal((await get(l, o.files[0].id, `&grant=${grant}`)).status, 200);
});
test('one file or one ZIP is one download', async () => {
  const { top, photos } = await trip(); await put(top, 'a.txt'); await put(photos, 'b.txt'); await put(photos, 'no.txt', 'restricted');
  const l = await link(`/folders/${top}/links`, { max_downloads: 3 }), used = () => raw('sharelinks').find((x) => x.token === l.token).downloads;
  const o = await open(l);
  assert.deepEqual(await (await api(`/s/${l.token}/zip?check=1`)).json(), { files: 2, bytes: 10 }); assert.equal(used(), 0);
  const zip = Buffer.from(await (await api(`/s/${l.token}/zip`)).arrayBuffer()).toString('latin1');
  assert.ok(zip.includes('Photos/b.txt') && zip.includes('a.txt') && !zip.includes('no.txt')); assert.equal(used(), 1);
  const ua = { 'user-agent': 'one' };
  await (await get(l, o.files[0].id, '', ua)).text(); assert.equal(used(), 2);
  await (await get(l, o.files[1].id, '', ua)).text(); assert.equal(used(), 3);
  assert.equal((await get(l, o.files[0].id, '', { 'user-agent': 'two' })).status, 410); assert.equal((await api(`/s/${l.token}/zip`)).status, 410); assert.equal(used(), 3);
});
test('a deleted or encrypted folder, and a revoked link, open nothing', async () => {
  const { top } = await trip(); await put(top, 'a.txt'); const l = await link(`/folders/${top}/links`);
  const kept = await (await api('/folders', { as: owner })).json(); assert.equal(kept.folders.find((f) => f.id === top).links, 1);
  assert.equal((await api(`/folders/${top}/links`, { as: other })).status, 404); assert.equal((await post(`/folders/${top}/links`, {}, other)).status, 404);
  await api(`/links/${l.id}`, { as: owner, method: 'DELETE' }); assert.equal((await open(l)).code, 'revoked');
  await api(`/links/${l.id}`, { as: owner, method: 'PATCH', json: { revoked: false } }); assert.equal((await open(l)).status, 200);
  await api(`/folders/${top}`, { as: owner, method: 'DELETE' }); assert.equal((await open(l)).code, 'removed');
  const sealed = await folder(`Sealed ${n}`); raw('folders').find((f) => f._id === sealed).encrypted = true;
  assert.equal((await post(`/folders/${sealed}/links`, {})).status, 404);
});
