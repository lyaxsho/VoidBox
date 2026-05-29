import { createRequire } from 'module';
const _require = createRequire(import.meta.url);
const { IGE } = _require('@cryptography/aes');
import crypto from 'crypto';

const key = crypto.randomBytes(32);
const iv = crypto.randomBytes(32);

const ige1 = new IGE(key, iv);
const data1 = crypto.randomBytes(64);
const data2 = crypto.randomBytes(64);

console.log('Testing statefulness of @cryptography/aes IGE...');

const enc1_a = ige1.encrypt(data1);
const enc1_b = ige1.encrypt(data2);

const ige2 = new IGE(key, iv);
const enc2_all = ige2.encrypt(Buffer.concat([data1, data2]));

const matchAll = Buffer.from(enc2_all).equals(Buffer.concat([Buffer.from(enc1_a), Buffer.from(enc1_b)]));
console.log(`Stateful match (two separate encrypts vs one combined encrypt): ${matchAll ? 'YES' : 'NO'}`);

console.log('ige1 internal properties:', ige1);
process.exit(0);
