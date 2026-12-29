// Share links with a download limit, how files are counted, and tries at a link's password.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { account, api, base, drop, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
import { ShareLink } from '../dist/shareLinkModel.js';
import { reserveTry, triesLeft, resetTries } from '../dist/shareLinks.js';
after(stop);

const SIZE = 200_000;
const owner = await account();
const make = async (body = {}, file = {}) => {
  const slug = await drop(owner, { name: 'v.mp4', mimetype: 'video/mp4', bytes: Buffer.alloc(SIZE, 1), ...file });
  const r = await api(`/mydrops/${slug}/links`, { as: owner, method: 'POST', json: body });
  assert.equal(r.status, 201, await r.clone().text());
  const { token } = await r.json();
  return { slug, token, used: () => raw('sharelinks').find((l) => l.token === token).downloads };
};
/** One reader is one browser. `cut`: hang up after this many bytes. */
const read = async (l, who, { range, preview, headers = {}, cut } = {}) => {
  const r = await fetch(`${base}/s/${l.token}/download${preview ? '?preview=1' : ''}`, { headers: { 'user-agent': who, ...(range && { range }), ...headers } });
  if (cut) await r.body.cancel(); else await r.arrayBuffer();
  await new Promise((ok) => setTimeout(ok, 15));
  return r;
};

