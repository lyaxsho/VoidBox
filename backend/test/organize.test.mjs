import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanQuery, MAX_SAVED_SEARCHES, ORG_SCHEMA } from '../dist/organize.js';
import { FOLDER_COLORS, FOLDER_ICONS, zipPath } from '../dist/folders.js';

test('saved search query keeps only known keys', () => {
  const q = cleanQuery({ q: 'x'.repeat(500), kind: 'videos', tags: ['a', 'a', ' b ', 3, ''], folder_id: 'fld_00000000-0000-0000-0000-000000000000', sort: 'size', smart: 'duplicates', $where: '1', nested: { a: 1 } });
  assert.equal(q.q.length, 200);
  assert.deepEqual(q.tags, ['a', 'b']);
  assert.equal(q.kind, 'videos'); assert.equal(q.sort, 'size'); assert.equal(q.smart, 'duplicates');
  assert.deepEqual(Object.keys(q).sort(), ['folder_id', 'kind', 'q', 'smart', 'sort', 'tags']);
  assert.deepEqual(cleanQuery({ kind: 'evil', sort: 'x', folder_id: '../x', smart: 'all' }), {});
  assert.deepEqual(cleanQuery(null), {});
});
test('limits and presets', () => {
  assert.equal(MAX_SAVED_SEARCHES, 20);
  assert.equal(ORG_SCHEMA, 'voidbox.organisation');
  assert.equal(FOLDER_COLORS.length, 8); assert.equal(FOLDER_COLORS[0], 'default');
  assert.equal(FOLDER_ICONS.length, 14); assert.equal(FOLDER_ICONS[0], '');
});

test('names inside a ZIP: unique, never a path, notes get .txt', () => {
  const used = new Set();
  assert.equal(zipPath(used, '', { name: 'a.txt' }), 'a.txt');
  assert.equal(zipPath(used, '', { name: 'A.txt' }), 'A (2).txt');
  assert.equal(zipPath(used, '', { name: '../../etc/passwd' }), '..-..-etc-passwd');
  assert.equal(zipPath(used, '', { name: '..' }), '_..');
  assert.equal(zipPath(used, '', { name: '_missing.txt' }), '__missing.txt');
  assert.equal(zipPath(used, '', { name: 'Ideas', type: 'note' }), 'Ideas.txt');
  assert.equal(zipPath(used, 'Trip', { name: 'a.txt' }), 'Trip/a.txt');
});
