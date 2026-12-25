/**
 * Looks into an encrypted backup, or puts it into an EMPTY database. It never touches MONGODB_URL.
 *
 *   node dist/scripts/restore.js --key backup-private.pem --file voidbox-2026-01-31.vbk           only checks the file
 *   node dist/scripts/restore.js --key backup-private.pem --file voidbox-2026-01-31.vbk --into    asks where to, and restores
 *
 * It asks for the passphrase and the address, so that neither stays in the history of the terminal.
 * A script gives them as BACKUP_PASSPHRASE and RESTORE_TO.
 */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { checkBackup, reason, restore, type Counts } from '../backup.js';
import { askHidden } from './askHidden.js';

const { key, file, into } = parseArgs({ options: { key: { type: 'string' }, file: { type: 'string' }, into: { type: 'boolean' } } }).values;
try {
  if (!key || !file) throw new Error('usage: --key <private key file> --file <backup> [--into]');
  const privateKey = fs.readFileSync(key, 'utf8');
  const passphrase = process.env.BACKUP_PASSPHRASE ?? await askHidden('Passphrase of the key: ');
  let counts: Counts;
  if (into) {
    const to = process.env.RESTORE_TO ?? await askHidden('Address of the EMPTY database: ');
    await mongoose.connect(to, { autoIndex: false, autoCreate: false });
    counts = await restore(mongoose.connection.db!, file, privateKey, passphrase);
  } else counts = await checkBackup(file, privateKey, passphrase);
  for (const [name, n] of Object.entries(counts)) console.log(`${name}: ${n}`);
  console.log(into ? 'Restore done: every collection has as many documents as the backup.' : 'This backup is complete and your key opens it. Nothing was written anywhere.');
} catch (err: any) {
  console.error(into ? 'RESTORE FAILED:' : 'CHECK FAILED:', reason(err));
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
