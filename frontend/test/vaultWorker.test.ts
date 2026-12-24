// The service worker that reads encrypted files holds a key only while a page still has it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from './helpers/browser.mjs';

const old = JSON.parse(fs.readFileSync(new URL('./fixtures/vault-first-version.json', import.meta.url), 'utf8'));
const on: Record<string, (e: any) => void> = {};
let page: 'open' | 'locked' | 'busy' = 'open', asked = 0;
const client = { id: 'c', postMessage(_: unknown, [port]: MessagePort[]) {
  asked++;
  if (page !== 'busy') port.postMessage(page === 'open' ? { key: new Uint8Array(32), head: old.enc.head, stored: 2100, name: 'n.txt', type: 'text/plain', url: 'https://app.test/api/download/f', thumb: '' } : null);
  setTimeout(() => port.close(), 50);
} };
(globalThis as any).self = { addEventListener: (t: string, f: (e: any) => void) => { on[t] = f; }, location: { origin: 'https://app.test' }, clients: { matchAll: async () => [client] } };
await load({ sw: 'lib/vault/sw' });
const read = () => new Promise<Response>((resolve) => on.fetch({ request: { url: 'https://app.test/__vault/f/f/n.txt', mode: 'cors', method: 'HEAD', headers: new Headers() }, clientId: 'c', respondWith: resolve })).then((r) => r.status);

test('it asks the page again after a minute, and at once after a lock', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  assert.equal(await read(), 200); assert.equal(await read(), 200); assert.equal(asked, 1);
  page = 'locked'; // and no message about it came through
  t.mock.timers.setTime(1_000_000 + 61_000);
  assert.equal(await read(), 403);
  page = 'open';
  assert.equal(await read(), 200);
  page = 'locked'; on.message({ data: { type: 'lock' } });
  assert.equal(await read(), 403);
});
test('a page too busy to answer does not cut off a file that is playing', async (t) => {
  page = 'open'; const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  assert.equal(await read(), 200);
  page = 'busy'; t.mock.timers.setTime(now + 61_000);
  assert.equal(await read(), 200);
});
