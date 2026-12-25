// What the Media page lists, and how it is grouped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

const { media } = await load({ media: 'lib/mediaList' });
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).toISOString();
const f = (slug: string, mimetype: string, created_at = at(2026, 12, 1), more = {}) => ({ id: slug, slug, name: slug, type: 'file', mimetype, created_at, ...more });
const slugs = (list: { slug: string }[]) => list.map((x) => x.slug);

test('photos and videos, newest first', () => {
  const all = [f('old', 'image/png', at(2026, 1, 2)), f('doc', 'application/pdf'), f('clip', 'video/mp4', at(2026, 5, 1)), f('new', 'image/jpeg', at(2026, 6, 1))];
  assert.deepEqual(slugs(media.mediaFiles(all, 'all')), ['new', 'clip', 'old']);
  assert.deepEqual(slugs(media.mediaFiles(all, 'photos')), ['new', 'old']);
  assert.deepEqual(slugs(media.mediaFiles(all, 'videos')), ['clip']);
});
test('expired, encrypted and other people\'s files are not listed', () => {
  const soon = new Date(Date.now() + 60_000).toISOString(), past = new Date(Date.now() - 1000).toISOString();
  const all = [f('ends-soon', 'image/png', undefined, { expiry_at: soon }), f('ended', 'image/png', undefined, { expiry_at: past }),
    f('locked', 'application/vnd.voidbox.encrypted'), f('unlocked', 'image/png', undefined, { encrypted: true }), f('theirs', 'image/png', undefined, { shared_with_me: true })];
  assert.deepEqual(slugs(media.mediaFiles(all, 'all')), ['ends-soon']);
});
test('months, and where each one starts', () => {
  const list = media.mediaFiles([f('a', 'image/png', at(2026, 12, 9)), f('b', 'image/png', at(2026, 12, 1)), f('c', 'image/png', at(2026, 10, 30)), f('d', 'video/mp4', at(2025, 10, 2))], 'all');
  assert.deepEqual(media.byMonth(list).map((m: { key: string; at: number; files: unknown[] }) => [m.key, m.at, m.files.length]), [['2026-12', 0, 2], ['2026-10', 2, 1], ['2025-10', 3, 1]]);
});
test('by name, size or type; the same size stays newest first', () => {
  const all = [f('b10', 'image/png', at(2026, 1, 1), { size: 5 }), f('b9', 'video/mp4', at(2026, 2, 1), { size: 9 }), f('a', 'image/jpeg', at(2026, 3, 1), { size: 5 })];
  assert.deepEqual(slugs(media.mediaFiles(all, 'all', 'name', 'asc')), ['a', 'b9', 'b10']);
  assert.deepEqual(slugs(media.mediaFiles(all, 'all', 'size', 'desc')), ['b9', 'a', 'b10']);
  assert.deepEqual(slugs(media.mediaFiles(all, 'all', 'size', 'asc')), ['a', 'b10', 'b9']);
  assert.deepEqual(slugs(media.mediaFiles(all, 'all', 'type', 'asc')), ['a', 'b10', 'b9']);
  assert.deepEqual(slugs(media.mediaFiles(all, 'all', 'added', 'asc')), ['b10', 'b9', 'a']);
});
