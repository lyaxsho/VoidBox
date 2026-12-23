// Run: node --test frontend/test/vault.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../src/lib/vault/crypto.ts';
import * as K from '../src/lib/vault/keys.ts';
import { ownSize, withoutLocked } from '../src/lib/vault/index.ts';
import { passStrength } from '../src/lib/vault/strength.ts';

const master = V.random(32);
const bytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + (i >> 8)) & 255; return b; };
const all = async (s: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(s as any).arrayBuffer());
const make = async (n: number) => {
  const plain = bytes(n);
  const src = await V.EncryptedSource.create(master, new Blob([plain]), { name: 'Tax ünïcode 🧾.pdf', type: 'application/pdf', size: n });
  const stored = new Uint8Array(await (await src.read(0, src.size)).arrayBuffer());
  return { plain, src, stored, key: await V.fileKeyFor(master, src.prelude) };
};
/** Serves in odd-sized pieces, like a network. */
const reader = (stored: Uint8Array): V.StoredReader => async (a, b) => new ReadableStream({
  start(c) { for (let i = a; i < b; i += 7001) c.enqueue(stored.slice(i, Math.min(b, i + 7001))); c.close(); },
});
const dec = (f: { key: Uint8Array; stored: Uint8Array; src: V.EncryptedSource }, stored = f.stored, a = 0, b = V.plainSize(stored.length), prelude: Uint8Array = f.src.prelude) =>
  all(V.decryptRange(f.key, prelude, stored.length, a, b, reader(stored)));

test('round trip at every edge size', async () => {
  for (const n of [0, 1, V.CHUNK - 1, V.CHUNK, V.CHUNK + 1, 2 * V.CHUNK, 300_000]) {
    const f = await make(n);
    assert.equal(f.stored.length, f.src.size);
    assert.equal(V.plainSize(f.stored.length), n);
    assert.deepEqual(await dec(f), f.plain, `size ${n}`);
  }
});

test('any range decrypts to the same bytes; any upload range re-reads identically', async () => {
  const f = await make(400_000);
  for (const [a, b] of [[0, 1], [65535, 65537], [65536, 131072], [70_000, 399_999], [399_999, 400_000], [0, 400_000]]) assert.deepEqual(await dec(f, f.stored, a, b), f.plain.slice(a, b));
  for (const [a, b] of [[0, 10], [2000, 2100], [2048, 67600], [67599, 200_001], [150_000, f.src.size]]) {
    assert.deepEqual(new Uint8Array(await (await f.src.read(a, b)).arrayBuffer()), f.stored.slice(a, b));
  }
});

test('changed, cut, reordered or foreign data is refused', async () => {
  const f = await make(4 * V.CHUNK), enc = V.CHUNK + V.TAG, H = V.HEADER_BYTES;
  const flip = f.stored.slice(); flip[H + enc + 5] ^= 1;
  await assert.rejects(dec(f, flip));
  await assert.rejects(dec(f, f.stored.slice(0, H + 2 * enc))); // cut exactly between chunks
  assert.throws(() => V.plainSize(H + 5));
  const swap = f.stored.slice(); swap.set(f.stored.slice(H, H + enc), H + enc); swap.set(f.stored.slice(H + enc, H + 2 * enc), H);
  await assert.rejects(dec(f, swap));
  const g = await make(4 * V.CHUNK);
  await assert.rejects(dec(f, g.stored));                       // another file's bytes
  const p = f.src.prelude.slice(); p[10] ^= 1;
  await assert.rejects(dec(f, f.stored, 0, 10, p));             // another file id
  await assert.rejects(dec({ ...f, key: V.random(32) }));       // wrong key
});

test('header hides the name, survives alone, and is bound to its file', async () => {
  const f = await make(10);
  const { prelude, box } = V.splitHeader(f.stored.slice(0, V.HEADER_BYTES));
  assert.equal((await V.openMeta(await V.fileKeyFor(master, prelude), prelude, box)).name, 'Tax ünïcode 🧾.pdf');
  assert.ok(!new TextDecoder().decode(f.stored).includes('Tax'));
  const g = await make(10);
  await assert.rejects(V.openMeta(g.key, g.src.prelude, box));
  const thumb = await V.sealThumb(f.key, prelude, 'data:x');
  await assert.rejects(V.openMeta(f.key, prelude, thumb));      // a thumbnail can't pose as a name
});

test('passphrase, recovery phrase and file slots', async () => {
  const slot = await K.lockKey(master, 'corréct horse', K.MASTER);
  assert.deepEqual(new Uint8Array(await K.unlockKey(slot, 'corre\u0301ct horse', K.MASTER)), master); // same text, other Unicode form
  await assert.rejects(K.unlockKey(slot, 'wrong', K.MASTER));
  await assert.rejects(K.unlockKey(slot, 'corréct horse', K.RECOVERY));
  await assert.rejects(K.unlockKey({ ...slot, m: 4_000_000 }, 'corréct horse', K.MASTER));
  assert.equal(await K.verifier(master), await K.verifier(master));
  assert.throws(() => K.parseRecovery('{}'));
});

test('sealed text (note drafts) opens only with the same key, unchanged', async () => {
  const s = await V.sealText(master, 'Bank pin: 4821 ünï');
  assert.ok(!JSON.stringify(s).includes('4821'));
  assert.equal(await V.openText(master, s), 'Bank pin: 4821 ünï');
  await assert.rejects(async () => V.openText(V.random(32), s));
  const other = await V.sealText(master, 'something else');
  await assert.rejects(async () => V.openText(master, { head: s.head, box: other.box }));
});

test('a locked file shows its own size, not the stored one', () => {
  for (const n of [0, 1, 206, V.CHUNK - 1, V.CHUNK, V.CHUNK + 1, 5 * V.CHUNK + 7, 3 * 1024 ** 3]) assert.equal(ownSize(V.storedSize(n)), n);
});

test('passphrase strength: shortcuts score low, several words score high', () => {
  const level = (s: string) => passStrength(s).level;
  for (const s of ['', 'short', 'aaaaaaaaaaaaaaaaaaaa', '1234567890', 'qwertyuiop12', 'password123', 'Password1234!', 'voidbox2026', 'abcabcabcabcabc']) assert.equal(level(s), 0, s);
  for (const s of ['harbor violet kettle', 'mint2Rocket!']) assert.ok(level(s) >= 1 && level(s) <= 2, `${s} ${level(s)}`);
  for (const s of ['harbor violet kettle mustard orbit', 'tR9#vLq2!mXz8@Kw']) assert.equal(level(s), 3, s);
});

test('while locked, lists that mix folders leave encrypted ones out', () => {
  const byId = new Map([['a', {}], ['b', { encrypted: true }]]);
  const files = [{ folder_id: 'a' }, { folder_id: 'b' }, { folder_id: undefined }, { folder_id: 'b', shared_with_me: true }] as any[];
  assert.deepEqual(withoutLocked(files, byId, 'locked'), [files[0], files[2], files[3]]);
  assert.equal(withoutLocked(files, byId, 'open'), files);
});
