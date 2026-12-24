/**
 * A queue that takes turns between accounts, so one person's hundred jobs don't hold up everybody
 * else's one. `running` jobs at once, `perUser` of them for one account. More than `waiting` jobs in line
 * (or `waitingPerUser` of one account) are refused with QueueFull.
 */
export class QueueFull extends Error {
  status = 503; code = 'busy';
  constructor(message = 'The server is busy right now. Try again in a minute.') { super(message); }
}

export interface QueueLimits { running: number; perUser?: number; waiting?: number; waitingPerUser?: number }
interface Job { start: () => Promise<unknown> }

export class FairQueue {
  private line = new Map<string, Job[]>(); // in the order accounts were last served
  private active = new Map<string, number>();
  private runningNow = 0;
  private waitingNow = 0;
  constructor(private limits: QueueLimits) {}

  /** Runs `job` when it is its turn. `signal` gives up the place in line. */
  run<T>(user: string, job: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(new QueueFull());
    const mine = this.line.get(user)?.length ?? 0;
    const free = this.runningNow < this.limits.running && (this.active.get(user) ?? 0) < (this.limits.perUser ?? Infinity);
    if (!free && (this.waitingNow >= (this.limits.waiting ?? Infinity) || mine >= (this.limits.waitingPerUser ?? Infinity))) return Promise.reject(new QueueFull());
    return new Promise<T>((resolve, reject) => {
      const leave = () => {
        const list = this.line.get(user);
        const at = list?.indexOf(entry) ?? -1;
        if (at < 0) return;
        list!.splice(at, 1); this.waitingNow--;
        if (!list!.length) this.line.delete(user);
        reject(new QueueFull());
      };
      const entry: Job = {
        start: async () => { signal?.removeEventListener('abort', leave); try { resolve(await job()); } catch (err) { reject(err); } },
      };
      signal?.addEventListener('abort', leave, { once: true });
      const list = this.line.get(user);
      if (list) list.push(entry); else this.line.set(user, [entry]);
      this.waitingNow++;
      this.pump();
    });
  }

  setRunning(n: number) { this.limits = { ...this.limits, running: Math.max(1, Math.round(n)) }; this.pump(); }
  stats() { return { running: this.runningNow, waiting: this.waitingNow, max: this.limits.running }; }

  private pump() {
    while (this.runningNow < this.limits.running && this.waitingNow > 0) {
      let next: string | null = null, least = this.limits.perUser ?? Infinity;
      for (const user of this.line.keys()) {
        const n = this.active.get(user) ?? 0;
        if (n < least) { next = user; least = n; }
      }
      if (next === null) return;
      const user = next, list = this.line.get(user)!, job = list.shift()!;
      this.line.delete(user);
      if (list.length) this.line.set(user, list); // to the back of the line
      this.waitingNow--; this.runningNow++; this.active.set(user, least + 1);
      void job.start().finally(() => {
        this.runningNow--;
        const n = (this.active.get(user) ?? 1) - 1;
        if (n > 0) this.active.set(user, n); else this.active.delete(user);
        this.pump();
      });
    }
  }
}

/** A plain counter with a cap per key and overall. take() is false when full; give back exactly once. */
export class Slots {
  private byKey = new Map<string, number>();
  private all = 0;
  constructor(private total: number, private perKey: number) {}
  take(key: string): boolean {
    const n = this.byKey.get(key) ?? 0;
    if (this.all >= this.total || n >= this.perKey) return false;
    this.all++; this.byKey.set(key, n + 1);
    return true;
  }
  give(key: string) {
    const n = this.byKey.get(key) ?? 0;
    if (!n) return;
    this.all--;
    if (n > 1) this.byKey.set(key, n - 1); else this.byKey.delete(key);
  }
  get used() { return this.all; }
}

/** At most `max` per key within `ms`. Returns how long to wait, or 0 when it was counted. */
export class Budget {
  private log = new Map<string, number[]>();
  constructor(private max: number, private ms: number) {}
  private recent(key: string, now: number) { return (this.log.get(key) ?? []).filter((t) => now - t < this.ms); }
  wait(key: string, now = Date.now()): number { const l = this.recent(key, now); return l.length >= this.max ? this.ms - (now - l[0]) : 0; }
  left(key: string, now = Date.now()): number { return Math.max(0, this.max - this.recent(key, now).length); }
  /** One key, or with `all` every key that starts like it. */
  forget(key: string, all = false) { if (!all) this.log.delete(key); else for (const k of this.log.keys()) if (k.startsWith(key)) this.log.delete(k); }
  take(key: string, now = Date.now()): number {
    const wait = this.wait(key, now);
    if (wait) return wait;
    if (this.log.size > 10_000) for (const [k, l] of this.log) if (!l.some((t) => now - t < this.ms)) this.log.delete(k);
    this.log.set(key, [...this.recent(key, now), now]);
    return 0;
  }
}
