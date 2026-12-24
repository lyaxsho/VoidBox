/**
 * In-process upload queue for standard (shared) storage under load.
 * Concurrency is mutable so a runtime memory monitor can scale it up/down.
 */
import { QueueFull } from './fairQueue.js';
import { UPLOADS } from './limits.js';

type Job<T> = () => Promise<T>;

export class UploadQueue {
  private concurrency: number;
  private running = 0;
  private readonly waiting: Array<{
    job: Job<unknown>;
    resolve: (v: unknown) => void;
    reject: (e: unknown) => void;
  }> = [];

  constructor(concurrency = 2, private readonly maxWaiting = UPLOADS.notesWaiting) {
    this.concurrency = Math.max(1, concurrency);
  }

  /** Dynamically adjust the number of concurrent workers. */
  setConcurrency(n: number) {
    this.concurrency = Math.max(1, Math.round(n));
    // Immediately start waiting jobs if we just raised the limit.
    this.pump();
  }

  getConcurrency(): number {
    return this.concurrency;
  }

  /** Refused with QueueFull when the line is too long: every waiting job holds on to its file. */
  enqueue<T>(job: Job<T>): Promise<T> {
    if (this.waiting.length >= this.maxWaiting) return Promise.reject(new QueueFull());
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        job: job as Job<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.pump();
    });
  }

  getStats() {
    return {
      running: this.running,
      waiting: this.waiting.length,
      concurrency: this.concurrency,
    };
  }

  private pump() {
    while (this.running < this.concurrency && this.waiting.length > 0) {
      const next = this.waiting.shift()!;
      this.running++;
      next
        .job()
        .then(next.resolve)
        .catch(next.reject)
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }
}

const concurrency = parseInt(process.env.STANDARD_UPLOAD_CONCURRENCY || '4', 10);

export const standardUploadQueue = new UploadQueue(concurrency);
