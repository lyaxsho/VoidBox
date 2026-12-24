/** Passphrases → keys (Argon2id from hash-wasm) and the wrapped keys the server or a recovery file holds. */
import { argon2id } from 'hash-wasm';
import { fromB64, hkdf, open, random, ready, seal, toB64, VaultCryptoError } from './crypto.ts';

/** A key locked with a passphrase. Safe to store anywhere; m is KiB. */
export interface Slot { v: 1; salt: string; m: number; t: number; box: string }
const M = 64 * 1024, T = 3;
const te = new TextEncoder();

export type Kdf = (pass: string, salt: Uint8Array, m: number, t: number) => Promise<Uint8Array>;
export const kdf: Kdf = (pass, salt, m, t) =>
  argon2id({ password: te.encode(pass.normalize('NFKC')), salt, parallelism: 1, iterations: t, memorySize: m, hashLength: 32, outputType: 'binary' });

/** Base64 of exactly this many bytes. */
const sized = (s: unknown, bytes: number) => { try { return typeof s === 'string' && s.length <= bytes * 2 && fromB64(s).length === bytes; } catch { return false; } };
export async function lockKey(key: Uint8Array, pass: string, what: string, derive: Kdf = kdf): Promise<Slot> {
  await ready();
  const salt = random(16);
  const kek = await derive(pass, salt, M, T);
  const slot: Slot = { v: 1, salt: toB64(salt), m: M, t: T, box: toB64(seal(kek, key, te.encode(what))) };
  kek.fill(0);
  return slot;
}
export async function unlockKey(slot: Slot, pass: string, what: string, derive: Kdf = kdf): Promise<Uint8Array> {
  await ready();
  // The numbers come from outside: they may ask for what lockKey uses (it never used more), not for minutes of work.
  const whole = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  if (slot?.v !== 1 || !whole(slot.m, 8192, M) || !whole(slot.t, 1, T) || !sized(slot.salt, 16) || !sized(slot.box, 72)) throw new VaultCryptoError('Unknown key format');
  const kek = await derive(pass, fromB64(slot.salt), slot.m, slot.t);
  try { return open(kek, fromB64(slot.box), te.encode(what)); } finally { kek.fill(0); }
}

export const MASTER = 'voidbox/master/v1';
export const RECOVERY = 'voidbox/recovery/v1';
export const fileSlot = (fileId: string) => `voidbox/file-slot/v1/${fileId}`;

/** Proves to the server that a new wrapped key holds the same master key (it can't be turned back into it). */
export const verifier = async (master: Uint8Array) => toB64(await hkdf(master, new Uint8Array(32), 'voidbox/verifier/v1'));

export interface RecoveryFile { format: 'voidbox-recovery'; v: 1; created: string; slot: Slot }
export const cleanPhrase = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
export function parseRecovery(text: string): RecoveryFile {
  try {
    const f = JSON.parse(text);
    if (f?.format === 'voidbox-recovery' && f.v === 1 && f.slot?.box) return f;
  } catch { /* below */ }
  throw new VaultCryptoError('This is not a VoidBox recovery file');
}
