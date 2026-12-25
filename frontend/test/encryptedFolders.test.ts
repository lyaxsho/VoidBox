// Encrypted folders: what leaves this device, what stays after locking, which passphrases are taken.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answer, blobUrls, later, load, requests, tick } from './helpers/browser.mjs';

/** Two workers: one serves this page, one is still being replaced. */
const told: string[] = [];
const worker = (name: string) => ({ postMessage: (m: any) => told.push(`${name}:${m.type}`) });
const serving = worker('serving');
Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { addEventListener() {}, startMessages() {}, register: async () => {}, ready: Promise.resolve(), controller: serving, getRegistrations: async () => [{ active: serving, waiting: worker('waiting') }] } });
localStorage.setItem('voidbox_token', 'token-a'); localStorage.setItem('voidbox_user', JSON.stringify({ id: 'a' }));
const { vault, engine, cache, crypto: V, keys: K, strength, target, account, transfers, notes } = await load({
  vault: 'lib/vault', engine: 'lib/vault/engine', cache: 'lib/previewCache', crypto: 'lib/vault/crypto', keys: 'lib/vault/keys', strength: 'lib/vault/strength', target: 'lib/uploadTarget', account: 'lib/account', transfers: 'lib/transfers', notes: 'lib/notes',
});
const old = JSON.parse(fs.readFileSync(new URL('./fixtures/vault-first-version.json', import.meta.url), 'utf8'));
const info = { id: 'v1', slot: old.slot, rev: 1, created_at: '' };
const unlocked = async () => { answer({ 'GET /vault': { vault: info } }); await engine.unlock(old.passphrase); };
const row = (extra = {}) => ({ id: 'f', slug: 'f', name: 'Encrypted file', mimetype: vault.ENC_MIME, encrypted: true, size: V.fromB64(old.stored).length, enc: old.enc, ...extra });

