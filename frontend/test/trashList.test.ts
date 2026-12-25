// Trash cards: which picture they ask for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, load } from './helpers/browser.mjs';

const { trash } = await load({ trash: 'lib/trash' });
test('a stored picture is used, and nothing else is fetched for it', async () => {
  answer({ 'GET /mydrops/trash': { files: [{ slug: 'pic', has_thumbnail: true }, { slug: 'none', has_thumbnail: false }], folders: [] } });
  const { files } = await trash.getTrash();
  assert.match(files[0].thumbnail, /\/thumb\/pic/); assert.equal(files[1].thumbnail, undefined);
});
