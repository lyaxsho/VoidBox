// What may open in a tab, and what a blob made from a file's bytes may be typed as.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, blobUrls, load, requests } from './helpers/browser.mjs';
import { blobType, opensInTab } from '../src/lib/safeType.ts';

const { vault, engine, cache, crypto: V } = await load({ vault: 'lib/vault/index', engine: 'lib/vault/engine', cache: 'lib/previewCache', crypto: 'lib/vault/crypto' });

test('Open is offered for PDFs and pictures, never for SVG or pages', () => {
  for (const t of ['application/pdf', 'image/png', 'image/jpeg']) assert.ok(opensInTab(t), t);
  for (const t of ['image/svg+xml', 'IMAGE/SVG+XML', 'text/html', 'video/mp4', '', undefined]) assert.ok(!opensInTab(t), String(t));
});

test('blob types: showable ones stay, documents become plain bytes', () => {
  assert.equal(blobType('Image/PNG'), 'image/png');
  assert.equal(blobType('application/pdf'), 'application/pdf');
  for (const t of ['text/html', 'image/svg+xml', 'image/SVG+xml; x=1', 'application/xhtml+xml', '']) assert.equal(blobType(t), 'application/octet-stream');
});

test('without a service worker, a decrypted file gets a blob address that cannot open as a page', async () => {
  await V.ready();
  const master = V.random(32);
  for (const [type, want] of [['text/html', 'application/octet-stream'], ['image/svg+xml', 'application/octet-stream'], ['application/pdf', 'application/pdf']]) {
    const plain = new Blob(['<b>hi</b>']);
    const src = await V.EncryptedSource.create(master, plain, { name: 'x', type, size: plain.size });
    const stored = await (await src.read(0, src.size)).arrayBuffer();
    answer({ '/download/s': ({ headers }: any) => { const [, a, b] = /bytes=(\d+)-(\d+)/.exec(headers.get('range'))!; return new Response(stored.slice(Number(a), Number(b) + 1), { status: 206 }); } });
    vault.entries.set('s', { slug: 's', key: await V.fileKeyFor(master, src.prelude), head: V.toB64(src.prelude), box: '', stored: src.size, meta: src.meta });
    await engine.prepare('s');
    const url = vault.entries.get('s').blobUrl;
    assert.equal(blobUrls.get(url)!.type, want);
    assert.equal(await blobUrls.get(url)!.text(), '<b>hi</b>');
    vault.entries.clear();
  }
});

test('a plain SVG is previewed from its own address, a picture from a cached copy', async () => {
  const typed = (type: string) => () => new Response('x', { headers: { 'Content-Type': type } });
  answer({ '/download/svg': typed('image/svg+xml'), '/download/png': typed('image/png') });
  assert.match(await cache.getCachedPreviewUrl('svg'), /^https:\/\/app\.test\/api\/download\/svg/);
  assert.match(await cache.getCachedPreviewUrl('png'), /^blob:/);
  assert.equal(requests.length, 2);
});
