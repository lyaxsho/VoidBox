// Folder counts change together with a move or a delete, and an older answer from the server can't undo that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

const { folders, actions } = await load({ folders: 'lib/folders', actions: 'lib/fileActions' });
const node = (id: string, drops: number) => ({ id, parent_id: null, name: id, created_at: '', drops, bytes: drops * 10, subfolders: 0, changed_at: null });
const count = (id: string) => folders.getFoldersSnapshot().find((f: { id: string }) => f.id === id)?.drops;

test('counts follow at once, and a list asked for before the change is asked for again', async () => {
  localStorage.setItem('voidbox_token', 't');
  const answers = [[node('A', 2), node('B', 0)], [node('A', 2), node('B', 0)], [node('A', 1), node('B', 1)]];
  let asked = 0, release = () => {};
  globalThis.fetch = (async () => { const folders = answers[asked++]; if (asked === 2) await new Promise<void>((r) => { release = r; }); return new Response(JSON.stringify({ folders })); }) as typeof fetch;
  await folders.refreshFolders();
  const slow = folders.refreshFolders();
  await new Promise((r) => setTimeout(r, 5));
  folders.shiftDrops([{ from: 'A', to: 'B', size: 10 }]);
  assert.deepEqual([count('A'), count('B')], [1, 1]);
  release(); await slow;
  assert.equal(asked, 3);
  assert.deepEqual([count('A'), count('B')], [1, 1]);
  folders.shiftDrops([{ from: 'B', size: 10 }]);
  assert.equal(count('B'), 0);
});
test('Copy link only where the address opens for everyone', () => {
  const f = (more: object) => ({ id: '1', name: 'a', ...more });
  assert.equal(actions.linkOpens(f({ access: 'link' })), true);
  for (const access of ['restricted', 'links']) assert.equal(actions.linkOpens(f({ access })), false);
  assert.equal(actions.linkOpens(f({ access: 'restricted', shared_with_me: true })), true);
});
