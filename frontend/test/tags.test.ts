// The tags that "Add tag" offers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { knownTags, suggestTags } from '../src/lib/tags.ts';

const files = [{ tags: ['travel', 'hostel'] }, { tags: ['travel'] }, { tags: ['Train tickets', 'travel'] }, { tags: ['clinic'], encrypted: true }];
test('a tag that is only on encrypted files is never offered for a readable one', () => {
  assert.deepEqual(knownTags(files, true).map((k) => k.tag), ['travel', 'hostel', 'Train tickets']);
  assert.ok(knownTags(files, false).some((k) => k.tag === 'clinic'));
  assert.equal(knownTags(files, true)[0].files, 3);
});
test('typing offers what starts with it first, and a new tag only when there is none like it', () => {
  const known = knownTags(files, true);
  assert.deepEqual(suggestTags(known, ['hostel'], 'tr'), { list: [{ tag: 'travel', files: 3 }, { tag: 'Train tickets', files: 1 }], make: 'tr' });
  assert.equal(suggestTags(known, [], 'TRAVEL').make, '');       // the same tag, other capitals
  assert.deepEqual(suggestTags(known, ['Travel'], 'travel'), { list: [], make: '' }); // it has it
  assert.equal(suggestTags(known, [], '  sea   side ').make, 'sea side');
  assert.equal(suggestTags(known, [], '').list.length, 3);
});
