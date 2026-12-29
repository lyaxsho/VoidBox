// Request limits by path, and how many connections one viewer may hold.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.VOIDBOX_LOCAL_DEV = ''; // the strict limits
const { account, api, base, drop, models, stop } = await import('./helpers/app.mjs');
const { EVENTS, STREAMS } = await import('../dist/limits.js');
after(stop);

const general = (r) => r.headers.get('ratelimit-policy');
test('the general limit goes by the path, not by what the query says', async () => {
  for (const q of ['?x=/mydrops', '?x=/api/mydrops', '?x=/upload-progress/1', '?/mydrops']) {
    assert.match(general(await api(`/auth/nothing${q}`)), /^300;/, q);
    assert.match(general(await api(`/admin/verify${q}`, { method: 'POST', json: {} })), /^300;/, q);
  }
  const me = await account();
  assert.match(general(await api('/mydrops', { as: me })), /^600;/); // its own, larger one
  assert.match(general(await api('/mydrops/trash', { as: me })), /^60;/);
  assert.match(general(await api('/mydrops/x', { as: me, method: 'PATCH', json: {} })), /^(900|200);/);
});
test('one address may hold only so many live connections, and gets them back', async () => {
  const open = () => new Promise((ok) => http.get(`${base}/notifications/stream`, (res) => ok(res)));
  const held = [];
  for (let i = 0; i < EVENTS.perAddress; i++) { const r = await open(); assert.equal(r.statusCode, 200); held.push(r); }
  assert.equal((await open()).statusCode, 204);
  held.pop().destroy();
  await new Promise((r) => setTimeout(r, 50));
  const again = await open();
  assert.equal(again.statusCode, 200);
  for (const r of [...held, again]) r.destroy();
});
test('a viewer with every place taken waits, and gets one as soon as a file is through', async () => {
  const me = await account();
  const big = Buffer.alloc(30 * 1024 ** 2, 7);
  const { default: fs } = await import('node:fs');
  const { default: path } = await import('node:path');
  const file = path.join(process.env.UPLOAD_TEMP_DIR, 'big.bin');
  fs.writeFileSync(file, big);
  const slug = await drop(me, {}); // read from its temp file while it is on its way to Telegram
  await models.File.updateOne({ slug }, { $set: { temp_file_path: file, tg_upload_status: 'pending', size: big.length } });
  const get = (range) => new Promise((ok) => http.get(`${base}/download/${slug}?preview=1`, { headers: { authorization: `Bearer ${me.token}`, ...(range && { range }) } }, ok));
  const stuck = [];
  for (let i = 0; i < STREAMS.perViewer; i++) { const r = await get(); assert.equal(r.statusCode, 200); r.pause(); stuck.push(r); }
  let got = null;
  const next = get('bytes=0-9').then((r) => { got = r; r.resume(); });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(got, null);
  stuck.pop().destroy();
  await next;
  assert.equal(got.statusCode, 206);
  for (const r of stuck) r.destroy();
});
test('a viewer who leaves early does not keep the temp file open (a deleted open file still fills the disk)', async (t) => {
  const { default: fs } = await import('node:fs/promises');
  const opened = [], real = fs.open;
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await real(...args);
    opened.push(handle);
    return handle;
  });
  const me = await account();
  const slug = await drop(me, { name: 'a.mp4', mimetype: 'video/mp4', bytes: Buffer.alloc(30 * 1024 ** 2, 7) });
  for (const range of [undefined, 'bytes=0-', 'bytes=1000-']) {
    const r = await new Promise((ok) => http.get(`${base}/download/${slug}?preview=1`, { headers: { authorization: `Bearer ${me.token}`, ...(range && { range }) } }, ok));
    assert.equal(r.statusCode, range ? 206 : 200);
    r.destroy();
  }
  for (let i = 0; i < 100 && opened.some((s) => s.fd !== -1); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(opened.length, 3);
  assert.equal(opened.filter((s) => s.fd !== -1).length, 0, 'still open');
});
