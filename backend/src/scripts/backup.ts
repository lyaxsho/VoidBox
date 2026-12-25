/**
 * Encrypted copy of the database (MONGODB_URL) into a new file. Reads only.
 *
 *   node dist/scripts/backup.js --key backup-public.pem --out voidbox.vbk
 *
 * The keys are made once, on the owner's own computer; only the public one goes to the server:
 *   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -aes-256-cbc -out backup-private.pem
 *   openssl pkey -in backup-private.pem -pubout -out backup-public.pem
 */
import '../env.js';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { backUp } from '../backup.js';

const { key, out } = parseArgs({ options: { key: { type: 'string' }, out: { type: 'string' } } }).values;
try {
  if (!key || !out) throw new Error('usage: --key <public key file> --out <new file>');
  if (fs.existsSync(out)) throw new Error(`${out} is already there.`);
  await mongoose.connect(process.env.MONGODB_URL!, { autoIndex: false, autoCreate: false });
  const counts = await backUp(mongoose.connection.db!, fs.readFileSync(key, 'utf8'), out);
  console.log(`Backup done: ${Object.values(counts).reduce((a, b) => a + b, 0)} documents in ${Object.keys(counts).length} collections, ${fs.statSync(out).size} bytes.`);
} catch (err: any) {
  console.error('BACKUP FAILED:', err?.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
