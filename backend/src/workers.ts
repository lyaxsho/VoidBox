/**
 * Which API processes are running. Several can share one database, and an upload waiting for Telegram belongs
 * to the process that is sending it (File.push_worker). The others may only take it when that process is gone.
 */
import crypto from 'crypto';
import mongoose, { Schema } from 'mongoose';
import { MULTI_WORKER } from './mode.js';

interface WorkerRow { _id: string; seen: Date; stopped: boolean }
const schema = new Schema<WorkerRow>({ _id: String, seen: Date, stopped: { type: Boolean, default: false } }, { versionKey: false });
schema.index({ seen: 1 }, { expireAfterSeconds: 24 * 60 * 60 });
export const Worker = mongoose.models.Worker as mongoose.Model<WorkerRow> ?? mongoose.model<WorkerRow>('Worker', schema);

/** New for every start: after a restart this is another worker, and the old one's uploads are left over. */
export const WORKER_ID = crypto.randomUUID();
const BEAT_MS = 5_000, STARTED = Date.now();
let warned = false;
/** Silent for this long: it crashed. */
export const DEAD_MS = 30_000;
/** Silent for this long: it isn't coming back for files only its own disk has. */
export const GONE_MS = 10 * 60_000;

const beat = () => Worker.updateOne({ _id: WORKER_ID }, { $set: { seen: new Date(), stopped: false } }, { upsert: true });
let timer: NodeJS.Timeout | undefined;
export async function startBeating(): Promise<void> {
  await beat();
  timer = setInterval(() => beat().catch((err) => console.error('[workers] beat:', err?.message)), BEAT_MS);
}
/** Going down on purpose: the next process need not wait for this one to look dead. */
export async function stopBeating(): Promise<void> {
  clearInterval(timer);
  await Worker.updateOne({ _id: WORKER_ID }, { $set: { stopped: true } });
}

/** May this process take what `holder` left behind? `here`: its bytes are on a disk this process can read. */
export async function leftBehind(): Promise<(holder: string | undefined, here: boolean) => boolean> {
  const rows = new Map((await Worker.find().lean()).map((w) => [w._id, w]));
  // Seen well after this process started, so not the one it replaced.
  if (!MULTI_WORKER && !warned && [...rows.values()].some((w) => w._id !== WORKER_ID && !w.stopped && w.seen.getTime() > STARTED + DEAD_MS)) {
    warned = true;
    console.error('[workers] Another API process uses this database. Set MULTI_WORKER=1 on all of them, or limits and sign-outs only hold in one.');
  }
  return (holder, here) => {
    if (holder === WORKER_ID) return false;
    const w = holder ? rows.get(holder) : undefined;
    if (!w) return true;
    const silent = Date.now() - w.seen.getTime();
    return here ? w.stopped || silent > DEAD_MS : silent > GONE_MS;
  };
}
