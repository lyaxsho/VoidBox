// Run: node --test frontend/test/fileName.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { extensionOf, matchAcross, nameParts, nameProblem, tidyName, typeChange } from '../src/lib/fileName.ts';

test('names that would break a path are refused', () => {
  assert.match(nameProblem('Report 1/2.pdf')!, /\/ or \\/);
  assert.match(nameProblem('a\\b.txt')!, /\/ or \\/);
  assert.equal(nameProblem('Tax ünïcode 🧾.pdf'), null);
});
test('up to 200 characters, counted as stored', () => {
  assert.equal(nameProblem('a'.repeat(200) + '  '), null);
  assert.match(nameProblem('a'.repeat(201))!, /201/);
  assert.equal(tidyName('  a \t b  '), 'a b');
});
test('file type', () => {
  assert.equal(extensionOf('a.PDF'), '.pdf');
  for (const n of ['notes', '.env', 'plan v1.2', 'a.']) assert.equal(extensionOf(n), '');
  assert.equal(extensionOf('song.mp3'), '.mp3');
});
test('type change: only when a type is changed or lost', () => {
  assert.deepEqual(typeChange('a.pdf', 'b.txt'), { from: '.pdf', to: '.txt' });
  assert.deepEqual(typeChange('a.pdf', 'b'), { from: '.pdf', to: '' });
  assert.equal(typeChange('a.pdf', 'b.PDF'), null);
  assert.equal(typeChange('notes', 'notes.txt'), null);
});
test('long names keep their end and their type', () => {
  assert.deepEqual(nameParts('WhatsApp Image 2026-12-22 at 10.42.17 AM (1).jpeg'), ['WhatsApp Image 2026-12-22 at 10.42.17 ', 'AM (1).jpeg']);
  assert.notEqual(nameParts('IMG_20261222_001.jpg')[1], nameParts('IMG_20261222_002.jpg')[1]);
  for (const n of ['a.pdf', 'Goa trip.jpg', '.env', 'IMG_20261222_001.JPG', 'no type at all here', 'v1.2 of a very long title. And more words after the dot', 'परीक्षा की तैयारी के नोट्स.pdf', '👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧.png']) assert.equal(nameParts(n).join(''), n);
  assert.deepEqual(nameParts('Fort.jpg'), ['Fort.jpg', '']);
  assert.equal(nameParts('IMG_20261222_001.JPG')[1], '22_001.JPG');
  assert.ok(!nameParts('👨‍👩‍👧'.repeat(11) + '.png')[1].startsWith('\u200d'), 'never cut inside a letter');
});
test('a match across the cut of a shortened name is marked on both sides', () => {
  const name = 'Goa hotel booking final version (1).pdf', cut = nameParts(name)[0].length;
  const [from, to] = matchAcross(name, cut, 'version')!;
  assert.deepEqual([name.slice(from, cut), name.slice(cut, to)], ['versi', 'on']);
  assert.equal(matchAcross(name, cut, 'hotel'), null);
  assert.equal(matchAcross(name, cut, '.pdf'), null);
});
