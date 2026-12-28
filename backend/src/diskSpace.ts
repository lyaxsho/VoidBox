/**
 * Who uses how much of the temp disk. Space is claimed before the first byte is written, so uploads that
 * run at the same time can't promise the same free space to each other. A claim ends by itself when its
 * file is gone (stored in Telegram, failed, deleted). Kept in memory; restoreClaims() rebuilds it at start.
 */
import fs from 'fs/promises';
import { statSync } from 'fs';
import os from 'os';
import path from 'path';
import { DISK } from './limits.js';

export const TEMP_DIR = process.env.UPLOAD_TEMP_DIR || path.join(os.tmpdir(), 'voidbox_uploads');

interface Claim { user: string; bytes: number; file?: string; /** Still growing: what is missing is not in the disk's numbers yet. */ open: boolean }
/** By file path, or by any id until the file is known. */
const claims = new Map<string, Claim>();
/** Work the server does for itself (converted videos): not one account's. */
export const SERVER = '';

export type NoRoom = 'user' | 'server';
export const NO_ROOM: Record<NoRoom, { status: number; body: { error: string; code: string } }> = {
  user: { status: 429, body: { error: 'Your unfinished uploads take all the space one account can use. Try again when some are done.', code: 'too_much_waiting' } },
  server: { status: 507, body: { error: 'The server is out of temporary space. Try again later.', code: 'no_space' } },
};
/** For code that can't answer a request itself. */
export class NoSpace extends Error {
  code: string; status: number;
  constructor(public why: NoRoom) { super(NO_ROOM[why].body.error); this.code = NO_ROOM[why].body.code; this.status = NO_ROOM[why].status; }
}

const sizeNow = (file: string) => { try { return statSync(file).size; } catch { return 0; } };
const missing = (c: Claim) => (c.open ? Math.max(0, c.bytes - (c.file ? sizeNow(c.file) : 0)) : 0);

/** Space that is only borrowed (blockCache.ts): asked back before an upload is refused. */
let giveBack: (bytes: number) => Promise<boolean> = async () => false;
export function onShortage(fn: typeof giveBack): void { giveBack = fn; }

let sweptAt = 0;
/** Forget claims whose file is gone. Reads each folder once, however many claims there are. */
async function sweep(maxAgeMs: number) {
  if (Date.now() - sweptAt < maxAgeMs) return;
  sweptAt = Date.now();
  const before = [...claims].filter(([, c]) => c.file);
  const there = new Map<string, Set<string>>();
  for (const [, c] of before) {
    const dir = path.dirname(c.file!);
    if (!there.has(dir)) there.set(dir, new Set(await fs.readdir(dir).catch(() => [])));
  }
  for (const [id, c] of before) if (claims.get(id) === c && !there.get(path.dirname(c.file!))!.has(path.basename(c.file!))) claims.delete(id);
}

export interface ClaimOptions {
  /** The file that will hold the bytes. It must exist already. */
  file?: string;
  /** Less than the usual share of one account. */
  share?: number;
}

/** Claim `bytes` for `user`, or change the claim `id` to that much. null when it worked, else whose limit is in the way. */
export async function claimSpace(id: string, user: string, bytes: number, opts: ClaimOptions = {}): Promise<NoRoom | null> {
  await fs.mkdir(TEMP_DIR, { recursive: true });
  let short = 0; // what the disk itself lacks
  const look = async (): Promise<NoRoom | null> => {
    short = 0;
    const disk = await fs.statfs(TEMP_DIR).catch(() => null);
    // From here to the claim nothing waits, so two requests can't both see the same room.
    let mine = 0, myFiles = 0, all = 0, promised = 0;
    const toCome = bytes - (opts.file ? sizeNow(opts.file) : 0); // a growing file: what it has is in the disk's numbers already
    for (const [other, c] of claims) {
      if (other === id) continue;
      all += c.bytes; promised += missing(c);
      if (c.user === user) { mine += c.bytes; myFiles++; }
    }
    if (user !== SERVER && (mine + bytes > (opts.share ?? DISK.perUser) || myFiles >= DISK.filesPerUser)) return 'user';
    if (all + bytes > DISK.total || (!claims.has(id) && claims.size >= DISK.filesTotal)) return 'server';
    if (disk) short = DISK.reserve + promised + toCome - disk.bavail * disk.bsize;
    if (short > 0) return 'server';
    claims.set(id, { user, bytes, file: opts.file, open: true });
    return null;
  };
  await sweep(5000);
  const no = await look();
  if (!no) return null;
  await sweep(0);
  const still = await look();
  return still && short > 0 && await giveBack(short) ? look() : still;
}

/** The bytes are all in `file` now: from here on the claim follows the file. */
export function claimIsFile(id: string, file: string): void {
  const c = claims.get(id);
  if (!c) return;
  claims.delete(id);
  claims.set(file, { ...c, bytes: sizeNow(file), file, open: false });
}
/** Hand `bytes` of a claim over to a finished file (unpacking: the archive's budget becomes its files). */
export function moveClaim(id: string, file: string, bytes: number): void {
  const c = claims.get(id);
  if (!c) return;
  c.bytes = Math.max(0, c.bytes - bytes);
  claims.set(file, { user: c.user, bytes, file, open: false });
}
/** Whether `user` may put one more file on the disk (unpacking waits here until some are stored). */
export async function roomForFile(user: string): Promise<boolean> {
  if (spaceUsed(user).files < DISK.filesPerUser && claims.size < DISK.filesTotal) return true;
  await sweep(1000);
  return spaceUsed(user).files < DISK.filesPerUser && claims.size < DISK.filesTotal;
}
export function releaseSpace(id: string): void { claims.delete(id); }

/** At start: files that were already waiting when the server stopped. */
export async function restoreClaims(list: { file: string; user: string; bytes: number }[]): Promise<void> {
  for (const f of list) if (await fs.stat(f.file).catch(() => null)) claims.set(f.file, { user: f.user, bytes: f.bytes, file: f.file, open: true });
}

export function spaceUsed(user?: string): { bytes: number; files: number } {
  let bytes = 0, files = 0;
  for (const c of claims.values()) if (user === undefined || c.user === user) { bytes += c.bytes; files++; }
  return { bytes, files };
}
