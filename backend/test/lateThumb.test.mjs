// A picture for a file that was stored without one.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const me = await account(), other = await account(), PIC = 'data:image/jpeg;base64,/9j/4AAQ', NEW = 'data:image/jpeg;base64,/9j/NEW';
const put = async (slug, thumbnail, as = me) => { const r = await api(`/mydrops/${slug}/thumb`, { ...(as && { as }), method: 'PUT', json: { thumbnail } }); return { status: r.status, ...(await r.json()) }; };
const stored = (slug) => raw('userfiles').find((f) => f.slug === slug).thumbnail;

test('stored once, and then it stays', async () => {
  const slug = await drop(me);
  assert.deepEqual(await put(slug, PIC), { status: 200, stored: true }); assert.equal(stored(slug), PIC);
  assert.deepEqual(await put(slug, NEW), { status: 200, stored: false }); assert.equal(stored(slug), PIC);
});
test('not for someone else\'s file, one in Trash or an encrypted one', async () => {
  const theirs = await drop(other), gone = await drop(me, { row: { trashed_at: new Date() } }), sealed = await drop(me, { row: { mimetype: 'application/vnd.voidbox.encrypted' } });
  for (const slug of [theirs, gone, sealed, 'no-such-file']) assert.equal((await put(slug, PIC)).stored, false);
  for (const slug of [theirs, gone, sealed]) assert.ok(!stored(slug));
});
test('only small pictures, and only when signed in', async () => {
  const slug = await drop(me);
  for (const bad of [undefined, '', 5, { $ne: null }, 'data:image/svg+xml;base64,AAAA', 'https://example.com/a.jpg', `data:image/jpeg;base64,${'A'.repeat(5_000_000)}`]) assert.ok([400, 413].includes((await put(slug, bad).catch(() => ({ status: 413 }))).status), String(bad).slice(0, 40));
  assert.equal((await put(slug, PIC, null)).status, 401); assert.ok(!stored(slug));
});
