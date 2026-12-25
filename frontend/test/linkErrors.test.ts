// A link that failed: the Transfers row gets the server's own reason, whatever it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, load } from './helpers/browser.mjs';

localStorage.setItem('voidbox_token', 'token-a'); localStorage.setItem('voidbox_user', JSON.stringify({ id: 'a' }));
const { transfers } = await load({ transfers: 'lib/transfers' });

test('each reason reaches its own row, and a wait for space is marked', async () => {
  const reasons = ['That site won’t share this file without a sign-in.', 'There’s no file at that link anymore.', 'That link opens a web page, not a file. Copy the download button’s link instead.', 'The connection to that site failed. Try again.'];
  const job = (id: string, more: object) => ({ id, url: 'https://x.test/a.txt', host: 'x.test', name: 'a.txt', received: 0, total: null, upload_id: `u-${id}`, ...more });
  const jobs = [...reasons.map((error, i) => job(`f${i}`, { state: 'failed', error })), job('w', { state: 'waiting', waiting_for: 'space' }), job('q', { state: 'waiting' })];
  answer({ 'POST /upload/url': jobs[0], 'GET /upload/url': { jobs } });
  transfers.setTransferUser('a', () => {});
  await transfers.uploadFromLink('https://x.test/a.txt', {});
  const rows = transfers.getTransfers().links;
  assert.deepEqual(rows.filter((l: any) => l.state === 'failed').map((l: any) => l.error), reasons);
  assert.deepEqual(rows.filter((l: any) => l.state === 'waiting').map((l: any) => l.forSpace), [true, false]);
  transfers.setTransferUser(null, () => {});
});
