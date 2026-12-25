import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

const { picks } = await load({ picks: 'lib/picks' });

const order = ['a', 'b', 'c', 'd', 'e'];
const after = (picked: string[], last: string | null, id: string, range = false) => [...picks.pickedAfter(new Set(picked), order, last, id, range)].sort().join('');

test('a click picks one file and lets go of it again', () => {
  assert.equal(after([], null, 'b'), 'b');
  assert.equal(after(['a', 'b'], 'b', 'b'), 'a');
});

test('Shift picks everything in between, in either direction, and keeps the rest', () => {
  assert.equal(after(['b'], 'b', 'd', true), 'bcd');
  assert.equal(after(['a', 'd'], 'd', 'b', true), 'abcd');
});

test('Shift with nothing to start from, or from a file that is gone, picks one', () => {
  assert.equal(after([], null, 'c', true), 'c');
  assert.equal(after(['a'], 'gone', 'c', true), 'ac');
});
