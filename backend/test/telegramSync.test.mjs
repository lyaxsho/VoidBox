import test from 'node:test';
import assert from 'node:assert/strict';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import { captionTags, fileOf, isUnlabelledUpload } from '../dist/telegramSync.js';
import { loginUrl } from '../dist/telegramQr.js';

const date = Date.UTC(2026, 11, 23, 9, 5, 7) / 1000;
const msg = (media, message = '') => new Api.Message({ id: 9, peerId: new Api.PeerUser({ userId: bigInt.one }), date, message, media });
const doc = (attributes, mimeType, size = 10) => new Api.MessageMediaDocument({ document: new Api.Document({ id: bigInt(5), accessHash: bigInt.one, fileReference: Buffer.alloc(0), date, mimeType, size: bigInt(size), dcId: 2, attributes }) });
const named = (fileName) => new Api.DocumentAttributeFilename({ fileName });

test('a document keeps its name, without path tricks', () => {
  const f = fileOf(msg(doc([named('../a/b\n.pdf')], 'application/pdf', 3_000_000_000), '#Work and #2026'));
  assert.equal(f.name, '.. a b .pdf');
  assert.equal(f.size, 3_000_000_000);
  assert.deepEqual(f.tags, ['Work', '2026']);
});

test('nameless media get a dated name', () => {
  assert.equal(fileOf(msg(doc([], 'video/mp4'))).name, 'video_2026-12-23_09-05-07.mp4');
  assert.equal(fileOf(msg(doc([new Api.DocumentAttributeAudio({ duration: 1, voice: true })], 'audio/ogg'))).name, 'voice_2026-12-23_09-05-07.ogg');
  assert.equal(fileOf(msg(doc([new Api.DocumentAttributeAudio({ duration: 1, title: 'Song', performer: 'A/B' })], 'audio/mpeg'))).name, 'A B - Song.mp3');
});

test('a photo counts as its largest size, the one a download gets', () => {
  const photo = new Api.Photo({ id: bigInt(5), accessHash: bigInt.one, fileReference: Buffer.alloc(0), date, dcId: 2, sizes: [new Api.PhotoSize({ type: 'm', w: 320, h: 200, size: 50 }), new Api.PhotoSizeProgressive({ type: 'y', w: 1280, h: 800, sizes: [10, 90, 400] })] });
  const f = fileOf(msg(new Api.MessageMediaPhoto({ photo })));
  assert.equal(f.size, 400);
  assert.equal(f.name, 'photo_2026-12-23_09-05-07.jpg');
});

test('text, stickers, self-destructing media and service messages are not files', () => {
  assert.equal(fileOf(msg(undefined, 'hi')), null);
  assert.equal(fileOf(msg(doc([new Api.DocumentAttributeSticker({ alt: 'x', stickerset: new Api.InputStickerSetEmpty() })], 'image/webp'))), null);
  const secret = doc([named('a.jpg')], 'image/jpeg'); secret.ttlSeconds = 5;
  assert.equal(fileOf(msg(secret)), null);
  assert.equal(fileOf(new Api.MessageEmpty({ id: 1 })), null);
});

test('tags: only real hashtags', () => {
  assert.deepEqual(captionTags('#été a#no http://x/#no #a #a'), ['été', 'a']);
  assert.deepEqual(captionTags(undefined), []);
});

test('own uploads from before captions are recognised', () => {
  assert.ok(isUnlabelledUpload(`${'0a'.repeat(16)}.mp4`));
  assert.ok(!isUnlabelledUpload('holiday.mp4'));
});

test('login link is url-safe base64', () => {
  assert.equal(loginUrl(Buffer.from([251, 255, 254])), 'tg://login?token=-__-');
});
