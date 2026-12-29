/**
 * One count covers one reader for several hours and a limited number of bytes, including
 * seeking and resuming. All API instances reserve against the same document before streaming.
 */
import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose, { Schema } from 'mongoose';
import type { Request, Response } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { READINGS } from './limits.js';
import { LOCAL_DEV, MULTI_WORKER } from './mode.js';
import { JWT_SECRET } from './jwtAuth.js';
import { parseRangeHeader } from './telegram.js';

interface State {
  _id: string;
  alias?: string;
  generation: string;
  left: number;
  until: Date;
  tight: boolean;
  mayDownload: boolean;
  lease?: string;
  leaseUntil?: Date;
  purgeAt: Date;
  pending?: string;
  pendingUntil?: Date;
  sender?: string;
  sendingUntil?: Date;
}
const schema = new Schema<State>({
  _id: String, alias: { type: String, index: true, sparse: true },
  generation: String, left: Number, until: Date, tight: Boolean, mayDownload: Boolean,
  lease: String, leaseUntil: Date, purgeAt: Date, pending: String, pendingUntil: Date,
  sender: String, sendingUntil: Date,
}, { versionKey: false });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
export const Reading = mongoose.models.Reading as mongoose.Model<State> ?? mongoose.model<State>('Reading', schema);

const cookieName = (key: string) => `vb_r_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
const digest = (...values: string[]) => crypto.createHmac('sha256', JWT_SECRET)
  .update('voidbox:reading:v1:').update(JSON.stringify(values)).digest('base64url');

const cookieOf = (req: Request, key: string) => new RegExp(`(?:^|;\\s*)${cookieName(key)}=([\\w-]{22})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];

/**
 * With one process, what is left of a counted reading of a limited link is also kept here: a player seeking in it
 * doesn't wait for the database, which is told afterwards. Whatever takes or gives a count still goes there first.
 */
interface Counted { _id: string; generation: string; left: number; until: number; saving: Promise<unknown> }
const counted = new Map<string, Counted>();
setInterval(() => { for (const [k, c] of counted) if (c.until <= Date.now()) counted.delete(k); }, 10 * 60_000).unref();
function countedOf(req: Request, key: string): Counted | undefined {
  const cookie = cookieOf(req, key);
  for (const name of [...(cookie ? [digest(key, cookie)] : []), looseName(req, key)]) {
    const c = counted.get(name);
    // A name can outlive its reading: only the one the reading itself goes by is up to date.
    if (c && counted.get(c._id) === c && c.until > Date.now()) return c;
  }
}

/** Neither an address, the original share token nor the cookie is kept in the collection. */
async function identity(req: Request, key: string): Promise<string> {
  const cookie = cookieOf(req, key);
  if (cookie) {
    const hit = await Reading.findOne({ alias: digest(key, cookie), until: { $gt: new Date() } }, { _id: 1 }).lean();
    if (hit) return hit._id;
  }
  return digest(key, ipKeyGenerator(req.ip || 'anon'), req.headers['user-agent'] ?? '');
}

// A lease covers the short accounting decision only, never the file transfer. A crashed worker
// cannot publish an allowance after another worker has taken over. Explicit expiry checks apply
// even before MongoDB's TTL monitor removes the document.
const LEASE_MS = 10_000;
const RETRIES = 50;
/** A counted download that nobody is sending any more: its worker stopped, so the reader may have it again. */
const recoverable = (r: State) => (r.pending && (r.pendingUntil?.getTime() ?? 0) > Date.now()
  && (r.sendingUntil?.getTime() ?? 0) <= Date.now() ? r.pending : undefined);
async function current(req: Request, key: string): Promise<State | null> {
  const _id = await identity(req, key);
  for (let n = 0; n < RETRIES; n++) {
    const r = await Reading.findById(_id).lean();
    if (!r) return null;
    if (!r.leaseUntil || r.leaseUntil.getTime() <= Date.now()) return recoverable(r) || r.until?.getTime() > Date.now() ? r : null;
    // The last count may just have been taken by this viewer's simultaneous first range.
    await delay(15);
  }
  throw new Error('Reading decision timed out');
}
export async function isReading(req: Request, key: string) {
  const free = looseOf(req, key);
  if (free) return free.left > 0 || free.mayDownload;
  if ((countedOf(req, key)?.left ?? 0) > 0) return true;
  if (!MULTI_WORKER && !key.startsWith('link:')) return false; // only a link's limit is kept in the database
  const r = await current(req, key);
  return !!r && (!!recoverable(r) || r.left > 0 || r.mayDownload);
}
export async function hasFreeDownload(req: Request, key: string) {
  const r = await current(req, key);
  return !!r && (!!recoverable(r) || !!r.mayDownload);
}

async function reserve(_id: string, lease: string): Promise<State> {
  for (let n = 0; n < RETRIES; n++) {
    const now = new Date(), leaseUntil = new Date(now.getTime() + LEASE_MS);
    try {
      const r = await Reading.findOneAndUpdate(
        { _id, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },
        { $set: { lease, leaseUntil }, $max: { purgeAt: leaseUntil } },
        { upsert: true, returnDocument: 'after' }).lean();
      if (r) return r;
    } catch (err: any) {
      // Concurrent first requests contend on Mongo's unique _id.
      if (err?.code !== 11000) throw err;
    }
    await delay(15);
  }
  throw new Error('Reading reservation timed out');
}

