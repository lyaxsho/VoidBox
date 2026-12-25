import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, load, requests, tick } from './helpers/browser.mjs';

const { keep } = await load({ keep: 'lib/keepThumb' });
let light = 200;
(globalThis as Record<string, unknown>).Image = class { naturalWidth = 1000; naturalHeight = 500; onload?: () => void; set src(_: string) { setTimeout(() => this.onload?.()); } };
(document as unknown as { createElement: () => unknown }).createElement = () => ({ width: 0, height: 0, toDataURL() { return `data:image/jpeg;base64,${(this as { width: number }).width}`; }, getContext: () => ({ fillRect() {}, drawImage() {}, getImageData: () => ({ data: [light, light, light, 255] }) }) });
const file = (slug: string, more = {}) => ({ id: slug, slug, name: slug, type: 'file', mimetype: 'image/jpeg', ...more });
answer({ '*': { stored: true } });

test('a picture drawn from the whole file is sent once, small', async () => {
  keep.keepThumb(file('a'), 'blob:x'); keep.keepThumb(file('a'), 'blob:x'); await tick(30);
  assert.deepEqual(requests.map((r: { method: string; path: string; body: string }) => [r.method, r.path, JSON.parse(r.body)]), [['PUT', '/mydrops/a/thumb', { thumbnail: 'data:image/jpeg;base64,560' }]]);
});
test('never for encrypted files, other people\'s, or ones that have a picture', async () => {
  requests.length = 0; await tick(1050);
  keep.keepThumb(file('b', { encrypted: true }), 'blob:x'); keep.keepThumb(file('c', { mimetype: 'application/vnd.voidbox.encrypted' }), 'blob:x');
  keep.keepThumb(file('d', { shared_with_me: true }), 'blob:x'); keep.keepThumb(file('e', { thumbnail: '/thumb/e' }), 'blob:x'); keep.keepThumb(file('f'), 'https://elsewhere.test/x.jpg');
  await tick(30); assert.equal(requests.length, 0);
});
test('a black video frame is not kept', async () => {
  light = 3; keep.keepThumb(file('v', { mimetype: 'video/mp4' }), 'data:image/jpeg;base64,x'); await tick(30); assert.equal(requests.length, 0);
});
