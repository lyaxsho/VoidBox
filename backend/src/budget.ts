import { createHmac, randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';
import { JWT_SECRET } from './jwtAuth.js';
import { MULTI_WORKER } from './mode.js';

interface Window {
  _id: string;
  group?: string;
  revision: string;
  hits: { at: number; id: string }[];
  expires_at: Date;
}
const schema = new Schema<Window>({
  _id: String, group: { type: String, index: true }, revision: String,
  hits: [new Schema({ at: Number, id: String }, { _id: false })],
  expires_at: { type: Date, expires: 0 },
});
export const BudgetWindow = (mongoose.models.BudgetWindow as mongoose.Model<Window>) ??
  mongoose.model<Window>('BudgetWindow', schema);

// Never store link tokens, email addresses, phone numbers or caller addresses here.
type Key = string | [group: string, member: string];
const digest = (namespace: string, key: Key) => createHmac('sha256', JWT_SECRET)
  .update(JSON.stringify(['budget', namespace, key])).digest('hex');

/** The same windows for one process (MULTI_WORKER off). */
const memory = new Map<string, Omit<Window, '_id'>>();
setInterval(() => { for (const [id, w] of memory) if (w.expires_at.getTime() <= Date.now()) memory.delete(id); }, 60_000).unref();

/** Sliding window shared by all workers. Expiration is checked even before Mongo's TTL sweep. */
export class Budget {
  constructor(private namespace: string, private max: number, private ms: number) {}

  async read(key: Key, now: number) {
    const _id = digest(this.namespace, key);
    const row = MULTI_WORKER ? await BudgetWindow.findById(_id).read('primary').lean() : memory.get(_id);
    const hits = (row?.hits ?? []).filter(hit => hit.at > now - this.ms);
    const left = Math.max(0, this.max - hits.length);
    const wait = left ? 0 : Math.min(...hits.map(hit => hit.at)) + this.ms - now;
    return { _id, revision: row?.revision, hits, left, wait };
  }

  async left(key: Key, now = Date.now()) { return (await this.read(key, now)).left; }
  async forget(key: Key) {
    const _id = digest(this.namespace, key);
    if (MULTI_WORKER) await BudgetWindow.deleteOne({ _id }); else memory.delete(_id);
  }
  async forgetGroup(name: string) {
    const group = digest(this.namespace, name);
    if (MULTI_WORKER) await BudgetWindow.deleteMany({ group });
    else for (const [id, w] of memory) if (w.group === group) memory.delete(id);
  }

  async take(key: Key, now = Date.now(), id: string = randomUUID(), snapshot?: Awaited<ReturnType<Budget['read']>>) {
    // Compare-and-set prevents losing hits during parallel requests or an intervening password reset.
    for (let attempt = 0; attempt < 32; attempt++) {
      const { _id, revision, hits, wait } = snapshot ?? await this.read(key, now);
      if (wait) return wait;
      snapshot = undefined;
      const next = {
        hits: [...hits, { at: now, id }], revision: randomUUID(), expires_at: new Date(Math.max(now, ...hits.map(hit => hit.at)) + this.ms),
        ...(Array.isArray(key) && { group: digest(this.namespace, key[0]) }),
      };
      if (!MULTI_WORKER) {
        if (memory.get(_id)?.revision !== revision) continue;
        memory.set(_id, next);
        return 0;
      }
      if (revision) {
        if ((await BudgetWindow.updateOne({ _id, revision }, { $set: next })).matchedCount) return 0;
      } else {
        try { await BudgetWindow.create({ _id, ...next }); return 0; }
        catch (err: any) { if (err?.code !== 11000) throw err; }
      }
    }
    return 1000; // Under heavy contention refuse briefly, never skip the cap.
  }
}

/** Reserve every applicable window before doing work. On standalone Mongo, undo only our own
 * reservations if a concurrent request fills another window between the check and the write. */
export async function takeBudgets(entries: [Budget, Key][], now = Date.now()) {
  const snapshots = await Promise.all(entries.map(([budget, key]) => budget.read(key, now)));
  const wait = Math.max(...snapshots.map(s => s.wait));
  if (wait) return wait;
  const id = randomUUID(), reserved: string[] = [];
  try {
    for (const [i, [budget, key]] of entries.entries()) {
      const retry = await budget.take(key, now, id, snapshots[i]);
      if (retry) return retry;
      reserved.push(snapshots[i]._id);
    }
    return 0;
  } finally {
    if (reserved.length && reserved.length < entries.length && !MULTI_WORKER) {
      for (const w of reserved.map((_id) => memory.get(_id))) if (w) { w.hits = w.hits.filter((hit) => hit.id !== id); w.revision = randomUUID(); }
    } else if (reserved.length && reserved.length < entries.length) {
      await BudgetWindow.updateMany({ _id: { $in: reserved } }, {
        $pull: { hits: { id } }, $set: { revision: randomUUID() },
      });
    }
  }
}