/** Give back the unsent portion of an interrupted stream, only to the same live reading. */
function watch(res: Response, _id: string, generation: string, bytes: number, whole: boolean) {
  const socket = res.socket, before = socket?.bytesWritten ?? 0;
  const finish = () => {
    const unused = Math.max(0, bytes - Math.max(0, (socket?.bytesWritten ?? before + bytes) - before));
    const retry = whole && res.statusCode >= 400;
    if (!unused && !retry) return;
    const c = counted.get(_id);
    if (c?.generation === generation) c.left += unused;
    Reading.updateOne({ _id, generation, until: { $gt: new Date() } },
      { $inc: { left: unused }, ...(retry && { $set: { mayDownload: true } }) })
      .catch(() => console.warn('[readings] Could not release unused bytes'));
  };
  if (res.destroyed) finish(); else res.once('close', finish);
}

/**
 * Says that this worker is still sending. When it dies the mark runs out, and the reader can have the counted
 * download again. Any other end settles it, or hanging up near the last byte would earn another whole copy.
 */
function heartbeat(res: Response, _id: string, sender: string, operation: string, settled: Record<string, number>, release: () => void) {
  const mine = { _id, sender, pending: operation };
  let renewed = Date.now();
  const renew = setInterval(async () => {
    const at = Date.now();
    try {
      const { matchedCount } = await Reading.updateOne(mine, { $set: { sendingUntil: new Date(at + LEASE_MS) } });
      if (matchedCount) { renewed = at; return; }
      clearInterval(renew);
      // The mark had run out, so another worker may have sent this download already.
      if (at - renewed >= LEASE_MS) res.destroy();
    } catch { /* The database is away for a moment; the next beat tries again. */ }
  }, LEASE_MS / 3);
  renew.unref();
  const finish = () => {
    clearInterval(renew);
    // In this order: without its receipt, a mark still standing would count the download again.
    Reading.updateOne(mine, { $unset: settled }).then(release, () => console.warn('[readings] Could not settle a finished download'));
  };
  if (res.destroyed) finish(); else res.once('close', finish);
}

const allowance = (size: number, watching: boolean, tight: boolean) =>
  !tight ? 3 * size + READINGS.spareBytes : (watching ? 2 * size : size) + Math.min(watching ? size : size / 4, READINGS.spareBytes);

interface Options {
  cookiePath?: string;
  /** Check the current link policy and debit a count, when required, in one conditional update. */
  authorize?: (charge: boolean, operation?: string, deadline?: Date) => Promise<boolean>;
  /** The count is used up: nothing can ask for this operation again. Without it, a worker's crash loses the count. */
  settled?: (operation: string) => Promise<unknown>;
}

/**
 * Readings that no download limit depends on, when one process serves everybody. A player asks again for every seek,
 * so these never wait for the database. After a restart the next piece counts as a new reading.
 */
interface Loose { left: number; until: number; mayDownload: boolean }
const loose = new Map<string, Loose>();
const looseName = (req: Request, key: string) => digest(key, ipKeyGenerator(req.ip || 'anon'), req.headers['user-agent'] ?? '');
const looseOf = (req: Request, key: string) => { const r = loose.get(looseName(req, key)); return r && r.until > Date.now() ? r : undefined; };
setInterval(() => { for (const [k, r] of loose) if (r.until <= Date.now()) loose.delete(k); }, 10 * 60_000).unref();

async function recordLoose(req: Request, res: Response, key: string, size: number, authorize: Options['authorize']) {
  const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, size);
  const preview = req.query.preview === '1', piece = !!range && (preview || range.start > 0);
  const bytes = range ? range.end - range.start + 1 : size;
  const name = looseName(req, key);
  let r = looseOf(req, key);
  const continued = !!r && (piece ? r.left >= bytes : !preview && r.mayDownload);
  const download = !preview && !(piece && continued);
  if (continued) { if (!piece) { r!.mayDownload = false; r!.left += allowance(size, preview, false); } }
  else {
    const old = r;
    r = { left: (old?.left ?? 0) + allowance(size, preview, false), until: Date.now() + READINGS.ms, mayDownload: preview || !!old?.mayDownload };
    loose.set(name, r);
  }
  r!.left -= bytes;
  // The link itself was checked a moment ago; only a count has to be written before the bytes go.
  if (download) { if (authorize && !await authorize(true)) { r!.left += bytes; return null; } }
  else authorize?.(false).catch(() => console.warn('[readings] Could not note the use of a link'));
  const socket = res.socket, before = socket?.bytesWritten ?? 0;
  const finish = () => {
    r!.left += Math.max(0, bytes - Math.max(0, (socket?.bytesWritten ?? before + bytes) - before));
    if (res.statusCode >= 400 && !piece && !preview) r!.mayDownload = true; // it got an error, not the file
  };
  if (res.destroyed) finish(); else res.once('close', finish);
  return { download };
}

