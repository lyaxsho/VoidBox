/**
 * File bytes this server read or sent a moment ago, kept on its own disk. Telegram gives out about 8 MB/s to
 * one server, whoever asks and over however many connections; the disk and the line to the reader are many
 * times faster. So a file that was just uploaded, or that somebody just opened, comes from here.
 *
 *   - Only ever a copy: what is missing, damaged or was dropped is read from Telegram again.
 *   - Who may read a drop is decided before anybody looks here, on every request.
 *   - On disk everything is encrypted (AES-256-GCM) with a key that exists only in this process's memory. A
 *     restart makes it unreadable, and clears it.
 *   - Uploads come first: it gives its space back whenever they need it (diskSpace.ts).
 *   - A drop deleted from Telegram is dropped here first (forgetMessages).
 *
 * A stored file is one Telegram message, whose bytes never change. It is kept in files of SEGMENT blocks, so
 * that a long video doesn't have to fit in whole.
 */
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { onShortage, TEMP_DIR } from './diskSpace.js';
import { CACHE, DISK } from './limits.js';

const chunkKb = parseInt(process.env.SECURE_DOWNLOAD_CHUNK_KB || '1024', 10);
/** What is asked of Telegram at a time, and kept here: its largest answer is 1 MB, and offsets are multiples of the size. */
export const BLOCK = (chunkKb >= 4 && 1024 % chunkKb === 0 && chunkKb % 4 === 0 ? chunkKb : 1024) * 1024;
const SEGMENT = Math.max(1, Math.round((32 * 1024 * 1024) / BLOCK));
/** Bytes waiting to be written. More than this and a block isn't kept: the reader never waits for the disk. */
const MAX_WAITING = 8 * 1024 * 1024;
const MAX_SEGMENTS = 20_000;
export const CACHE_DIR = path.join(TEMP_DIR, 'cache');

interface Segment { file: string; nonce: Buffer; blocks: Map<number, { tag: Buffer; size: number }>; bytes: number; usedAt: number; gone?: boolean }
/** Oldest use first. */
const segments = new Map<string, Segment>();
const key = crypto.randomBytes(32);
let total = 0, waiting = 0, lookedAt = 0, room = true;
let ready: Promise<unknown> | undefined;

export const storedKey = (channelId: number | string, messageId: number | string) => `${channelId}:${messageId}`;
const segmentKey = (stored: string, block: number) => `${stored}:${Math.floor(block / SEGMENT)}`;
/** Never the same twice for one key: a new segment has a new random part, and a block's bytes never change. */
const ivOf = (s: Segment, block: number) => { const iv = Buffer.alloc(12); s.nonce.copy(iv); iv.writeUInt32BE(block % SEGMENT, 8); return iv; };

const unlinking = new Set<Promise<unknown>>();
function drop(id: string): number {
  const s = segments.get(id);
  if (!s) return 0;
  segments.delete(id);
  s.gone = true;
  total -= s.bytes;
  const away: Promise<unknown> = fs.unlink(s.file).catch(() => {}).finally(() => unlinking.delete(away));
  unlinking.add(away);
  return s.bytes;
}
/** Gives back at least `bytes`, least recently used first. */
export function giveBack(bytes: number): number {
  let freed = 0;
  for (const id of segments.keys()) { if (freed >= bytes) break; freed += drop(id); }
  return freed;
}
onShortage(async (bytes) => { const freed = giveBack(bytes); await Promise.all(unlinking); return freed > 0; });

/** What was last read longer ago than CACHE.keepMs goes. */
export function dropOld(now = Date.now()): void {
  for (const [id, s] of segments) { if (now - s.usedAt < CACHE.keepMs) break; drop(id); }
}
setInterval(dropOld, 10 * 60_000).unref();

/** Telegram no longer holds these messages, or is about to forget them. */
export function forgetMessages(channelId: number | string, messageIds: (number | string)[]): void {
  if (!segments.size) return;
  const gone = new Set(messageIds.map((m) => storedKey(channelId, m)));
  for (const id of [...segments.keys()]) if (gone.has(id.slice(0, id.lastIndexOf(':')))) drop(id);
}