test('a vault and a file from the first version open, weak passphrase or not', async () => {
  assert.ok(strength.newPassProblem(old.passphrase));
  await unlocked();
  assert.equal(vault.getVault().status, 'open');
  await engine.openRows([row()]);
  assert.equal(vault.overlay(row()).name, 'old notes.txt'); assert.equal(vault.overlay(row()).notes, 'a note');
  const e = vault.entries.get('f'), stored = V.fromB64(old.stored);
  const plain = V.decryptRange(e.key, V.fromB64(e.head), e.stored, 0, e.meta.size, async (a: number, b: number) => new Response(stored.slice(a, b)).body);
  assert.equal(await new Response(plain).text(), old.text);
  await K.unlockKey(old.recovery.slot, old.recovery.words, K.RECOVERY);
  await K.unlockKey(old.file_slot, old.file_passphrase, K.fileSlot(V.fileIdOf(V.fromB64(old.enc.head))));
});
test('new passphrases have to be hard to guess', () => {
  for (const bad of ['short', 'password12', 'aaaaaaaaaaaa', '1234567890123', 'strawberry2024', 'qwertyuiop1!', 'Welcome2024!']) assert.notEqual(strength.newPassProblem(bad), '', bad);
  for (const good of ['correct horse battery staple', 'kT9#vq2LxP!z', 'plum-otter-violin-93', 'xqzvjwkpmtrbdlgcnhsyfa']) assert.equal(strength.newPassProblem(good), '', good);
});
test('a key slot may not ask for more work than ours do', async () => {
  let ran = 0; const derive = async () => { ran++; return new Uint8Array(32); };
  for (const change of [{ m: 262144 }, { t: 10 }, { m: 65536.5 }, { salt: V.toB64(new Uint8Array(64)) }, { box: V.toB64(new Uint8Array(73)) }, { box: 'x'.repeat(1e6) }]) {
    await assert.rejects(K.unlockKey({ ...old.slot, ...change }, 'x', K.MASTER, derive), /Unknown key format/);
  }
  assert.equal(ran, 0);
});
test('tags of an encrypted drop leave sealed, for the owner only', async () => {
  await unlocked(); await engine.openRows([row()]);
  let sent = ''; answer({ 'PUT /mydrops/f/enc': (c: any) => { sent = String(c.body); return {}; } });
  const enc = await engine.setTags('f', ['taxes', 'private']);
  assert.ok(!/taxes|private/.test(sent)); assert.ok(!sent.includes(btoa('taxes')));
  assert.deepEqual(vault.overlay(row({ tags: ['plain'] })).tags, ['plain', 'taxes', 'private']);
  // Another device of the owner reads them; somebody with the file's passphrase doesn't.
  vault.entries.clear(); await engine.openRows([row({ enc })]);
  assert.deepEqual(vault.overlay(row({ enc })).tags, ['taxes', 'private']);
  const key = vault.entries.get('f').key, meta = await V.openMeta(key, V.fromB64(enc.head), V.fromB64(enc.box));
  assert.ok(!JSON.stringify(meta).includes('taxes'));
  await engine.rename('f', 'new.txt');
  assert.deepEqual(vault.overlay(row({ enc })).tags, ['taxes', 'private']);
  const up = await engine.encryptFile(new File(['x'], 'a.txt'), undefined, false, ['taxes']);
  assert.ok(!JSON.stringify(await up.record()).includes('taxes'));
});
test('nothing decrypted is kept when it arrives after locking', async () => {
  await unlocked(); await engine.openRows([row()]);
  const gate = later();
  const slow = (r: () => Response) => async () => { await gate.promise; return r(); };
  answer({
    'GET /__vault/f/f/old%20notes.txt': slow(() => new Response(new Blob(['x'], { type: 'image/png' }), { headers: { 'content-type': 'image/png' } })),
    'GET /file/f': slow(() => new Response(JSON.stringify({ ...row(), role: 'owner' }))), 'PUT /mydrops/f/enc': slow(() => new Response('{}')),
  });
  const before = blobUrls.size;
  const work = [cache.getCachedPreviewUrl('f'), cache.getCachedNoteContent('f'), cache.refreshFileInfo('f'), engine.rename('f', 'later.txt')];
  await tick(20);
  engine.lock(); gate.resolve();
  await Promise.allSettled(work);
  assert.equal(cache.peekPreviewUrl('f'), null); assert.equal(cache.peekNoteContent('f'), null); assert.equal(cache.peekFileInfo('f'), null);
  assert.equal(blobUrls.size, before); assert.equal(vault.entries.has('f'), false);
  assert.equal(vault.overlay(row()).name, vault.LOCKED_NAME);
  assert.deepEqual([...new Set(told)].sort(), ['serving:lock', 'waiting:lock']);
});
test('a locked note is never read scrambled, and never saved', async () => {
  await unlocked(); await engine.openRows([row()]);
  engine.lock();
  answer({ '*': () => new Response('VBX1 scrambled'), 'POST /notes/f': { rev: 1, size: 1 } });
  // What the page did on locking: it still held the details from before, and those of the file were forgotten.
  await assert.rejects(cache.getCachedNoteContent('f', 0, true), /Unlock/);
  assert.equal(cache.peekNoteContent('f', 0), null);
  const parts = { title: 'a', body: 'b', named: true };
  await assert.rejects(notes.saveNote('f', 0, 'a.txt', parts, { title: 'a', body: 'c' }, true), (e: any) => e.code === 'locked');
  assert.deepEqual(requests.map((r: any) => r.path), []);
  await assert.rejects(notes.readVersion('f', { rev: 0, saved_at: '', size: 1, words: null }, true), /Unlock/);
});
test('locking while a note is being sealed sends nothing readable', async () => {
  await unlocked(); await engine.openRows([row()]);
  answer({ '*': { rev: 1, size: 1 } });
  const work = notes.saveNote('f', 0, 'a.txt', { title: 'a', body: 'b', named: true }, { title: 'a', body: 'my own words' }, true);
  engine.lock();
  await work.catch(() => {});
  for (const r of requests as any[]) if (r.body instanceof FormData) assert.ok(!(await (r.body.get('file') as File).text()).includes('my own words'));
});
test('a draft is sealed with the real key, also when locking comes in between', async () => {
  await unlocked();
  const work = engine.sealDraft('typed just now');
  engine.lock();
  const sealed = await work;
  await unlocked();
  assert.equal(await engine.openDraft(sealed), 'typed just now');
});
test('a note over the limit is refused here, with its size as the reason', async () => {
  answer({ '*': { rev: 1, size: 1 } });
  const parts = { title: 'a', body: 'b', named: true };
  await assert.rejects(notes.saveNote('p', 0, 'a.txt', parts, { title: 'a', body: 'x'.repeat(10 * 1024 * 1024) }, false), (e: any) => e.code === 'too_large' && /10 MB/.test(e.message));
  assert.equal(requests.length, 0);
});
test('a vault removed or replaced on another device closes this one', async () => {
  for (const now of [null, { ...info, id: 'v2' }]) {
    await unlocked();
    answer({ 'GET /vault': { vault: now } });
    await engine.fetchVault();
    assert.equal(vault.getVault().status, now ? 'locked' : 'none');
    assert.equal(await engine.sealDraft('x'), null); // no key left
  }
});
test('unlocking that ends after signing out opens nothing', async () => {
  const gate = later();
  answer({ 'GET /vault': async () => { await gate.promise; return { vault: info }; } });
  const work = engine.unlock(old.passphrase);
  await tick(5); account.setAccount('b'); gate.resolve();
  await assert.rejects(work);
  assert.notEqual(vault.getVault().status, 'open');
});
test('running encrypted downloads lose their name when locked', async () => {
  await unlocked(); await engine.openRows([row()]); transfers.setTransferUser('b', () => {});
  answer({}); transfers.startDownload({ name: 'old notes.txt', slug: 'f' }); await tick(30);
  assert.equal(transfers.getTransfers().downloads[0]?.name, 'old notes.txt');
  engine.lock();
  assert.ok(!JSON.stringify(transfers.getTransfers()).includes('old notes'));
});
test('waiting files never go out readable while an encrypted folder is shown', () => {
  const enc = (id?: string | null) => id === 'secret' || id === 'secret2';
  const to = (it: object, shown: string | null) => target.destination(it, shown, enc);
  assert.equal(to({}, 'secret'), 'secret'); assert.equal(to({}, null), null);
  assert.equal(to({ pinned: true, folderId: 'open' }, 'secret'), 'secret');
  assert.equal(to({ settings: {}, folderId: null }, 'secret'), 'secret'); // retried
  assert.equal(to({ pinned: true, folderId: 'secret2' }, 'secret'), 'secret2');
  assert.equal(to({ pinned: true, folderId: 'secret' }, 'open'), 'secret');
  assert.equal(to({ groupId: 'g', folderId: 'open' }, 'secret'), 'open'); // its row names its own folder
  assert.equal(target.staysBehind({}, 'open', 'secret', enc), false); assert.equal(target.staysBehind({}, 'secret', 'open', enc), true); assert.equal(target.staysBehind({}, null, 'open', enc), true);
  assert.equal(target.lostItsVault({ vaultOnly: true }, null, enc), true); assert.equal(target.lostItsVault({ vaultOnly: true }, 'secret', enc), false);
});
