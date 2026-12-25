// The encrypted database copy: only the private key opens it, and a damaged one is never restored.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { backUp, checkBackup, reason, restore } from '../dist/backup.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-backup-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'open sesame' } });
/** As much of a database as a backup needs. */
function fakeDb(data = {}) {
  const indexes = {};
  return {
    data, indexes,
    listCollections: () => ({ toArray: async () => Object.keys(data).map((name) => ({ name, type: 'collection' })) }),
    createCollection: async (name) => { data[name] = []; },
    collection: (name) => ({
      indexes: async () => [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { slug: 1 }, name: 'slug_1', unique: true }],
      find: () => data[name], countDocuments: async () => data[name].length,
      insertMany: async (docs) => { data[name].push(...docs); }, createIndexes: async (list) => { indexes[name] = list; },
    }),
  };
}
const { ObjectId, Long } = mongoose.mongo;
const made = () => ({ users: [{ _id: 'u1', session: 'private-login', at: new Date(5), big: Long.fromString('9007199254740993') }, { _id: 'u2', $end: 'x' }], files: Array.from({ length: 1200 }, (_, i) => ({ _id: new ObjectId(), slug: `s${i}`, name: 'naïve\n📦' })), empty: [] });
const text = (data) => mongoose.mongo.BSON.EJSON.stringify(data, { relaxed: false });

test('everything comes back as it was, and the file shows none of it', async () => {
  const { publicKey, privateKey } = pair(), file = path.join(dir, 'a.vbk'), from = fakeDb(made()), to = fakeDb();
  assert.deepEqual(await backUp(from, publicKey, file), { users: 2, files: 1200, empty: 0 });
  assert.ok(!fs.readFileSync(file).includes('private-login'));
  assert.deepEqual(fs.readdirSync(dir), ['a.vbk']);
  assert.deepEqual(await restore(to, file, privateKey, 'open sesame'), { users: 2, files: 1200, empty: 0 });
  assert.equal(text(to.data), text(from.data));
  assert.deepEqual(to.indexes.files, [{ key: { slug: 1 }, name: 'slug_1', unique: true }]);
});
test('a damaged file, a wrong key or a full database: nothing is written', async () => {
  const { publicKey, privateKey } = pair(), file = path.join(dir, 'b.vbk');
  await backUp(fakeDb(made()), publicKey, file);
  const to = fakeDb(), good = fs.readFileSync(file);
  await assert.rejects(restore(to, file, privateKey, 'wrong'));
  await assert.rejects(restore(to, file, pair().privateKey, 'open sesame'));
  const bad = Buffer.from(good); bad[bad.length - 100] ^= 1;
  fs.writeFileSync(file, bad);
  await assert.rejects(restore(to, file, privateKey, 'open sesame'));
  fs.writeFileSync(file, good.subarray(0, good.length - 500));
  await assert.rejects(restore(to, file, privateKey, 'open sesame'));
  assert.deepEqual(to.data, {});
  fs.writeFileSync(file, good);
  await assert.rejects(restore(fakeDb({ users: [] }), file, privateKey, 'open sesame'), /not empty/);
});
test('a backup that fails leaves no file behind', async () => {
  const db = fakeDb(made()), file = path.join(dir, 'c.vbk');
  db.collection = () => ({ indexes: async () => { throw new Error('gone'); } });
  await assert.rejects(backUp(db, pair().publicKey, file), /gone/);
  assert.ok(!fs.existsSync(file) && !fs.existsSync(`${file}.part`));
});
test('a copy can be checked without a database, and says what is wrong', async () => {
  const { publicKey, privateKey } = pair(), file = path.join(dir, 'd.vbk');
  await backUp(fakeDb(made()), publicKey, file);
  assert.deepEqual(await checkBackup(file, privateKey, 'open sesame'), { users: 2, files: 1200, empty: 0 });
  await assert.rejects(checkBackup(file, privateKey, 'wrong'), /passphrase/);
  await assert.rejects(checkBackup(file, pair().privateKey, 'open sesame'), /This key does not open/);
  const bad = fs.readFileSync(file); bad[bad.length >> 1] ^= 1; fs.writeFileSync(file, bad);
  await assert.rejects(checkBackup(file, privateKey, 'open sesame'), /damaged/);
});
test('the server never works with the private key, and no address is said out loud', async () => {
  await assert.rejects(backUp(fakeDb(made()), pair().privateKey, path.join(dir, 'e.vbk')), /private key/);
  assert.equal(reason(new Error('no way to mongodb://me:pw@h1:1,h2:2/db?x=1 or me:pw@h1 today')), 'no way to [address hidden] or [address hidden] today');
});
