// A full server: the upload waits and starts by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, load, requests, tick } from './helpers/browser.mjs';

const { resumable } = await load({ resumable: 'lib/resumableUpload' });
const no = (status: number, code?: string) => () => new Response(JSON.stringify({ error: 'no', code }), { status });
const file = (name: string) => new File(['abc'], name, { lastModified: 1 });
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };

test('no room, too much of one’s own, too many requests, a lost connection: it keeps asking, then goes on', async (t) => {
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (f: () => void, ms = 0) => real(f, ms >= 10_000 ? 1 : ms)); // no waiting for real
  const turns = [no(507, 'no_space'), no(429, 'too_much_waiting'), no(429, 'slow_down'), no(503), () => ({ id: 's', state: 'stored', result: { slug: 'x' }, offset: 3 })];
  answer({ 'POST /upload/resumable': () => turns.shift()!() });
  const said: (string | null)[] = [];
  assert.deepEqual(await resumable.uploadResumable(file('a'), { fields: {}, onWaiting: (r: string | null) => said.push(r) }), { slug: 'x' });
  assert.deepEqual(said, ['Waiting for space', 'Waiting for space', 'Reconnecting', 'Reconnecting', null]);
});
test('other refusals still end it at once, and a waiting one can be cancelled', async () => {
  answer({ 'POST /upload/resumable': no(429) }); // too many unfinished uploads: only the person can change that
  await assert.rejects(resumable.uploadResumable(file('b'), { fields: {} }), { status: 429 });
  answer({ 'POST /upload/resumable': no(507, 'no_space') });
  const stop = new AbortController();
  const going = resumable.uploadResumable(file('c'), { fields: {}, signal: stop.signal });
  await settle();
  stop.abort();
  await assert.rejects(going, { isAbort: true });
  assert.equal(requests.length, 1);
});
test('after a day without room it ends with the reason', async (t) => {
  answer({ 'POST /upload/resumable': no(507, 'no_space') });
  const real = globalThis.setTimeout;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (f: () => void, ms = 0) => { if (ms >= 10_000) now += 13 * 60 * 60_000; return real(f, ms >= 10_000 ? 1 : ms); });
  await assert.rejects(resumable.uploadResumable(file('d'), { fields: {} }), { status: 507 });
});
