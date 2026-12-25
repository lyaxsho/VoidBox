/**
 * Vault file format and keys. Used by the page, the service worker and the tests, so nothing here
 * touches the DOM. Primitives come from libsodium (XChaCha20-Poly1305) and WebCrypto (HKDF-SHA256).
 *
 * passphrase ─Argon2id→ KEK ─wraps→ master key (random, never leaves the browser in clear)
 * master key + the file's salt ─HKDF→ file key ─HKDF→ meta key (name, type, notes, thumbnail)
 *
 * Stored file = HEADER_BYTES header, then 64 KiB chunks, each followed by its 16-byte tag.
 *   prelude (76): "VBX1" | flags 0 | chunk log2 (16) | 0 0 | file id 16 | salt 32 | nonce prefix 20
 *   meta box    : nonce 24 | sealed JSON {name,type,size}, padded so its length says nothing
 * Chunk nonce = prefix (20) + counter (4, big endian; top bit set on the last chunk). Every seal is
 * bound to the whole prelude, so chunks can't be reordered, cut off, or moved to another file.
 */
import sodium from 'libsodium-wrappers';

export const CHUNK = 64 * 1024;
export const TAG = 16;
export const PRELUDE_BYTES = 76;
export const HEADER_BYTES = 2048;
const NONCE = 24;
const META_PLAIN = HEADER_BYTES - PRELUDE_BYTES - NONCE - TAG;
const FINAL_BIT = 0x80000000;

/** `note`: written on the Notes page (the server only sees an encrypted drop). */
export interface FileMeta {
  name: string; type: string; size: number; notes?: string; note?: boolean;
  /** For the owner only: sealed once more with the master key, so a file's own passphrase doesn't open it (sealText). */
  own?: { head: string; box: string };
}
export class VaultCryptoError extends Error {}
export const ready = () => sodium.ready;

const te = new TextEncoder();
const td = new TextDecoder();
type Bytes = Uint8Array;
export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));
export function toB64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(s: string): Bytes {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const wipe = (...keys: (Uint8Array | null | undefined)[]) => keys.forEach((k) => k?.fill(0));

export async function hkdf(key: Uint8Array, salt: Uint8Array, info: string): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', key as Bytes, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as Bytes, info: te.encode(info) }, k, 256));
}

/** nonce | ciphertext, with a fresh random nonce. */
export function seal(key: Uint8Array, plain: Uint8Array, aad: Uint8Array): Bytes {
  const nonce = random(NONCE);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, aad, null, nonce, key);
  const out = new Uint8Array(NONCE + ct.length);
  out.set(nonce); out.set(ct, NONCE);
  return out;
}
export function open(key: Uint8Array, box: Uint8Array, aad: Uint8Array): Uint8Array {
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, box.subarray(NONCE), aad, box.subarray(0, NONCE), key);
  } catch { throw new VaultCryptoError('Wrong key, or the data was changed'); }
}

// ── Per file ──

export function newPrelude(): Bytes {
  const p = new Uint8Array(PRELUDE_BYTES);
  p.set([0x56, 0x42, 0x58, 0x31, 0, 16, 0, 0]);
  p.set(random(16 + 32 + 20), 8);
  return p;
}
export function checkPrelude(p: Uint8Array) {
  if (p.length !== PRELUDE_BYTES || td.decode(p.subarray(0, 4)) !== 'VBX1' || p[4] !== 0 || p[5] !== 16) throw new VaultCryptoError('Not a VoidBox encrypted file');
}
export const fileIdOf = (p: Uint8Array) => Array.from(p.subarray(8, 24), (b) => b.toString(16).padStart(2, '0')).join('');
const saltOf = (p: Uint8Array) => p.subarray(24, 56);
export const fileKeyFor = (master: Uint8Array, prelude: Uint8Array) => { checkPrelude(prelude); return hkdf(master, saltOf(prelude), 'voidbox/file/v1'); };
const metaKeyFor = (fileKey: Uint8Array, prelude: Uint8Array) => hkdf(fileKey, saltOf(prelude), 'voidbox/meta/v1');

