// What a receiver's page asks before it downloads, the free look at a limited link, and refusals in a browser tab.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { account, api, base, drop, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
after(stop);

const owner = await account();
const TEXT = 'Line of a note.\n'.repeat(100);
const PIC = 'data:image/png;base64,iVBORw0KGgo=';
const make = async (body = {}, file = {}) => {
  const slug = await drop(owner, { name: 'a.txt', mimetype: 'text/plain', bytes: Buffer.from(TEXT), ...file });
  const r = await api(`/mydrops/${slug}/links`, { as: owner, method: 'POST', json: body });
  assert.equal(r.status, 201, await r.clone().text());
  const { token, id } = await r.json();
  return { slug, token, id, used: () => raw('sharelinks').find((l) => l.token === token).downloads };
};
const get = (l, path, headers = {}) => fetch(`${base}/s/${l.token}${path}`, { redirect: 'manual', headers: { 'user-agent': 'a', ...headers } });
/** fetch() sets the Sec-Fetch headers itself. */
const visit = (path, headers) => new Promise((ok, no) => http.get(base + path, { headers: { 'user-agent': 'b', ...headers } }, (r) => { let body = ''; r.on('data', (d) => { body += d; }); r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body })); }).on('error', no));
const tab = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', accept: 'text/html' };

test('asking whether a download works counts nothing, and says no once it is used up', async () => {
  const l = await make({ max_downloads: 1 });
  assert.equal((await get(l, '/download?check=1')).status, 200);
  assert.equal(l.used(), 0);
  assert.equal((await (await get(l, '')).json()).can_download, true);
  await (await get(l, '/download')).arrayBuffer();
  for (const who of ['a', 'b']) {
    const r = await get(l, '/download?check=1', { 'user-agent': who });
    assert.equal(r.status, 410, who); assert.equal((await r.json()).code, 'limit');
  }
  const again = await get(l, '');
  if (again.ok) assert.equal((await again.json()).can_download, false);
  assert.equal(l.used(), 1);
});
test('the check follows the link: password, turned off, expired', async () => {
  const p = await make({ password: 'longer-one' });
  assert.equal((await get(p, '/download?check=1')).status, 401);
  const l = await make();
  await api(`/links/${l.id}`, { as: owner, method: 'PATCH', json: { revoked: true } });
  assert.equal((await (await get(l, '/download?check=1')).json()).code, 'revoked');
  const e = await make();
  raw('sharelinks').find((x) => x.token === e.token).expires_at = new Date(0);
  assert.equal((await (await get(e, '/download?check=1')).json()).code, 'expired');
});
test('the look at a text is free and never the whole file', async () => {
  const l = await make({ max_downloads: 1 });
  const { text } = await (await get(l, '/peek')).json();
  assert.ok(TEXT.startsWith(text) && text.length > 0 && text.length <= TEXT.length / 3, `${text.length}`);
  assert.equal(l.used(), 0);
  const tiny = await make({ max_downloads: 1 }, { bytes: Buffer.from('abcdef') });
  assert.equal((await (await get(tiny, '/peek')).json()).text, 'ab');
  const bin = await make({ max_downloads: 1 }, { bytes: Buffer.from([65, 0, 66, 67]) });
  assert.equal((await (await get(bin, '/peek')).json()).text, null);
});
test('no look without the password, on a link that ended, or on one with nothing left', async () => {
  const p = await make({ password: 'longer-one', max_downloads: 2 }, { row: { thumbnail: PIC } });
  assert.equal((await get(p, '/peek')).status, 401);
  assert.equal((await get(p, '/thumb')).status, 404);
  const l = await make({ max_downloads: 1 });
  await (await get(l, '/download')).arrayBuffer();
  assert.equal((await get(l, '/peek')).status, 410); // also for the reader who took it
  const off = await make({ max_downloads: 1 });
  await api(`/links/${off.id}`, { as: owner, method: 'PATCH', json: { revoked: true } });
  assert.equal((await get(off, '/peek')).status, 410);
});
test('the small picture is given for pictures and videos, not for documents, and not once used up', async () => {
  const pic = await make({ max_downloads: 1 }, { name: 'a.png', mimetype: 'image/png', row: { thumbnail: PIC } });
  assert.equal((await get(pic, '/thumb')).status, 200);
  assert.equal(pic.used(), 0);
  await (await get(pic, '/download')).arrayBuffer();
  assert.equal((await get(pic, '/thumb')).status >= 400, true);
  const doc = await make({ max_downloads: 1 }, { row: { thumbnail: PIC } });
  assert.equal((await get(doc, '/thumb')).status, 404);
});
test('a refused download in a browser tab leads to the page; everything else gets JSON', async () => {
  const l = await make({ max_downloads: 1 });
  await (await get(l, '/download')).arrayBuffer();
  const r = await visit(`/s/${l.token}/download`, tab);
  assert.equal(r.status, 302); assert.ok(r.headers.location.endsWith(`/s/${l.token}`)); assert.equal(r.headers['cache-control'], 'no-store');
  for (const h of [{}, { accept: 'text/html' }, { ...tab, 'sec-fetch-dest': 'iframe' }]) {
    const j = await visit(`/s/${l.token}/download`, h);
    assert.equal(j.status, 410); assert.equal(JSON.parse(j.body).code, 'limit');
  }
  assert.ok((await visit('/download/none12345', tab)).headers.location.endsWith('/file/none12345'));
  assert.equal((await visit('/download/none12345', {})).status, 404);
  const bad = (await visit(`/s/${encodeURIComponent('//evil.example')}/download`, tab)).headers.location;
  assert.equal(new URL(bad).pathname, '/s/%2F%2Fevil.example');
  const ok = await make();
  assert.equal((await visit(`/s/${ok.token}/download`, tab)).status, 200);
});
