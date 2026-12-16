import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPlayback, parseProbe } from '../dist/mediaLibrary.js';

test('startup t=0 and tiny positions are ignored', () => {
  assert.equal(nextPlayback(0, 600), null);
  assert.equal(nextPlayback(3, 600), null);
  assert.equal(nextPlayback(NaN, 600), null);
});
test('mid-video position is kept', () => {
  assert.deepEqual(nextPlayback(120, 600), { position: 120, duration: 600, finished: false });
});
test('95% marks finished and clears position', () => {
  assert.deepEqual(nextPlayback(571, 600), { position: 0, duration: 600, finished: true });
});
test('parseProbe reads 4K HDR HEVC with 5.1 audio', () => {
  const m = parseProbe({ format: { duration: '2471.52', bit_rate: '18000000' }, streams: [
    { codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160, color_transfer: 'smpte2084', avg_frame_rate: '24000/1001' },
    { codec_type: 'audio', codec_name: 'eac3', channels: 6 },
  ] });
  assert.equal(m.w, 3840); assert.equal(m.h, 2160); assert.equal(m.hdr, true); assert.equal(m.vc, 'hevc');
  assert.equal(m.ch, 6); assert.equal(m.ac, 'eac3'); assert.equal(m.dur, 2471.5); assert.equal(m.fps, 23.98);
});
test('parseProbe skips cover art stream', () => {
  const m = parseProbe({ format: {}, streams: [{ codec_type: 'video', codec_name: 'mjpeg', width: 600, height: 600, disposition: { attached_pic: 1 } }] });
  assert.equal(m.w, undefined);
});