const metaAad = (prelude: Uint8Array, what: string) => { const w = te.encode(what); const a = new Uint8Array(prelude.length + w.length); a.set(prelude); a.set(w, prelude.length); return a; };
/** Name, type, size and notes; `pad` = fixed plaintext length (the copy inside the stored file). */
export async function sealMeta(fileKey: Uint8Array, prelude: Uint8Array, meta: FileMeta, pad = 0): Promise<Bytes> {
  let plain = te.encode(JSON.stringify(meta));
  // Lengths are rounded up, so a sealed name doesn't tell how long it is.
  const size = pad || Math.ceil(plain.length / 256) * 256;
  if (plain.length > size) throw new VaultCryptoError('File name too long');
  const padded = new Uint8Array(size).fill(0x20);
  padded.set(plain);
  return seal(await metaKeyFor(fileKey, prelude), padded, metaAad(prelude, 'meta'));
}
export async function openMeta(fileKey: Uint8Array, prelude: Uint8Array, box: Uint8Array): Promise<FileMeta> {
  const m = JSON.parse(td.decode(open(await metaKeyFor(fileKey, prelude), box, metaAad(prelude, 'meta'))));
  return { name: String(m.name), type: String(m.type || 'application/octet-stream'), size: Number(m.size), ...(m.notes && { notes: String(m.notes) }), ...(m.note && { note: true }),
    ...(typeof m.own?.head === 'string' && typeof m.own?.box === 'string' && { own: { head: m.own.head, box: m.own.box } }) };
}
export async function sealThumb(fileKey: Uint8Array, prelude: Uint8Array, dataUrl: string): Promise<Bytes> {
  return seal(await metaKeyFor(fileKey, prelude), te.encode(dataUrl), metaAad(prelude, 'thumb'));
}
export async function openThumb(fileKey: Uint8Array, prelude: Uint8Array, box: Uint8Array): Promise<string> {
  return td.decode(open(await metaKeyFor(fileKey, prelude), box, metaAad(prelude, 'thumb')));
}

/** A text kept on this device, e.g. an unsaved note: readable with the master key only. */
export async function sealText(master: Uint8Array, text: string): Promise<{ head: string; box: string }> {
  const prelude = newPrelude(), key = await fileKeyFor(master, prelude);
  return { head: toB64(prelude), box: toB64(seal(await metaKeyFor(key, prelude), te.encode(text), metaAad(prelude, 'text'))) };
}
export async function openText(master: Uint8Array, s: { head: string; box: string }): Promise<string> {
  const prelude = fromB64(s.head), key = await fileKeyFor(master, prelude);
  return td.decode(open(await metaKeyFor(key, prelude), fromB64(s.box), metaAad(prelude, 'text')));
}

export async function buildHeader(fileKey: Uint8Array, prelude: Uint8Array, meta: FileMeta): Promise<Bytes> {
  const out = new Uint8Array(HEADER_BYTES);
  out.set(prelude);
  out.set(await sealMeta(fileKey, prelude, { name: meta.name, type: meta.type, size: meta.size }, META_PLAIN), PRELUDE_BYTES);
  return out;
}
export function splitHeader(header: Uint8Array): { prelude: Uint8Array; box: Uint8Array } {
  if (header.length !== HEADER_BYTES) throw new VaultCryptoError('Not a VoidBox encrypted file');
  const prelude = header.slice(0, PRELUDE_BYTES);
  checkPrelude(prelude);
  return { prelude, box: header.slice(PRELUDE_BYTES) };
}

// ── Chunks ──

const chunksIn = (plain: number) => Math.max(1, Math.ceil(plain / CHUNK));
export const storedSize = (plain: number) => HEADER_BYTES + plain + chunksIn(plain) * TAG;
/** Plain size of a stored file; throws when no whole file has that length. */
export function plainSize(stored: number): number {
  const body = stored - HEADER_BYTES;
  const n = Math.ceil(body / (CHUNK + TAG));
  const plain = body - n * TAG;
  if (body < TAG || plain < 0 || storedSize(plain) !== stored) throw new VaultCryptoError('The stored file is incomplete');
  return plain;
}

function chunkNonce(prelude: Uint8Array, i: number, final: boolean): Uint8Array {
  if (i >= FINAL_BIT) throw new VaultCryptoError('File too large');
  const n = new Uint8Array(NONCE);
  n.set(prelude.subarray(56, 76));
  new DataView(n.buffer).setUint32(20, final ? (i | FINAL_BIT) >>> 0 : i);
  return n;
}
export const sealChunk = (key: Uint8Array, prelude: Uint8Array, i: number, final: boolean, plain: Uint8Array) =>
  sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, prelude, null, chunkNonce(prelude, i, final), key);
export function openChunk(key: Uint8Array, prelude: Uint8Array, i: number, final: boolean, ct: Uint8Array): Uint8Array {
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ct, prelude, chunkNonce(prelude, i, final), key);
  } catch { throw new VaultCryptoError('The stored file was changed or is damaged'); }
}

/**
 * A file seen as its encrypted bytes, produced on demand: any range can be asked for again and gives
 * the same bytes, so a lost upload chunk or a pause simply re-reads it. One prelude (random nonce
 * prefix) belongs to exactly one plain file; the browser refuses to read a File changed on disk.
 */
