import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

const { copy, vault } = await load({ copy: 'lib/folderCopy', vault: 'lib/vault' });
const ago = (days: number) => new Date(Date.now() - days * 86400e3).toISOString();
const folder = (id: string, parent_id: string | null, drops: number, more = {}) => ({ id, parent_id, name: id, created_at: ago(90), drops, bytes: drops * 1000, subfolders: 0, changed_at: drops ? ago(20) : null, ...more });

test('a card counts what is inside its subfolders too, and takes the newest change', () => {
  const tree = [folder('Sem', null, 2, { subfolders: 1 }), folder('Labs', 'Sem', 3, { changed_at: ago(4) }), folder('Other', null, 9, { changed_at: ago(1) })];
  assert.deepEqual(copy.folderCard(tree, tree[0]), { count: '5 drops · 1 folder', bytes: 5000, changed: '4 days ago' });
  assert.equal(copy.folderCard(tree, tree[2]).changed, 'yesterday');
});
test('an empty folder, and a server that does not send the date yet', () => {
  const tree = [folder('New', null, 0), folder('Old', null, 1, { changed_at: undefined })];
  assert.deepEqual(copy.folderCard(tree, tree[0]), { count: 'Empty', bytes: 0, changed: undefined });
  assert.deepEqual(copy.folderCard(tree, tree[1]), { count: '1 drop', bytes: 1000, changed: undefined });
});
test('a locked folder tells nothing, not even through the folder it is in', () => {
  const tree = [folder('Home', null, 1, { subfolders: 1 }), folder('Secret', 'Home', 7, { encrypted: true, subfolders: 1, changed_at: ago(0) }), folder('Deep', 'Secret', 8, { encrypted: true })];
  assert.notEqual(vault.getVault().status, 'open');
  assert.equal(copy.folderCount(tree, tree[1]), 'Locked');
  assert.equal(copy.folderCount(tree, tree[0]), '1 folder · 1 drop');
  assert.deepEqual(copy.folderCard(tree, tree[0]), { count: '1 drop · 1 folder', bytes: 1000, changed: '20 days ago' });
});
test('unlocked, it counts like any other', () => {
  vault.setVault({ status: 'open' });
  const tree = [folder('Home', null, 1, { subfolders: 1 }), folder('Secret', 'Home', 7, { encrypted: true, changed_at: ago(2) })];
  assert.deepEqual(copy.folderCard(tree, tree[0]), { count: '8 drops · 1 folder', bytes: 8000, changed: '2 days ago' });
  assert.equal(copy.folderCount(tree, tree[1]), '7 drops');
});