export const cacheUse = () => ({ bytes: total, segments: segments.size });
export const isCached = (stored: string, block: number) => !!segments.get(segmentKey(stored, block))?.blocks.has(block);

/** One block, or null when it isn't here. */
export async function readBlock(stored: string, block: number): Promise<Buffer | null> {
  const id = segmentKey(stored, block), s = segments.get(id), b = s?.blocks.get(block);
  if (!s || !b) return null;
  s.usedAt = Date.now();
  segments.delete(id); segments.set(id, s);
  try {
    const fh = await fs.open(s.file, 'r');
    const sealed = Buffer.allocUnsafe(b.size);
    try { if ((await fh.read(sealed, 0, b.size, (block % SEGMENT) * BLOCK)).bytesRead !== b.size) throw new Error('cut off'); }
    finally { await fh.close(); }
    const open = crypto.createDecipheriv('aes-256-gcm', key, ivOf(s, block)).setAuthTag(b.tag);
    return Buffer.concat([open.update(sealed), open.final()]);
  } catch (err: any) {
    if (!s.gone) { console.warn('[cache] a kept block could not be read, using Telegram:', err?.message); drop(id); }
    return null;
  }
}

/** Whether the disk has room beyond what is always left free. Looked up every few seconds at most. */
async function hasRoom(): Promise<boolean> {
  if (Date.now() - lookedAt > 5000) {
    lookedAt = Date.now();
    const disk = await fs.statfs(TEMP_DIR).catch(() => null);
    room = !disk || disk.bavail * disk.bsize > DISK.reserve + 1024 ** 3;
  }
  return room;
}

/** Keep a block. `bytes` must be all of it (the last one of a file is shorter). Resolves when it is written, or was not kept. */
export async function keepBlock(stored: string, block: number, bytes: Buffer): Promise<void> {
  if (!CACHE.bytes || !bytes.length || bytes.length > BLOCK || isCached(stored, block) || waiting + bytes.length > MAX_WAITING) return;
  waiting += bytes.length;
  try {
    await (ready ??= fs.rm(CACHE_DIR, { recursive: true, force: true }).then(() => fs.mkdir(CACHE_DIR, { recursive: true })));
    if (!await hasRoom() && !giveBack(bytes.length)) return;
    if (total + bytes.length > CACHE.bytes) giveBack(total + bytes.length - CACHE.bytes);
    if (segments.size >= MAX_SEGMENTS) giveBack(1);
    const id = segmentKey(stored, block);
    let s = segments.get(id);
    if (!s) segments.set(id, s = { file: path.join(CACHE_DIR, crypto.randomUUID()), nonce: crypto.randomBytes(8), blocks: new Map(), bytes: 0, usedAt: Date.now() });
    const seal = crypto.createCipheriv('aes-256-gcm', key, ivOf(s, block));
    const sealed = Buffer.concat([seal.update(bytes), seal.final()]);
    // 'r+' needs the file to exist, 'w' empties it: open without either.
    const fh = await fs.open(s.file, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
    try { await fh.write(sealed, 0, sealed.length, (block % SEGMENT) * BLOCK); } finally { await fh.close(); }
    if (s.gone) return void fs.unlink(s.file).catch(() => {}); // dropped while it was being written
    if (s.blocks.has(block)) return;
    s.blocks.set(block, { tag: seal.getAuthTag(), size: bytes.length });
    s.bytes += bytes.length; total += bytes.length;
  } catch (err: any) {
    console.warn('[cache] could not keep a block:', err?.message);
  } finally { waiting -= bytes.length; }
}

/** Keep a file Telegram has just stored, or the whole blocks in its first `most` bytes: its first reader is usually only moments away. */
export async function keepStored(stored: string, file: string, offset: number, size: number, most = size): Promise<void> {
  if (!CACHE.bytes) return;
  const fh = await fs.open(file, 'r');
  try {
    for (let at = 0; at < size; at += BLOCK) {
      const bytes = Buffer.allocUnsafe(Math.min(BLOCK, size - at));
      if (at + bytes.length > most) return;
      if ((await fh.read(bytes, 0, bytes.length, offset + at)).bytesRead !== bytes.length) return;
      await keepBlock(stored, at / BLOCK, bytes);
    }
  } finally { await fh.close(); }
}
