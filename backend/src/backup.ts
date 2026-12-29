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
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StringDecoder } from 'node:string_decoder';
import zlib from 'node:zlib';
import mongoose from 'mongoose';

type Db = NonNullable<typeof mongoose.connection.db>;
const { EJSON } = mongoose.mongo.BSON;
const MAGIC = Buffer.from('VBK1'), IV = 12, TAG = 16;
const padding = { padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
export type Counts = Record<string, number>;

/** Writes the backup to `file`, which exists only once it is complete. */
export async function backUp(db: Db, publicKey: string, file: string): Promise<Counts> {
  // It would work, and leave the key that opens every backup on the server.
  if (publicKey.includes('PRIVATE KEY')) throw new Error('This is the private key. The server gets only the public one.');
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
    // A fast database failure can precede the asynchronous opening of the file.
    const closed = out.closed ? Promise.resolve() : new Promise<void>(resolve => out.once('close', resolve));
    gzip.destroy();
    out.destroy();
    await closed;
    await fs.promises.rm(part, { force: true });
    throw err;
  }
}

/** The data of a backup, decrypted. An error at its end means that not a byte of it can be trusted. */
async function open(file: string, privateKey: string, passphrase?: string): Promise<{ from: Readable; decipher: crypto.DecipherGCM }> {
  let opener: crypto.KeyObject;
  try { opener = crypto.createPrivateKey({ key: privateKey, passphrase }); } catch { throw new Error('The key file could not be opened. Check the passphrase, and that it is the private key.'); }
  const handle = await fs.promises.open(file);
  try {
    const { size } = await handle.stat();
    const read = async (at: number, length: number) => (await handle.read(Buffer.alloc(length), 0, length, at)).buffer;
    if (size < MAGIC.length + 2 || !(await read(0, MAGIC.length)).equals(MAGIC)) throw new Error('This is not a VoidBox backup.');
    const wrappedSize = (await read(MAGIC.length, 2)).readUInt16BE();
    const start = MAGIC.length + 2 + wrappedSize + IV;
    if (size <= start + TAG) throw new Error('This backup is cut off.');
    const wrapped = await read(MAGIC.length + 2, wrappedSize);
    let key: Buffer;
    try { key = crypto.privateDecrypt({ key: opener, ...padding }, wrapped); } catch { throw new Error('This key does not open this backup.'); }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, await read(start - IV, IV));
    decipher.setAuthTag(await read(size - TAG, TAG));
    return { from: fs.createReadStream(file, { start, end: size - TAG - 1 }), decipher };
  } finally { await handle.close(); }
}

async function* lines(from: AsyncIterable<Buffer>): AsyncGenerator<string> {
  const utf8 = new StringDecoder('utf8');
  let parts: string[] = [];
  for await (const chunk of from) {
    const pieces = utf8.write(chunk).split('\n');
    parts.push(pieces[0]);
    for (const next of pieces.slice(1)) { yield parts.join(''); parts = [next]; }
  }
  if (parts.join('') + utf8.end()) throw new Error('The backup ends in the middle of a line.');
}

interface Reader { start(name: string, indexes: any[]): Promise<void>; doc(line: string): Promise<void> | void; end(name: string, count: number): Promise<void> }
async function readThrough(file: string, privateKey: string, passphrase: string | undefined, to?: Reader): Promise<Counts> {
  const { from, decipher } = await open(file, privateKey, passphrase);
  const counts: Counts = {};
  let name = '', count = 0;
  await pipeline(from, decipher, zlib.createGunzip(), async (text: AsyncIterable<Buffer>) => {
    for await (const line of lines(text)) {
      if (line.startsWith('{"$collection":')) {
        const head = JSON.parse(line);
        name = head.$collection; count = 0;
        await to?.start(name, head.indexes);
      } else if (line.startsWith('{"$end":')) {
        const told = JSON.parse(line).count;
        if (told !== count) throw new Error(`${name}: ${count} of ${told} documents are in the backup.`);
        await to?.end(name, count);
        counts[name] = count; name = '';
      } else {
        count++;
        if (to) await to.doc(line); else JSON.parse(line);
      }
    }
  });
  if (name) throw new Error(`The backup ends in the middle of ${name}.`);
  return counts;
}

/** Reads a whole backup and says what is in it. Needs no database. */
export async function checkBackup(file: string, privateKey: string, passphrase?: string): Promise<Counts> {
  (await open(file, privateKey, passphrase)).from.destroy(); // a wrong key says so itself
  try { return await readThrough(file, privateKey, passphrase); } catch { throw new Error('This backup is damaged. Use the one of another day.'); }
}

/** Puts a backup into an empty database. Nothing is written before the whole file was checked. */
export async function restore(db: Db, file: string, privateKey: string, passphrase?: string): Promise<Counts> {
  if ((await db.listCollections().toArray()).some((c) => !c.name.startsWith('system.'))) throw new Error('The database to restore into is not empty. Nothing was changed.');
  await checkBackup(file, privateKey, passphrase);
  let into = '', indexes: any[] = [], batch: any[] = [], bytes = 0;
  const flush = async () => { if (batch.length) await db.collection(into).insertMany(batch); batch = []; bytes = 0; };
  return readThrough(file, privateKey, passphrase, {
    async start(name, list) { into = name; indexes = list; await db.createCollection(name); },
    async doc(line) {
      batch.push(EJSON.parse(line, { relaxed: false })); bytes += line.length;
      if (bytes > 4 * 1024 ** 2 || batch.length >= 500) await flush();
    },
    async end(name, count) {
      await flush();
      const there = await db.collection(name).countDocuments();
      if (there !== count) throw new Error(`${name}: ${there} of ${count} documents arrived.`);
      // After the count: an index that ends old documents starts deleting at once.
      const made = indexes.filter((i) => i.name !== '_id_').map(({ v: _v, ns: _ns, ...i }) => i);
      if (made.length) await db.collection(name).createIndexes(made);
    },
  });
}

/** What went wrong, without any address in it: a database address holds its password. */
export const reason = (err: any) => String(err?.message ?? err).replace(/\S*(:\/\/|@)\S*/g, '[address hidden]');
