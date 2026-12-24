// What a stored file may open as: pictures, media, PDF and text; anything else only saves.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, stop } from './helpers/app.mjs';
after(stop);
const me = await account();
const get = async (name, mimetype, query = '?preview=1') => {
  const slug = await drop(me, { name, mimetype, file: { access: 'link' } });
  const r = await api(`/download/${slug}${query}`);
  return { type: r.headers.get('content-type'), how: r.headers.get('content-disposition').split(';')[0], csp: r.headers.get('content-security-policy'), sniff: r.headers.get('x-content-type-options'), status: r.status };
};

test('pages and scripts are bytes to save, whatever type the upload claimed', async () => {
  for (const [name, type] of [['a.html', 'text/html'], ['a.dat', 'Text/HTML; charset=utf-8'], ['a.xhtml', 'application/xhtml+xml'], ['a.xml', 'text/xml'], ['a.js', 'text/javascript'], ['a', 'image/anything+xml'], ['a', 'nonsense']]) {
    const r = await get(name, type);
    assert.equal(r.how, 'attachment', type);
    assert.ok(!/html|xml|script/.test(r.type), `${type} left as ${r.type}`);
    assert.equal(r.sniff, 'nosniff');
    assert.match(r.csp, /^sandbox; default-src 'none'/);
  }
});

test('an SVG still draws in an <img>, but its address saves instead of opening', async () => {
  for (const type of ['image/svg+xml', 'IMAGE/SVG+XML', 'application/octet-stream']) {
    const r = await get('a.svg', type);
    assert.deepEqual([r.type, r.how], ['image/svg+xml', 'attachment']);
    assert.match(r.csp, /^sandbox/);
  }
});

test('pictures, video, sound and text open in place, sandboxed', async () => {
  for (const [name, type] of [['a.png', 'image/png'], ['a.jpg', 'image/jpg'], ['a.mp4', 'video/mp4'], ['a.mp3', 'audio/mpeg'], ['a.txt', 'text/plain']]) {
    const r = await get(name, type);
    assert.deepEqual([r.type.split(';')[0], r.how, r.sniff], [type, 'inline', 'nosniff']);
    assert.match(r.csp, /^sandbox/);
    assert.equal((await get(name, type, '')).how, 'attachment');
  }
  assert.equal((await get('clip.avi', 'application/octet-stream')).type, 'video/x-msvideo');
});

test('a PDF opens, also without the preview flag, and is not sandboxed', async () => {
  for (const q of ['', '?preview=1']) assert.deepEqual(await get('a.pdf', 'application/pdf', q), { type: 'application/pdf', how: 'inline', csp: null, sniff: 'nosniff', status: 200 });
});

test('every answer says nosniff', async () => {
  assert.equal((await api('/limits')).headers.get('x-content-type-options'), 'nosniff');
});
