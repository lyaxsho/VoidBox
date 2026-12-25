// Which folder's share link reaches a file put here (the upload page offers it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

const { folders: { sameHelpers, sharedAbove } } = await load({ folders: 'lib/folders' });
const f = (id: string, parent_id: string | null, more = {}) => ({ id, parent_id, name: id, created_at: '', drops: 0, bytes: 0, subfolders: 0, ...more });

test('the nearest folder with a working link, this one or above it', () => {
  const list = [f('trip', null, { links: 2 }), f('photos', 'trip', { links: 0 }), f('raw', 'photos'), f('work', null)];
  assert.equal(sharedAbove(list, 'trip')?.id, 'trip'); assert.equal(sharedAbove(list, 'raw')?.id, 'trip');
  assert.equal(sharedAbove(list, 'work'), undefined); assert.equal(sharedAbove(list, null), undefined);
  list[1].links = 1; assert.equal(sharedAbove(list, 'raw')?.id, 'photos');
});
test('nothing encrypted is in a link', () => {
  assert.equal(sharedAbove([f('trip', null, { links: 1 }), f('vault', 'trip', { encrypted: true })], 'vault'), undefined);
});
test('the folder map stays the same one until the folders change', () => {
  const list = [f('trip', null)], first = sameHelpers(list).byId;
  assert.equal(sameHelpers(list).byId, first);
  assert.notEqual(sameHelpers([...list]).byId, first);
});
