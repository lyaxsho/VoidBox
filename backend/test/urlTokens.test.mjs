// Tokens that travel in URLs open file bytes (or thumbnails) and nothing else.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, drop, jwtAuth, models, stop } from './helpers/app.mjs';
after(stop);

const me = await account();
const download = jwtAuth.signDownloadToken(me.id);
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

test('a download token opens bytes, thumbnails and ZIPs, by GET and HEAD', async () => {
  const slug = await drop(me, { row: { thumbnail: JPEG } });
  assert.equal(await (await api(`/download/${slug}?token=${download}`)).text(), 'hello');
  assert.equal((await api(`/download/${slug}?token=${download}`, { method: 'HEAD' })).status, 200);
  assert.equal((await api(`/thumb/${slug}?token=${download}`)).status, 200);
  const { id } = await (await api('/zip', { as: me, method: 'POST', json: { slugs: [slug] } })).json();
  const zip = await api(`/zip/${id}?token=${download}`);
  assert.equal(zip.status, 200);
  assert.ok((await zip.arrayBuffer()).byteLength > 100);
});

test('it is no login: reads and writes on the account refuse it', async () => {
  const slug = await drop(me);
  const refused = [
    ['GET', '/mydrops'], ['GET', '/folders'], ['GET', '/vault'], ['GET', '/tokens'], ['GET', '/auth/me'], ['GET', '/links'], ['GET', '/me/organisation'], ['GET', '/shared-with-me'],
    ['POST', '/folders', { name: 'x' }], ['POST', '/tokens', { name: 'x' }], ['POST', '/zip', { slugs: [slug] }], ['POST', '/upload/resumable', { name: 'a', size: 1 }],
    ['PATCH', '/auth/change-name', { firstName: 'x' }], ['PATCH', `/mydrops/${slug}`, { name: 'x' }], ['PATCH', `/mydrops/${slug}/share`, { access: 'link' }],
    ['DELETE', '/vault'], ['DELETE', `/mydrops/${slug}`],
  ];
  for (const [method, path, json] of refused) {
    const r = await api(`${path}?token=${download}`, { method, json });
    assert.equal(r.status, 401, `${method} ${path}`);
  }
  // Also not with a path that only looks like a download.
  assert.equal((await api(`/mydrops?token=${download}&x=/api/download/a`)).status, 401);
  assert.ok(await models.File.exists({ slug }));
});

test('it never works as a header, and a login never works in the URL', async () => {
  const slug = await drop(me);
  assert.equal((await api(`/download/${slug}`, { headers: { authorization: `Bearer ${download}` } })).status, 401);
  assert.equal((await api(`/download/${slug}?token=${me.token}`)).status, 401);
});

test('a thumbnail token opens thumbnails only', async () => {
  const thumb = jwtAuth.signThumbToken(me.id);
  const slug = await drop(me, { row: { thumbnail: JPEG } });
  assert.equal((await api(`/thumb/${slug}?token=${thumb}`)).status, 200);
  assert.equal((await api(`/download/${slug}?token=${thumb}`)).status, 401);
  assert.equal((await api(`/mydrops?token=${thumb}`)).status, 401);
  const { user } = await (await api('/auth/me', { as: me })).json();
  assert.equal((await api(`/thumb/${slug}?token=${user.thumb_token}`)).status, 200);
});
