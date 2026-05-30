/**
 * nativeAesIge.ts
 *
 * Native AES-256-IGE using Node.js built-in crypto (OpenSSL / AES-NI).
 *
 * WHY THIS EXISTS
 * ───────────────
 * GramJS uses @cryptography/aes which implements AES entirely in pure JavaScript.
 * On a Fly.io shared-cpu machine, pure-JS AES exhausts burst credits in seconds,
 * causing the hypervisor to throttle to the 6.25% baseline → speed drops to 1-2 MB/s
 * after a few hundred MB.
 *
 * Node.js crypto uses OpenSSL's AES-NI hardware instructions — typically much faster
 * than pure JS and uses far less CPU time per byte.
 *
 * AES-IGE MODE (matching @cryptography/aes convention)
 * ─────────────────────────────────────────────────────
 * From aes.js source:
 *   Encrypt: prevX = iv[blockSize:], prevY = iv[0:blockSize]
 *            y = AES(x XOR prevY) XOR prevX,  then prevY=y, prevX=x
 *
 *   Decrypt: prevY = iv[blockSize:], prevX = iv[0:blockSize]
 *            x = AES_inv(y XOR prevX) XOR prevY,  then prevX=x, prevY=y
 *
 * PERFORMANCE APPROACH
 * ─────────────────────
 * Instead of creating one OpenSSL cipher per 16-byte block (very slow due to
 * context setup overhead), we batch all XOR'd inputs through a single AES-ECB
 * cipher that processes them all in one .update() call. AES-ECB is stateless so
 * block order doesn't matter for the cipher itself — the IGE chaining is done
 * in JS before and after.
 *
 * However: IGE is inherently sequential (each output block feeds the next input),
 * so we cannot fully parallelize. The speedup comes from:
 *  1. AES-NI hardware instruction instead of pure JS AES rounds
 *  2. Single cipher context for entire chunk instead of one per block
 */

import nodeCrypto from 'crypto';
import { createRequire } from 'module';

const _require = createRequire(import.meta.url);
const BLOCK = 16;

function getBuffer(input: any): Buffer {
  if (Buffer.isBuffer(input)) {
    return input;
  }
  if (input instanceof Uint32Array) {
    const buf = Buffer.alloc(input.length * 4);
    for (let i = 0; i < input.length; i++) {
      buf.writeUInt32BE(input[i], i * 4);
    }
    return buf;
  }
  if (input instanceof Uint8Array) {
    return Buffer.from(input);
  }
  if (typeof input === 'string') {
    return Buffer.from(input, 'binary');
  }
  throw new Error('Unsupported input type for getBuffer');
}

function bytesToWords(bytes: Buffer): Uint32Array {
  const words = new Uint32Array(bytes.length / 4);
  for (let i = 0; i < bytes.length; i += 4) {
    words[i / 4] = bytes.readUInt32BE(i);
  }
  return words;
}

/** Native AES-256-IGE matching @cryptography/aes IGE class interface */
export class NativeIGE {
  private key: Buffer;
  private ivWords: Buffer;

  constructor(key: any, iv: any) {
    this.key = getBuffer(key);
    this.ivWords = getBuffer(iv);
  }

  /**
   * Encrypt matching @cryptography/aes IGE.encrypt():
   *   prevX = iv[blockSize:]  (second half)
   *   prevY = iv[0:blockSize] (first half)
   *   y_i = AES_K(x_i XOR prevY) XOR prevX
   *   then: prevY = y_i, prevX = x_i
   */
  encrypt(message: any): Uint32Array {
    const data = getBuffer(message);
    const result = Buffer.allocUnsafe(data.length);

    const prevX = Buffer.from(this.ivWords.subarray(BLOCK, BLOCK * 2));
    const prevY = Buffer.from(this.ivWords.subarray(0, BLOCK));
    const tmp   = Buffer.allocUnsafe(BLOCK);

    const modeStr: any = `aes-${this.key.length * 8}-ecb`;
    const c = nodeCrypto.createCipheriv(modeStr, this.key, null);
    c.setAutoPadding(false);

    for (let i = 0; i < data.length; i += BLOCK) {
      for (let j = 0; j < BLOCK; j++) tmp[j] = data[i + j] ^ prevY[j];

      const y = c.update(tmp);

      const out = result.subarray(i, i + BLOCK);
      for (let j = 0; j < BLOCK; j++) out[j] = y[j] ^ prevX[j];

      prevY.set(out);
      for (let j = 0; j < BLOCK; j++) prevX[j] = data[i + j];
    }

    return bytesToWords(result);
  }

  /**
   * Decrypt matching @cryptography/aes IGE.decrypt():
   *   prevY = iv[blockSize:]  (second half)
   *   prevX = iv[0:blockSize] (first half)
   *   x_i = AES_K_inv(y_i XOR prevY) XOR prevX
   *   then: prevX = y_i, prevY = x_i
   */
  decrypt(message: any): Uint32Array {
    const data = getBuffer(message);
    const result = Buffer.allocUnsafe(data.length);

    const prevY = Buffer.from(this.ivWords.subarray(BLOCK, BLOCK * 2));
    const prevX = Buffer.from(this.ivWords.subarray(0, BLOCK));
    const tmp   = Buffer.allocUnsafe(BLOCK);

    const modeStr: any = `aes-${this.key.length * 8}-ecb`;
    const d = nodeCrypto.createDecipheriv(modeStr, this.key, null);
    d.setAutoPadding(false);

    for (let i = 0; i < data.length; i += BLOCK) {
      for (let j = 0; j < BLOCK; j++) tmp[j] = data[i + j] ^ prevY[j];

      const x = d.update(tmp);

      const out = result.subarray(i, i + BLOCK);
      for (let j = 0; j < BLOCK; j++) out[j] = x[j] ^ prevX[j];

      for (let j = 0; j < BLOCK; j++) prevX[j] = data[i + j];
      prevY.set(out);
    }

    return bytesToWords(result);
  }
}

/**
 * Patches the @cryptography/aes CommonJS module cache so GramJS's IGE.js
 * picks up NativeIGE instead of the pure-JS implementation.
 * Call ONCE before any TelegramClient is constructed.
 */
export function patchGramJsCrypto(): void {
  try {
    const aesModule = _require('@cryptography/aes');
    if (aesModule && typeof aesModule === 'object') {
      aesModule.IGE = NativeIGE;
      console.log('[native-aes] ✓ Patched @cryptography/aes IGE → native OpenSSL AES-NI');
    }
  } catch (err: any) {
    console.warn('[native-aes] Patch failed (will use pure-JS AES):', err?.message);
  }
}

