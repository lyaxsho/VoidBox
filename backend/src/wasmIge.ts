/**
 * wasmIge.ts
 *
 * Swaps GramJS's AES-256-IGE (MTProto message encryption) for mtcute's WASM build.
 *
 * Measured on the Azure B2ats_v2 VM (512 KB parts, 2026-12-10):
 *   pure JS (@cryptography/aes)      35.9 MB/s   28.9 ms CPU per MB
 *   old NativeIGE (per-block OpenSSL) 12.7 MB/s   89.2 ms CPU per MB
 *   mtcute WASM (SIMD)              159.7 MB/s    6.4 ms CPU per MB
 * End to end, a 200 MB upload/download through Telegram went from
 * 7.6 / 9.0 MB/s (NativeIGE) to 18.2 / 17.1 MB/s (WASM).
 *
 * WHY PATCH telegram/crypto/IGE (and not @cryptography/aes)
 * GramJS's crypto/IGE.js destructures `IGE` from @cryptography/aes when it loads, and
 * ESM hoists `import 'telegram'` above any patch call, so patching @cryptography/aes
 * never reached GramJS. GramJS's own callers (MTProtoState, Authenticator) read
 * `IGE_1.IGE` at call time, so replacing that export works whatever the import order.
 *
 * Output is byte-identical to the pure-JS implementation (verified by the benchmark).
 */
import fs from 'fs';
import crypto from 'crypto';
import { createRequire } from 'module';
import * as wasm from '@mtcute/wasm';

const _require = createRequire(import.meta.url);

class WasmIGE {
  constructor(private key: Buffer, private iv: Buffer) {}

  encryptIge(plainText: Buffer): Buffer {
    const padding = plainText.length % 16;
    if (padding) plainText = Buffer.concat([plainText, crypto.randomBytes(16 - padding)]);
    return Buffer.from(wasm.ige256Encrypt(plainText, this.key, this.iv));
  }

  decryptIge(cipherText: Buffer): Buffer {
    return Buffer.from(wasm.ige256Decrypt(cipherText, this.key, this.iv));
  }
}

let patched = false;

/** Call once per thread (main thread and each upload worker). Safe to call again. */
export function patchGramJsCrypto(): void {
  if (patched) return;
  try {
    const file = wasm.SIMD_AVAILABLE ? '@mtcute/wasm/mtcute-simd.wasm' : '@mtcute/wasm/mtcute.wasm';
    wasm.initSync(new WebAssembly.Module(fs.readFileSync(_require.resolve(file))));

    // Self-test against a known-good round trip before trusting it.
    const key = crypto.randomBytes(32), iv = crypto.randomBytes(32), data = crypto.randomBytes(4096);
    const probe = new WasmIGE(key, iv);
    if (!probe.decryptIge(probe.encryptIge(data)).equals(data)) throw new Error('self-test failed');

    _require('telegram/crypto/IGE').IGE = WasmIGE;
    patched = true;
    console.log(`[wasm-ige] GramJS AES-IGE → mtcute WASM${wasm.SIMD_AVAILABLE ? ' (SIMD)' : ''}`);
  } catch (err: any) {
    console.warn('[wasm-ige] Patch failed, staying on pure-JS AES:', err?.message);
  }
}
