/**
 * Puts an encrypted backup into an EMPTY database. It never touches MONGODB_URL: the target is named in RESTORE_TO.
 *
 *   RESTORE_TO=mongodb://127.0.0.1:27017/try BACKUP_PASSPHRASE=... node dist/scripts/restore.js --key backup-private.pem --file voidbox.vbk
 */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { restore } from '../backup.js';

const { key, file } = parseArgs({ options: { key: { type: 'string' }, file: { type: 'string' } } }).values;
try {
  if (!key || !file || !process.env.RESTORE_TO) throw new Error('usage: RESTORE_TO=<empty database> --key <private key file> --file <backup>');
  await mongoose.connect(process.env.RESTORE_TO, { autoIndex: false, autoCreate: false });
  const counts = await restore(mongoose.connection.db!, file, fs.readFileSync(key, 'utf8'), process.env.BACKUP_PASSPHRASE);
  for (const [name, n] of Object.entries(counts)) console.log(`${name}: ${n}`);
  console.log('Restore done: every collection has as many documents as the backup.');
} catch (err: any) {
  console.error('RESTORE FAILED:', err?.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
