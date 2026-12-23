// Run: node --test frontend/test/fileName.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { extensionOf, nameProblem, tidyName, typeChange } from '../src/lib/fileName.ts';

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
