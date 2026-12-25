/**
 * A copy of the whole database in one encrypted file, and the way back. The file is made with a public
 * key, so the server that makes it can't read it: only the owner's private key opens it.
 *
 *   file  = "VBK1", length of the wrapped key (2 bytes), wrapped AES key (RSA-OAEP), iv (12), AES-256-GCM data, tag (16)
 *   data  = gzip of one JSON line per document (EJSON, so types survive), each collection between
 *           {"$collection","indexes"} and {"$end","count"}
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
import { once } from 'node:events';
import { Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import mongoose from 'mongoose';

type Db = NonNullable<typeof mongoose.connection.db>;
const { EJSON } = mongoose.mongo.BSON;
const MAGIC = Buffer.from('VBK1'), IV = 12, TAG = 16;
const padding = { padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
export type Counts = Record<string, number>;

/** Writes the backup to `file`, which exists only once it is complete. */
export async function backUp(db: Db, publicKey: string, file: string): Promise<Counts> {
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(IV);
  const wrapped = crypto.publicEncrypt({ key: publicKey, ...padding }, key);
  const size = Buffer.alloc(2); size.writeUInt16BE(wrapped.length);
  const part = `${file}.part`;
  const out = fs.createWriteStream(part, { mode: 0o600 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const gzip = zlib.createGzip();
  try {
    out.write(Buffer.concat([MAGIC, size, wrapped, iv]));
    const stored = pipeline(gzip, cipher, out, { end: false });
    stored.catch((err) => gzip.destroy(err));
    const put = async (line: string) => { if (!gzip.write(line + '\n')) await once(gzip, 'drain'); };
    const counts: Counts = {};
    for (const { name, type } of await db.listCollections().toArray()) {
      if (type === 'view' || name.startsWith('system.')) continue;
      const from = db.collection(name);
      await put(JSON.stringify({ $collection: name, indexes: await from.indexes() }));
      let count = 0;
      for await (const doc of from.find({}, { batchSize: 100 })) { await put(EJSON.stringify(doc, { relaxed: false })); count++; }
      await put(JSON.stringify({ $end: name, count }));
      counts[name] = count;
    }
    gzip.end();
    await stored;
    out.end(cipher.getAuthTag());
    await once(out, 'finish');
    await fs.promises.rename(part, file);
    return counts;
  } catch (err) {
    out.destroy();
    await fs.promises.rm(part, { force: true });
    throw err;
  }
}

/** The data of a backup, decrypted. An error at its end means that not a byte of it can be trusted. */
async function open(file: string, privateKey: string, passphrase?: string): Promise<{ from: Readable; decipher: crypto.DecipherGCM }> {
  const handle = await fs.promises.open(file);
  try {
    const { size } = await handle.stat();
    const read = async (at: number, length: number) => (await handle.read(Buffer.alloc(length), 0, length, at)).buffer;
    if (size < MAGIC.length + 2 || !(await read(0, MAGIC.length)).equals(MAGIC)) throw new Error('This is not a VoidBox backup.');
    const wrappedSize = (await read(MAGIC.length, 2)).readUInt16BE();
    const start = MAGIC.length + 2 + wrappedSize + IV;
    if (size <= start + TAG) throw new Error('This backup is cut off.');
    const key = crypto.privateDecrypt({ key: privateKey, passphrase, ...padding }, await read(MAGIC.length + 2, wrappedSize));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, await read(start - IV, IV));
    decipher.setAuthTag(await read(size - TAG, TAG));
    return { from: fs.createReadStream(file, { start, end: size - TAG - 1 }), decipher };
  } finally { await handle.close(); }
}

/** Puts a backup into an empty database. Nothing is written before the whole file was checked. */
export async function restore(db: Db, file: string, privateKey: string, passphrase?: string): Promise<Counts> {
  if ((await db.listCollections().toArray()).some((c) => !c.name.startsWith('system.'))) throw new Error('The database to restore into is not empty. Nothing was changed.');
  const check = await open(file, privateKey, passphrase);
  await pipeline(check.from, check.decipher, new Writable({ write(_chunk, _enc, done) { done(); } }));

  const { from, decipher } = await open(file, privateKey, passphrase);
  const counts: Counts = {};
  let name = '', indexes: any[] = [], batch: any[] = [], bytes = 0, count = 0;
  const flush = async () => { if (batch.length) await db.collection(name).insertMany(batch); batch = []; bytes = 0; };
  await pipeline(from, decipher, zlib.createGunzip(), async (text) => {
    for await (const line of readline.createInterface({ input: text as unknown as Readable, crlfDelay: Infinity })) {
      if (line.startsWith('{"$collection":')) {
        ({ $collection: name, indexes } = JSON.parse(line)); count = 0;
        await db.createCollection(name);
      } else if (line.startsWith('{"$end":')) {
        await flush();
        const there = await db.collection(name).countDocuments();
        if (JSON.parse(line).count !== count || there !== count) throw new Error(`${name}: ${there} of ${JSON.parse(line).count} documents arrived.`);
        // After the count: an index that ends old documents starts deleting at once.
        const made = indexes.filter((i) => i.name !== '_id_').map(({ v: _v, ns: _ns, ...i }) => i);
        if (made.length) await db.collection(name).createIndexes(made);
        counts[name] = count; name = '';
      } else {
        batch.push(EJSON.parse(line, { relaxed: false })); count++; bytes += line.length;
        if (bytes > 4 * 1024 ** 2 || batch.length >= 500) await flush();
      }
    }
  });
  if (name) throw new Error(`The backup ends in the middle of ${name}.`);
  return counts;
}