/** A durable intent lets a retry recover the same debit after a worker stops before publication. */
export async function recordOpening(req: Request, res: Response, key: string, size: number, options: Options = {}) {
  if (!MULTI_WORKER && !options.cookiePath) return recordLoose(req, res, key, size, options.authorize);
  const range = parseRangeHeader(typeof req.headers.range === 'string' ? req.headers.range : undefined, size);
  const preview = req.query.preview === '1', piece = !!range && (preview || range.start > 0);
  const bytes = range ? range.end - range.start + 1 : size;
  const tight = !!options.cookiePath;
  const known = !MULTI_WORKER && piece ? countedOf(req, key) : undefined;
  if (known && known.left >= bytes) {
    known.left -= bytes;
    const { generation } = known;
    known.saving = Promise.allSettled([known.saving, Reading.updateOne({ _id: known._id, generation }, { $inc: { left: -bytes } }).exec()
      .catch(() => console.warn('[readings] Could not save what was read'))]);
    options.authorize?.(false).catch(() => console.warn('[readings] Could not note the use of a link'));
    watch(res, known._id, generation, bytes, false);
    return { download: false };
  }
  const _id = await identity(req, key), lease = crypto.randomUUID();
  const r = await reserve(_id, lease);
  const unlock = { lease: 1, leaseUntil: 1 }, settled = { pending: 1, pendingUntil: 1, sender: 1, sendingUntil: 1 };
  let published = false;
  const transfer = tight && !!options.settled && !preview && !piece;
  try {
    // From here on the database decides, once it knows everything that was read from memory.
    const before = counted.get(_id);
    if (before) {
      counted.delete(_id);
      await before.saving;
      if (before.generation === r.generation) r.left = before.left;
    }
    const now = Date.now();
    const pending = recoverable(r);
    const live = !pending && r.until?.getTime() > now && r.tight === tight;
    const continued = live && (piece ? r.left >= bytes : !preview && r.mayDownload);
    const download = !preview && !(piece && continued);
    const charge = tight ? !continued : download;
    let operation = pending;
    const pendingUntil = pending ? r.pendingUntil! : new Date(now + READINGS.ms);
    if (options.authorize && tight && (charge || transfer) && !operation) {
      operation = crypto.randomUUID();
      const saved = await Reading.updateOne({ _id, lease, leaseUntil: { $gt: new Date() } }, {
        // One intent per reader: a second download at the same time takes over the first one's crash recovery.
        $set: { pending: operation, pendingUntil, purgeAt: pendingUntil }, $unset: { sender: 1, sendingUntil: 1 },
      });
      if (!saved.matchedCount) throw new Error('Reading reservation expired');
    }
    if (options.authorize && !await options.authorize(charge, operation, pendingUntil)) {
      await Reading.updateOne({ _id, lease }, { $unset: settled });
      return null;
    }

    const until = continued ? r.until : new Date(now + READINGS.ms);
    const generation = continued ? r.generation : lease;
    const cookie = tight && !live ? crypto.randomBytes(16).toString('base64url') : undefined;
    const delta = (continued && piece ? 0 : allowance(size, preview, tight)) - bytes;
    const updated = await Reading.findOneAndUpdate(
      { _id, lease, leaseUntil: { $gt: new Date() } },
      {
        $unset: { ...unlock, ...(operation && !transfer && settled), ...(!live && !cookie && { alias: 1 }) },
        $set: {
          generation, until, purgeAt: transfer ? pendingUntil : until, tight,
          ...(transfer && operation && { sender: lease, sendingUntil: new Date(Date.now() + LEASE_MS) }),
          ...(!live && { left: delta, mayDownload: preview }),
          ...(live && !continued && preview && { mayDownload: true }),
          ...(continued && !piece && { mayDownload: false }),
          ...(cookie && { alias: digest(key, cookie) }),
        },
        ...(live && { $inc: { left: delta } }),
      }, { returnDocument: 'after' }).lean();
    if (!updated) throw new Error('Reading reservation expired');
    published = true;
    if (tight && !MULTI_WORKER) {
      const c: Counted = { _id, generation, left: updated.left, until: updated.until.getTime(), saving: Promise.resolve() };
      const mine = cookie ?? cookieOf(req, key);
      for (const name of [_id, ...(mine ? [digest(key, mine)] : [])]) counted.set(name, c);
    }
    const release = () => { if (operation) options.settled?.(operation).catch(() => console.warn('[readings] Could not remove a receipt')); };
    if (transfer && operation) heartbeat(res, _id, lease, operation, settled, release); else release();
    if (cookie) res.append('Set-Cookie', `${cookieName(key)}=${cookie}; Max-Age=${READINGS.ms / 1000}; Path=${options.cookiePath}; HttpOnly;${LOCAL_DEV ? ' SameSite=Lax' : ' Secure; SameSite=None'}`);
    watch(res, _id, generation, bytes, !preview && !piece);
    return { download };
  } finally {
    if (!published) await Reading.updateOne({ _id, lease }, { $unset: unlock });
  }
}
