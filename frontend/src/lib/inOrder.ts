import { sameAccount } from './account.ts';

const last = new Map<string, Promise<unknown>>();
/** Whether changes to `key` are still on their way. */
export const busy = (key: string) => last.has(key);

/**
 * Run changes to one thing one after another, in the order they were made, so the server ends up with the
 * last one. One that fails doesn't stop the next. What still waits when the account changes is dropped.
 */
export function inOrder<T>(key: string, change: () => Promise<T>): Promise<T> {
  const mine = sameAccount();
  const go = () => { if (!mine()) throw new Error('You signed out before this was saved.'); return change(); };
  const run = (last.get(key) ?? Promise.resolve()).then(go, go);
  last.set(key, run);
  const done = () => { if (last.get(key) === run) last.delete(key); };
  run.then(done, done);
  return run;
}
