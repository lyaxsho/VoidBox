// Names, ids, addresses and small files the server is given or keeps.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { account, api, confirmed, base, dir, drop, multipart, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
import { STREAMS } from '../dist/limits.js';
import { cleanSlot, Vault } from '../dist/vault.js';
import { getUploadProgress, initUploadProgress } from '../dist/uploadProgressStore.js';
after(stop);

const me = await account(), other = await account();
const upload = async (as, fields = {}, name = 'a.txt', headers = {}) => { const r = await api('/upload', { as, method: 'POST', body: multipart(fields, { name }), headers }); assert.equal(r.status, 201, await r.clone().text()); return r.json(); };
const row = (coll, slug) => raw(coll).find((f) => f.slug === slug);
const rename = (slug, name) => api(`/mydrops/${slug}`, { as: me, method: 'PATCH', json: { name } });
const trick = 'photo\u202egpj.exe';

test('names can\'t hide their ending or carry control characters', async () => {
  const { slug } = await upload(me);
  await rename(slug, trick);
  assert.equal(row('files', slug).name, 'photo gpj.exe');
  await rename(slug, 'x\u2066y\u0085z'); assert.equal(row('files', slug).name, 'x y z');
  await rename(slug, 'שלום  \u200fעולם.txt'); assert.equal(row('files', slug).name, 'שלום \u200fעולם.txt');
  const f = await (await api('/folders', { as: me, method: 'POST', json: { name: `f${trick}` } })).json();
  assert.equal(f.folder.name, 'fphoto gpj.exe');
  const old = await drop(me, { name: trick, file: { access: 'link' } });
  assert.equal((await (await api(`/file/${old}`)).json()).name, 'photo gpj.exe');
  const l = await (await api(`/mydrops/${old}/links`, { as: me, method: 'POST', json: { label: trick } })).json();
  assert.equal(l.label, 'photo gpj.exe');
  assert.equal((await (await api(`/s/${l.token}`)).json()).name, 'photo gpj.exe');
});
test('an upload\'s progress id is hard to guess and stays with its account', async () => {
  const mine = 'aaaaaaaa-0000-4000-8000-000000000001';
  await upload(me, { upload_id: mine });
  initUploadProgress(mine, 111, 1);
  await upload(other, { upload_id: mine });
  assert.equal(getUploadProgress(mine)?.totalBytes, 111);
  await upload(me, { upload_id: '1' });
  assert.equal(getUploadProgress('1'), null);
  const { claimUploadId } = await import('../dist/uploadProgressStore.js');
  const free = 'a-free-upload-id-1234';
  assert.equal(claimUploadId(free, me.id), free); // asked for first: theirs
  assert.notEqual(claimUploadId(free, other.id), free); assert.notEqual(claimUploadId('1', me.id), '1');
});
test('the uploader\'s address is the real one, not what a header says', async () => {
  const { slug } = await upload(me, {}, 'a.txt', { 'x-forwarded-for': '6.6.6.6, 9.9.9.9' });
  assert.equal(row('files', slug).uploader_ip, '9.9.9.9'); // one proxy in front: its word counts
});
test('encrypted folders need a vault', async () => {
  const make = (as) => api('/folders', { as, method: 'POST', json: { name: 'Secret', encrypted: true } });
  assert.equal((await make(other)).status, 400);
  await Vault.create({ _id: other.id, id: 'v', slot: {}, verifier_hash: 'x' });
  assert.equal((await make(other)).status, 201);
});
test('a passphrase lock can\'t ask for more work than the app\'s own', () => {
  const slot = { v: 1, salt: Buffer.alloc(16).toString('base64'), m: 65536, t: 3, box: Buffer.alloc(72).toString('base64') };
  assert.ok(cleanSlot(slot));
  for (const worse of [{ m: 262144 }, { t: 10 }, { salt: Buffer.alloc(64).toString('base64') }]) assert.equal(cleanSlot({ ...slot, ...worse }), null);
});
test('making many tokens at once stays under the limit', async () => {
  await confirmed(other);
  const made = await Promise.all(Array.from({ length: 40 }, () => api('/tokens', { as: other, method: 'POST', json: { name: 't' } })));
  const ok = made.filter((r) => r.status === 201).length;
  assert.ok(ok > 0 && ok <= 20, `${ok}`);
  assert.equal(raw('apitokens').filter((t) => t.user_id === other.id && !t.revoked_at).length, ok);
});
test('files that are read whole into memory take turns', async () => {
  const zip = new AdmZip(); zip.addFile('in.txt', Buffer.from('x'));
  const slug = await drop(me, { name: 'a.zip', mimetype: 'application/zip', bytes: zip.toBuffer() });
  const read = fs.promises.readFile; let now = 0, most = 0;
  fs.promises.readFile = async (...a) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 20)); try { return await read(...a); } finally { now--; } };
  const all = await Promise.all(Array.from({ length: 12 }, () => api(`/zip-list/${slug}`, { as: me })));
  fs.promises.readFile = read;
  assert.ok(all.every((r) => r.status === 200)); assert.deepEqual((await all[0].json()).files, ['in.txt']);
  assert.ok(most >= 1 && most <= STREAMS.whole.perUser, `${most}`);
});
test('a kept secret is not read from or written through what others put there', async () => {
  const { readPrivate, writePrivate } = await import('../dist/privateFile.js');
  const file = path.join(dir, 'keep', 'session'), victim = path.join(dir, 'victim');
  fs.writeFileSync(victim, 'mine'); fs.mkdirSync(path.dirname(file)); fs.symlinkSync(victim, file);
  assert.equal(readPrivate(file), '');
  writePrivate(file, 's3cret');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'mine'); assert.equal(readPrivate(file), 's3cret');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.chmodSync(file, 0o644); assert.equal(readPrivate(file), '');
});
test('the old address of the API page goes to the one on the website', async () => {
  const r = await fetch(`${base}/docs`, { redirect: 'manual' });
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), 'https://app.test/docs');
  const spec = await (await fetch(`${base}/openapi.json`)).json();
  const link = spec.paths['/mydrops/{slug}/links'].post.requestBody.content['application/json'].schema.properties;
  assert.deepEqual(link.expires_in_days, { type: 'number', description: '0 means it never ends. 7 if you leave it out' });
  assert.deepEqual(spec.paths['/upload/resumable'].post.requestBody.content['application/json'].schema.properties.size, { type: 'integer' });
});

