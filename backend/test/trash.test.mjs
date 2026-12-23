import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPick, purgeDate, TRASH_DAYS } from '../dist/trash.js';
import { sharedPeople, accessEnds } from '../dist/sharing.js';

const OP = '123e4567-e89b-42d3-a456-426614174000';
test('trash pick: single or many, nothing odd', () => {
  assert.deepEqual(cleanPick({ slug: 'a' }), { slugs: ['a'], operations: [] });
  assert.deepEqual(cleanPick({ slugs: ['a', 'a', 'b'], operations: [OP] }), { slugs: ['a', 'b'], operations: [OP] });
  for (const bad of [undefined, {}, { slugs: [] }, { slugs: 'a' }, { slugs: [{ $ne: null }] }, { slug: { $ne: null } }, { operations: ['x'] }, { slugs: ['a'], operations: [1] }]) assert.equal(cleanPick(bad), null);
});
test('trash keeps things 30 days', () => {
  assert.equal(TRASH_DAYS, 30);
  assert.equal(purgeDate(0).getTime(), 30 * 86_400_000);
});
test('access that ended no longer counts', () => {
  const f = { shared_with: ['a@b.co', 'c@d.co', 'e@f.co'], shared_until: [{ email: 'a@b.co', until: new Date(1000) }, { email: 'c@d.co', until: new Date(3000) }] };
  assert.deepEqual(sharedPeople(f, 2000), ['c@d.co', 'e@f.co']);
  assert.equal(accessEnds(f, 'e@f.co'), null);
  assert.deepEqual(sharedPeople({}), []);
});
