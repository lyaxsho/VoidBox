// Run: node --test frontend/test/runAt.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { runAt } from '../src/lib/runAt.ts';

const DAY = 86_400_000;

/** Fake clock whose timers fire at once when the wait is too long, as in browsers. */
function clock(t: { mock: any }) {
  let now = 0, next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) => { timers.set(next, { at: now + (ms > 2 ** 31 - 1 ? 1 : ms), fn }); return next++; });
  t.mock.method(globalThis, 'clearTimeout', (id: number) => { timers.delete(id); });
  return (to: number) => {
    for (;;) {
      const due = [...timers].filter(([, x]) => x.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].fn();
    }
    now = to;
  };
}

for (const days of [1, 30, 400]) test(`${days} days: fires once, on time`, (t) => {
  const go = clock(t); let n = 0;
  runAt(days * DAY, () => n++);
  go(days * DAY - 1); assert.equal(n, 0);
  go(days * DAY); assert.equal(n, 1);
  go(days * DAY * 2); assert.equal(n, 1);
});
test('cancelled after the first long wait: never fires', (t) => {
  const go = clock(t); let n = 0;
  const cancel = runAt(30 * DAY, () => n++);
  go(26 * DAY); cancel(); go(60 * DAY);
  assert.equal(n, 0);
});
