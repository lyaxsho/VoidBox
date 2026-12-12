// Run: npm test (builds first). Covers the HTTP Range parser that every video seek depends on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRangeHeader } from '../dist/telegram.js';

test('no header or not bytes -> whole file', () => {
  assert.equal(parseRangeHeader(undefined, 100), null);
  assert.equal(parseRangeHeader('items=0-5', 100), null);
});

test('open-ended range runs to the last byte', () => {
  assert.deepEqual(parseRangeHeader('bytes=10-', 100), { start: 10, end: 99 });
});

test('suffix range takes the last N bytes (MP4 index at the end of phone videos)', () => {
  assert.deepEqual(parseRangeHeader('bytes=-20', 100), { start: 80, end: 99 });
  assert.deepEqual(parseRangeHeader('bytes=-500', 100), { start: 0, end: 99 });
});

test('end past the file is clamped', () => {
  assert.deepEqual(parseRangeHeader('bytes=90-1000', 100), { start: 90, end: 99 });
});

test('start past the end is rejected', () => {
  assert.equal(parseRangeHeader('bytes=100-', 100), null);
});