test('previews and pieces count when nothing was counted for them yet', async () => {
  for (const how of [{ preview: true }, { range: 'bytes=1-' }, { preview: true, range: 'bytes=5-' }, { range: 'bytes=-199999' }]) {
    const l = await make({ max_downloads: 1 });
    assert.ok((await read(l, 'a', how)).ok);
    assert.equal(l.used(), 1, JSON.stringify(how));
    assert.equal((await read(l, 'b', how)).status, 410);
    assert.equal((await read(l, 'b')).status, 410);
  }
});
test('after its download, a reader gets no second copy in any form', async () => {
  const l = await make({ max_downloads: 1 });
  assert.equal((await read(l, 'a')).status, 200);
  for (const how of [{}, { preview: true }, { range: 'bytes=1-' }, { range: 'bytes=0-' }, { preview: true, range: 'bytes=0-' }]) assert.equal((await read(l, 'a', how)).status, 410, JSON.stringify(how));
});
test('watching with seeking, then downloading, is one', async () => {
  const l = await make({ max_downloads: 1 });
  // A player asks for the start and the end at once, before the first is counted.
  const first = await Promise.all([read(l, 'tv', { preview: true, range: 'bytes=0-1000' }), read(l, 'tv', { preview: true, range: 'bytes=190000-' })]);
  assert.deepEqual(first.map((r) => r.status), [206, 206]);
  for (const at of [100_000, 20_000, 150_000]) {
    const r = await read(l, 'tv', { preview: true, range: `bytes=${at}-` });
    assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), `bytes ${at}-${SIZE - 1}/${SIZE}`);
  }
  assert.equal((await api(`/s/${l.token}`, { headers: { 'user-agent': 'tv' } })).status, 200); // the page opens again
  assert.equal((await api(`/s/${l.token}`, { headers: { 'user-agent': 'other' } })).status, 410);
  assert.equal((await read(l, 'tv')).status, 200);
  assert.equal(l.used(), 1);
});
test('what one count covers runs out', async () => {
  const l = await make({ max_downloads: 1 });
  let copies = 0;
  while ((await read(l, 'a', { preview: true, range: 'bytes=0-' })).ok) if (++copies > 10) break;
  assert.ok(copies >= 2 && copies <= 3, `${copies}`);
});
test('a phone that changes address keeps its place by cookie', async () => {
  const l = await make({ max_downloads: 1 });
  const r = await read(l, 'wifi', { preview: true, range: 'bytes=0-9' });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  assert.match(r.headers.get('set-cookie'), /HttpOnly/);
  assert.equal((await read(l, 'mobile', { preview: true, range: 'bytes=10-20', headers: { cookie } })).status, 206);
  assert.equal((await read(l, 'mobile', { preview: true, range: 'bytes=10-20' })).status, 410);
});
test('without a limit nothing changes: previews are free, downloads are counted', async () => {
  const l = await make();
  await read(l, 'a', { preview: true }); await read(l, 'a', { preview: true, range: 'bytes=9-' });
  assert.equal(l.used(), 0);
  await read(l, 'a'); await read(l, 'a'); await read(l, 'a', { range: 'bytes=100-' });
  assert.equal(l.used(), 2);
  assert.equal(raw('files').find((f) => f.slug === l.slug).download_count, 2);
});
test('a file\'s own address counts a download that starts past the first byte', async () => {
  const slug = await drop(owner, { bytes: Buffer.alloc(1000), file: { access: 'link' } });
  const get = (range) => api(`/download/${slug}`, { headers: { 'user-agent': 'z', range } }).then((r) => r.arrayBuffer());
  await get('bytes=1-'); await get('bytes=500-');
  assert.equal(raw('files').find((f) => f.slug === slug).download_count, 1);
});
test('the per-file rate limit covers previews and pieces that start a reading', async () => {
  const slug = await drop(owner, { bytes: Buffer.alloc(1000), file: { access: 'link' } });
  const left = async (path, range) => { const r = await api(path, { headers: { 'user-agent': 'q', ...(range && { range }) } }); await r.arrayBuffer(); return Number(r.headers.get('ratelimit-remaining') ?? NaN); };
  const a = await left(`/download/${slug}?preview=1`), b = await left(`/download/${slug}?preview=1`);
  assert.equal(b, a - 1);
  assert.ok(await left(`/download/${slug}?preview=1`, 'bytes=5-9') > 5000, 'seeking is free'); // only the wide limit for all media
});
test('tries are per address, with a high cap for everybody together', async () => {
  const t = 'd'.repeat(32), now = 5_000_000;
  for (let i = 0; i < 5; i++) assert.equal(await reserveTry(t, now, 'guesser'), null);
  assert.ok(await reserveTry(t, now, 'guesser') > 0);
  assert.equal(await reserveTry(t, now, 'recipient'), null, 'somebody else still gets in');
  await resetTries(t, 'recipient');
  assert.equal(await triesLeft(t, now, 'recipient'), 5); assert.equal(await triesLeft(t, now, 'guesser'), 0);
  let all = 0; for (let i = 0; i < 200; i++) if (await reserveTry(t, now, `x${i}`) === null) all++;
  assert.ok(all < 60);
  await resetTries(t);
  assert.equal(await reserveTry(t, now, 'guesser'), null, 'a new password starts everybody fresh');
});
test('new link passwords are longer, old ones keep working', async () => {
  const slug = await drop(owner);
  const link = (password) => api(`/mydrops/${slug}/links`, { as: owner, method: 'POST', json: { password } });
  assert.equal((await link('1234')).status, 400);
  const { token } = await (await link('longer-one')).json();
  const bcrypt = (await import('bcrypt')).default;
  await models.File.db.collection('sharelinks').updateOne({ token }, { $set: { password_hash: await bcrypt.hash('1234', 4) } });
  assert.equal((await api(`/s/${token}/unlock`, { method: 'POST', json: { password: '1234' } })).status, 200);
});
test('a link with a password says who shares it and nothing about the file, until it is unlocked', async () => {
  const seen = async (fields) => {
    const owner = await account(fields), slug = await drop(owner, { name: 'Secret plan.pdf', bytes: Buffer.alloc(1234), mimetype: 'application/pdf', file: { access: 'link' } });
    const { token } = await (await api(`/mydrops/${slug}/links`, { as: owner, method: 'POST', json: { password: 'longer-one', label: 'for Dev', max_downloads: 3, expires_in_days: 7 } })).json();
    return { token, email: owner.user.email, body: await (await api(`/s/${token}`)).json() };
  };
  const named = await seen({ first_name: 'Asha', last_name: 'Rao' });
  assert.deepEqual(named.body, { needs_password: true, unlocked: false, shared_by: 'Asha Rao' });
  const { grant } = await (await api(`/s/${named.token}/unlock`, { method: 'POST', json: { password: 'longer-one' } })).json();
  const open = await (await api(`/s/${named.token}`, { headers: { 'x-link-grant': grant } })).json();
  assert.deepEqual([open.unlocked, open.name, open.size, open.label], [true, 'Secret plan.pdf', 1234, 'for Dev']);
  // No name of their own: nothing from the address takes its place.
  for (const fields of [{ first_name: ' ' }, { first_name: 'someone', email: 'SomeOne@example.com' }, { first_name: 'a@b.example' }, { first_name: ' \u202e ' }]) {
    const { body } = await seen(fields);
    assert.deepEqual(body, { needs_password: true, unlocked: false, shared_by: null }, JSON.stringify(fields));
  }
});
test('whoever opens a shared file is told who sent it: a name, never an address', async () => {
  const sender = await account({ first_name: 'Asha', last_name: 'Rao' }), other = await account();
  const slug = await drop(sender, { file: { access: 'link' } });
  const { token } = await (await api(`/mydrops/${slug}/links`, { as: sender, method: 'POST', json: {} })).json();
  assert.equal((await (await api(`/s/${token}`)).json()).shared_by, 'Asha Rao');
  for (const as of [undefined, other]) {
    const text = await (await api(`/file/${slug}`, { as })).text();
    assert.equal(JSON.parse(text).shared_by, 'Asha Rao');
    assert.ok(!text.includes(sender.user.email));
  }
  assert.ok(!('shared_by' in await (await api(`/file/${slug}`, { as: sender })).json()));
  const quiet = await account({ first_name: 'someone', email: 'someone@quiet.example' }), theirs = await drop(quiet, { file: { access: 'link' } });
  assert.equal((await (await api(`/file/${theirs}`)).json()).shared_by, null);
});
test('the list of links can include files open to anyone at their own address', async () => {
  const me = await account(), other = await account();
  const open = await drop(me, { name: 'open.pdf', file: { access: 'link' } });
  await drop(me, { name: 'private.pdf', file: { access: 'restricted' } });
  await drop(me, { name: 'over.pdf', file: { access: 'link', expiry_at: new Date(Date.now() - 1000) } });
  await drop(other, { name: 'theirs.pdf', file: { access: 'link' } });
  const binned = await drop(me, { name: 'binned.pdf', file: { access: 'link' } });
  await models.UserFile.updateOne({ slug: binned }, { $set: { trashed_at: new Date() } });
  const list = async (q) => (await (await api(`/links${q}`, { as: me })).json());
  assert.ok(!('default_links' in await list('')), 'as before when not asked for');
  assert.deepEqual((await list('?defaults=1')).default_links.map((d) => d.slug), [open]);
});

