/**
 * Makes the two keys of the backups. Run it on your own computer, never on the server:
 *
 *   node dist/scripts/backupKey.js --out <folder>
 *
 * backup-public.pem   goes to the server; it can only close backups
 * backup-private.pem  opens them, together with the passphrase. Without both, every backup is lost.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { askHidden } from './askHidden.js';

const { out } = parseArgs({ options: { out: { type: 'string' } } }).values;
try {
  if (!out) throw new Error('usage: --out <folder>');
  fs.mkdirSync(out, { recursive: true });
  const [secret, open] = ['backup-private.pem', 'backup-public.pem'].map((n) => path.resolve(out, n));
  for (const f of [secret, open]) if (fs.existsSync(f)) throw new Error(`${f} is already there. A new key does not open older backups.`);
  const passphrase = process.env.BACKUP_PASSPHRASE ?? await askHidden('Choose a passphrase (at least 14 characters, for example five random words): ');
  if (passphrase.length < 14) throw new Error('That passphrase is too short.');
  if (process.env.BACKUP_PASSPHRASE === undefined && await askHidden('The same again: ') !== passphrase) throw new Error('The two were not the same.');
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 4096, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase } });
  fs.writeFileSync(secret, pair.privateKey, { mode: 0o600, flag: 'wx' });
  fs.writeFileSync(open, pair.publicKey, { flag: 'wx' });
  console.log(`Keep safe, in two places:  ${secret}\nFor the server:            ${open}`);
} catch (err: any) {
  console.error('NO KEY MADE:', err?.message);
  process.exitCode = 1;
}
