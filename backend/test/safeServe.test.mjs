import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, stop } from './helpers/app.mjs';
after(stop);
const me = await account();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const pdf = Buffer.from('%PDF-1.7\n%%EOF');
const plain = Buffer.from('Sample text. नमस्ते');
const get = async (name, mimetype, bytes, query = '?preview=1', headers = {}) => {
  const slug = await drop(me, { name, mimetype, bytes, file: { access: 'link' } });
  return api(`/download/${slug}${query}`, { headers });
};
async function check(r, expectedBytes, type = 'application/octet-stream', status = 200) {
  assert.equal(r.status, status);
  assert.equal(r.headers.get('content-type'), type);
  assert.equal(r.headers.get('content-disposition').split(';')[0], type === 'application/octet-stream' ? 'attachment' : 'inline');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('content-security-policy'), /^sandbox; default-src 'none'/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), expectedBytes);
}

test('pages and scripts download even when labeled as an image, video or text', async () => {
  const page = Buffer.from('<html>Example</html>');
  for (const type of ['text/html', 'Text/HTML; charset=utf-8', 'application/xhtml+xml', 'text/xml', 'text/javascript',
    'image/anything+xml', 'image/png', 'video/mp4', 'audio/mpeg', 'text/plain', 'application/octet-stream', 'nonsense']) {
    await check(await get('example.png', type, page), page);
  }
});

test('PDFs always download, including when mislabeled or previewed', async () => {
  for (const type of ['application/pdf', 'application/octet-stream', 'text/plain', 'image/jpeg']) {
    for (const q of ['', '?preview=1']) await check(await get('file.pdf', type, pdf, q), pdf);
  }
});
test('an SVG shows as a picture on a page, but as an address it only saves', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  for (const q of ['', '?preview=1']) {
    const r = await get('image.svg', 'image/svg+xml', svg, q);
    assert.equal(r.headers.get('content-type'), 'image/svg+xml');
    assert.equal(r.headers.get('content-disposition').split(';')[0], 'attachment');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy'), /^sandbox; default-src 'none'/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), svg);
  }
});

test('a matching signature enables sandboxed previews only on request', async () => {
  for (const [name, mime, bytes, expected = mime] of [
    ['a.png', 'image/png', png],
    ['a.png', 'application/octet-stream', png, 'image/png'],
    ['a.jpg', 'image/jpg', Buffer.from('ffd8ffe000104a46494600', 'hex'), 'image/jpeg'],
    ['a.mp4', 'video/mp4', Buffer.from('000000146674797069736f6d0000000169736f6d', 'hex')],
    ['a.mp3', 'audio/mpeg', Buffer.from('49443304000000000000', 'hex')],
    ['a.txt', 'text/plain', plain],
    ['clip.avi', 'application/octet-stream', Buffer.from('RIFF....AVI '), 'video/x-msvideo'],
  ]) {
    await check(await get(name, mime, bytes), bytes, expected);
    await check(await get(name, mime, bytes, ''), bytes);
  }
});

test('empty, truncated, mismatched or malformed inputs stay attachments', async () => {
  for (const [mime, bytes] of [
    ['image/png', Buffer.alloc(0)], ['image/png', png.subarray(0, 5)], ['image/jpeg', png],
    ['text/plain', Buffer.from([0x41, 0x00])], ['text/plain', Buffer.from([0x41, 0xff])],
  ]) await check(await get('a.png', mime, bytes), bytes);
});

test('a later range cannot supply its own signature, and exact range bytes still arrive', async () => {
  const bytes = Buffer.concat([plain, png]);
  const r = await get('a.png', 'image/png', bytes, '?preview=1', { range: `bytes=${plain.length}-` });
  assert.equal(r.headers.get('content-range'), `bytes ${plain.length}-${bytes.length - 1}/${bytes.length}`);
  await check(r, png, 'application/octet-stream', 206);
  await check(await get('a.png', 'image/png', png, '?preview=1', { range: 'bytes=0-9' }), png.subarray(0, 10), 'image/png', 206);
});

test('share downloads and both thumbnail endpoints check the source bytes', async () => {
  const thumbnail = 'data:image/png;base64,' + plain.toString('base64');
  const slug = await drop(me, { name: 'image.png', mimetype: 'image/png', bytes: plain, row: { thumbnail } });
  const link = await api(`/mydrops/${slug}/links`, { as: me, method: 'POST', json: {} });
  assert.equal(link.status, 201);
  const { token } = await link.json();
  await check(await api(`/s/${token}/download?preview=1`), plain);
  assert.equal((await api(`/thumb/${slug}`, { as: me })).status, 404);
  assert.equal((await api(`/s/${token}/thumb`)).status, 404);
  assert.equal((await api(`/mydrops/${slug}/thumb`, { as: me, method: 'PUT', json: { thumbnail } })).status, 400);
});

test('every answer says nosniff', async () => {
  assert.equal((await api('/limits')).headers.get('x-content-type-options'), 'nosniff');
});