/** A whole download that stops reading after `bytes`, so the server is still sending. `stop` hangs up. */
const slowDownload = (l, who, bytes) => new Promise((resolve, reject) => {
  const req = http.get(`${base}/s/${l.token}/download`, { headers: { 'user-agent': who } }, (res) => {
    let got = 0;
    res.on('error', () => {});
    res.on('data', (part) => {
      got += part.length;
      if (got < bytes || res.isPaused()) return;
      res.pause();
      resolve({ status: res.statusCode, stop: async () => { req.destroy(); await new Promise((ok) => setTimeout(ok, 100)); } });
    });
    if (res.statusCode !== 200) { res.resume(); resolve({ status: res.statusCode, stop: async () => {} }); }
  });
  req.on('error', reject);
});
const BIG = { bytes: Buffer.alloc(40 * 1024 * 1024, 1) };

test('hanging up near the end of a download does not earn a second copy', async () => {
  const l = await make({ max_downloads: 1 }, BIG);
  const first = await slowDownload(l, 'cutter', 30 * 1024 * 1024);
  await first.stop();
  assert.equal((await read(l, 'cutter')).status, 410);
  assert.equal(l.used(), 1);
});
test('a running download does not lock out the same reader', async () => {
  const l = await make({ max_downloads: 1 }, BIG);
  const running = await slowDownload(l, 'busy', 1024 * 1024);
  try {
    assert.equal((await api(`/s/${l.token}`, { headers: { 'user-agent': 'busy' } })).status, 200, 'the page still opens');
    assert.equal((await read(l, 'busy', { range: 'bytes=100-200' })).status, 206, 'a parallel piece is served');
    assert.equal((await read(l, 'busy')).status, 410, 'a second whole copy is not');
    assert.equal(l.used(), 1);
  } finally { await running.stop(); }
});
test('two people behind one address and browser can download an unlimited link at once', async () => {
  const l = await make({}, BIG);
  const running = await slowDownload(l, 'office', 1024 * 1024);
  try { assert.equal((await read(l, 'office')).status, 200); } finally { await running.stop(); }
});
test('finished downloads leave nothing on the link that could fill it up', async () => {
  const receipts = (l) => raw('sharelinks').find((x) => x.token === l.token).debit_receipts?.length ?? 0;
  for (const body of [{}, { max_downloads: 5 }]) {
    const l = await make(body);
    for (const who of ['r1', 'r2']) assert.equal((await read(l, who)).status, 200);
    assert.equal((await read(l, 'r3', { preview: true })).status, 200);
    assert.equal(receipts(l), 0, JSON.stringify(body));
  }
});
test('an unlimited link keeps working however many receipts it holds', async () => {
  const l = await make();
  const until = new Date(Date.now() + 3600_000);
  await ShareLink.updateOne({ token: l.token }, { $set: { debit_receipts: Array.from({ length: 1000 }, (_, i) => ({ id: `old${i}`, until })) } });
  assert.equal((await read(l, 'late')).status, 200);
});