test('a file can\'t take the name of another file in its folder', async () => {
  const mk = (name, row = {}) => drop(me, { name, row });
  const { folder } = await (await api('/folders', { as: me, method: 'POST', json: { name: 'Names' } })).json();
  const a = await mk('Taken.pdf'), b = await mk('free.pdf'), inFolder = await mk('free.pdf', { folder_id: folder.id });
  for (const name of ['Taken.pdf', 'taken.PDF']) {
    const r = await rename(b, name), body = await r.json();
    assert.equal(r.status, 409); assert.equal(body.code, 'exists'); assert.match(body.error, /Taken\.pdf/);
  }
  assert.equal(row('userfiles', b).name, 'free.pdf');
  assert.equal((await rename(a, 'TAKEN.pdf')).status, 200, 'its own name in other letters');
  assert.equal((await rename(inFolder, 'Taken.pdf')).status, 200, 'another folder');
  const move = await api(`/mydrops/${b}`, { as: me, method: 'PATCH', json: { name: 'Taken.pdf', folder_id: folder.id } });
  assert.equal(move.status, 409, 'the folder it moves to counts');
  const twin = await mk('TAKEN.pdf');
  assert.equal((await rename(twin, 'TAKEN.pdf')).status, 200, 'files that already share a name are left alone');
  await mk('gone.pdf', { trashed_at: new Date() }); await drop(other, { name: 'theirs.pdf' });
  assert.equal((await rename(b, 'gone.pdf')).status, 200, 'Trash does not hold a name');
  assert.equal((await rename(b, 'theirs.pdf')).status, 200, 'nor do other people');
});
