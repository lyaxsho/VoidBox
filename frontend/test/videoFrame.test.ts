import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

const { frame, api } = await load({ frame: 'lib/videoFrame', api: 'lib/api' });
const flat = (r: number, g: number, b: number) => Array.from({ length: 16 }, () => [r, g, b, 255]).flat();

test('a black or nearly black frame counts as dark, a dim scene does not', () => {
  assert.ok(frame.brightness(flat(0, 0, 0)) < frame.DARK);
  assert.ok(frame.brightness(flat(16, 16, 16)) < frame.DARK);
  assert.ok(frame.brightness(flat(60, 45, 30)) > frame.DARK);
  assert.equal(Math.round(frame.brightness(flat(255, 255, 255))), 255);
  assert.equal(frame.brightness([]), 0);
});

test('the first look is where it always was; later ones are further in', () => {
  assert.deepEqual(frame.frameTimes(100), [1, 10, 25, 50]);
  assert.deepEqual(frame.frameTimes(8), [0.8, 2, 4]);
  assert.deepEqual(frame.frameTimes(0.1), [0]);
  assert.deepEqual(frame.frameTimes(Infinity), [0]);
});

/** A video whose picture has the brightness given for each second; `stuck` never finishes a second look. */
function fakeVideo(light: (t: number) => number, duration = 100, stuck = false) {
  let at = 0, looks = 0; const seen: number[] = [];
  const video: Record<string, unknown> = { videoWidth: 320, videoHeight: 180, duration, seeking: false, setAttribute() {}, removeAttribute() {}, get currentTime() { return at; },
    set currentTime(t: number) { at = t; seen.push(t); if (!(stuck && ++looks > 1)) setTimeout(() => (video.onseeked as () => void)?.()); },
    load() { setTimeout(() => { (video.onloadedmetadata as (() => void) | null)?.(); video.onloadedmetadata = null; }); } };
  const canvas = () => { let v = 0; return { width: 0, height: 0, toDataURL: () => `picture ${v}`, getContext: () => ({ fillRect() {}, drawImage: () => { v = light(at); }, getImageData: () => ({ data: Array.from({ length: 64 }, (_, i) => (i % 4 === 3 ? 255 : v)) }) }) }; };
  (document as unknown as { createElement: (t: string) => unknown }).createElement = (t) => (t === 'video' ? video : canvas());
  return seen;
}
const picture = () => api.generateThumbnail(new File(['x'], 'a.mp4', { type: 'video/mp4' }));

test('a video that opens on black is shown by a later frame', async () => {
  const seen = fakeVideo((t) => (t < 20 ? 0 : 90));
  assert.equal(await picture(), 'picture 90');
  assert.deepEqual(seen, [1, 10, 25]);
});
test('a video that starts bright is looked at once', async () => {
  const seen = fakeVideo(() => 120);
  assert.equal(await picture(), 'picture 120');
  assert.deepEqual(seen, [1]);
});
test('dark all through: the brightest of the frames', async () => {
  fakeVideo((t) => (t === 10 ? 20 : 5));
  assert.equal(await picture(), 'picture 20');
});
test('a second look that never ends leaves the first picture', async () => {
  fakeVideo(() => 3, 100, true);
  assert.equal(await picture(), 'picture 3');
});
