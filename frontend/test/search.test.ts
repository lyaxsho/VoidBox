import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, lockedCount, matches, namedFolders, nameRank, newest, rowAt } from '../src/lib/search.ts';
import type { FileItem } from '../src/types/index.ts';
import { isApple, modKey } from '../src/lib/keys.ts';

const file = (name: string, day: number, more: Partial<FileItem> = {}): FileItem => ({ id: name, name, type: 'file', uploadedAt: new Date(2026, 0, day), ...more });
const folder = (id: string, name: string, parent_id: string | null = null, encrypted = false) => ({ id, name, parent_id, encrypted });
const folders = [folder('g', 'Goa trip'), folder('s', 'Scans of Goa'), folder('p', 'Papers', null, true), folder('x', 'Goa tax', 'p', true)];
const byId = new Map(folders.map((f) => [f.id, f]));

test('better name matches come first, then newer ones', () => {
  assert.deepEqual([nameRank('Goa trip', 'goa'), nameRank('Old Goa.jpg', 'goa'), nameRank('lagoa.jpg', 'goa'), nameRank('Beach', 'goa')], [3, 2, 1, 0]);
  const files = [file('Beach.jpg', 9, { folder_id: 'g' }), file('lagoa.jpg', 8), file('Goa old.pdf', 1), file('Goa new.pdf', 5), file('Goa plan', 2, { type: 'note' }), file('x.txt', 3)];
  const r = find(' GOA ', files, folders, byId, false);
  assert.deepEqual(r.files.map((f) => f.name), ['Goa new.pdf', 'Goa old.pdf', 'lagoa.jpg', 'Beach.jpg']);
  assert.deepEqual(r.notes.map((f) => f.name), ['Goa plan']);
  const text = new Map([['x.txt', '…to goa…']]);
  assert.deepEqual(find('goa', [file('x.txt', 3, { type: 'note' }), ...files], folders, byId, false, text).notes.map((f) => f.name), ['Goa plan', 'x.txt'], 'a note whose text holds it comes after those named so');
  assert.deepEqual(newest(files, 2).map((f) => f.name), ['Beach.jpg', 'lagoa.jpg']);
});

test('a drop is found by its tags too', () => {
  assert.ok(matches({ name: 'a.png', tags: ['Holiday'] }, 'holi'));
  assert.ok(!matches({ name: 'a.png' }, 'holi'));
});

test('while locked, nothing inside an encrypted folder is named, and the folder counts as left out', () => {
  assert.deepEqual(namedFolders(folders, byId, false).map((f) => f.id), ['g', 's', 'p']);
  assert.deepEqual(find('goa', [], folders, byId, false).folders.map((f) => f.id), ['g', 's']);
  assert.deepEqual(find('goa', [], folders, byId, true).folders.map((f) => f.id), ['x', 'g', 's']);
  assert.equal(lockedCount(folders, byId, false), 1);
  assert.equal(lockedCount(folders, byId, true), 0);
});

test('a note found a moment later does not move the choice', () => {
  assert.equal(rowAt(['a', 'all', 'Account'], 'Account', 'unlock'), 2);
  assert.equal(rowAt(['a', 'late note', 'all', 'Account'], 'Account', 'unlock'), 3);
  assert.equal(rowAt(['unlock', 'New note'], null, 'unlock'), 1, 'Enter never lands on Unlock by itself');
  assert.equal(rowAt(['unlock', 'New note'], 'gone', 'unlock'), 1);
  assert.equal(rowAt([], null, 'unlock'), 0);
});

test('the key reads as the computer names it', () => {
  assert.equal(modKey('K', isApple('MacIntel')), '⌘K');
  assert.equal(modKey('K', isApple('Win32')), 'Ctrl K');
});