export class EncryptedSource {
  readonly name: string;
  readonly type = 'application/octet-stream';
  readonly size: number;
  readonly lastModified = 0;
  readonly prelude: Bytes;
  readonly meta: FileMeta;
  private file: Blob;
  private key: Uint8Array;
  private header: Bytes;
  private constructor(file: Blob, key: Uint8Array, prelude: Bytes, header: Bytes, meta: FileMeta) {
    this.file = file; this.key = key; this.prelude = prelude; this.header = header; this.meta = meta;
    this.size = storedSize(file.size);
    this.name = `encrypted-${fileIdOf(prelude).slice(0, 12)}.vbx`;
  }
  static async create(master: Uint8Array, file: Blob, meta: FileMeta): Promise<EncryptedSource> {
    await ready();
    const prelude = newPrelude();
    const key = await fileKeyFor(master, prelude);
    return new EncryptedSource(file, key, prelude, await buildHeader(key, prelude, meta), meta);
  }
  /** New text for a file that exists: the same key, so its passphrase and everything sealed with it stay good, and nonces of its own. */
  static async again(key: Uint8Array, head: Uint8Array, file: Blob, meta: FileMeta): Promise<EncryptedSource> {
    await ready();
    const prelude = head.slice();
    prelude.set(random(20), 56);
    checkPrelude(prelude);
    return new EncryptedSource(file, key, prelude, await buildHeader(key, prelude, meta), meta);
  }
  async read(start: number, end: number): Promise<Blob> {
    const parts: Uint8Array[] = [];
    if (start < HEADER_BYTES) parts.push(this.header.subarray(start, Math.min(end, HEADER_BYTES)));
    const enc = CHUNK + TAG;
    const last = chunksIn(this.file.size) - 1;
    const from = Math.max(0, start - HEADER_BYTES), to = end - HEADER_BYTES;
    if (to > from) {
      const a = Math.floor(from / enc), b = Math.min(last, Math.floor((to - 1) / enc));
      const plain = new Uint8Array(await this.file.slice(a * CHUNK, (b + 1) * CHUNK).arrayBuffer());
      for (let i = a; i <= b; i++) {
        const ct = sealChunk(this.key, this.prelude, i, i === last, plain.subarray((i - a) * CHUNK, (i - a + 1) * CHUNK));
        parts.push(ct.subarray(Math.max(0, from - i * enc), Math.min(ct.length, to - i * enc)));
      }
    }
    return new Blob(parts as BlobPart[]);
  }
  /** What the server keeps next to the drop: { head, box }, both base64. */
  async record(): Promise<{ head: string; box: string }> {
    return { head: toB64(this.prelude), box: toB64(await sealMeta(this.key, this.prelude, this.meta)) };
  }
  thumb(dataUrl: string): Promise<string> { return sealThumb(this.key, this.prelude, dataUrl).then(toB64); }
}

/** Reads stored bytes [start, end) of one file. */
export type StoredReader = (start: number, end: number) => Promise<ReadableStream<Uint8Array>>;

/** Plain bytes [start, end) as a stream: whole chunks are fetched, checked, then trimmed. */
export function decryptRange(key: Uint8Array, prelude: Uint8Array, stored: number, start: number, end: number, read: StoredReader): ReadableStream<Uint8Array> {
  const total = plainSize(stored);
  const last = chunksIn(total) - 1;
  const enc = CHUNK + TAG;
  let i = Math.min(last, Math.floor(start / CHUNK));
  const stop = end > start ? Math.min(last, Math.floor((end - 1) / CHUNK)) : i;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let held: Uint8Array[] = [];
  let have = 0;
  const take = (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    let at = 0;
    while (at < n) {
      const p = held[0], use = Math.min(p.length, n - at);
      out.set(p.subarray(0, use), at); at += use;
      if (use === p.length) held.shift(); else held[0] = p.subarray(use);
    }
    have -= n;
    return out;
  };
  return new ReadableStream<Uint8Array>({
    async pull(ctl) {
      reader ??= (await read(HEADER_BYTES + i * enc, Math.min(stored, HEADER_BYTES + (stop + 1) * enc))).getReader();
      const need = i === last ? stored - HEADER_BYTES - i * enc : enc;
      while (have < need) {
        const { done, value } = await reader.read();
        if (done) throw new VaultCryptoError('The stored file is incomplete');
        held.push(value); have += value.length;
      }
      const plain = openChunk(key, prelude, i, i === last, take(need));
      const a = Math.max(0, start - i * CHUNK), b = Math.min(plain.length, end - i * CHUNK);
      if (b > a) ctl.enqueue(plain.subarray(a, b));
      if (i++ >= stop) { ctl.close(); void reader.cancel().catch(() => {}); }
      else if (b <= a) return this.pull!(ctl);
    },
    cancel(reason) { return reader?.cancel(reason); },
  }, { highWaterMark: 4 });
}
