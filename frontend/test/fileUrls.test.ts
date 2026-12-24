// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

const { api } = await load({ api: 'lib/api' });
const user = (u: object) => localStorage.setItem('voidbox_user', JSON.stringify(u));

test('thumbnail addresses carry the thumbnail token, not the one that opens files', () => {
  user({ download_token: 'files', thumb_token: 'pictures' });
  assert.equal(api.thumbUrl('a/b'), 'https://app.test/api/thumb/a%2Fb?token=pictures');
  assert.match(api.getDownloadUrl('s'), /token=files/);
  user({ download_token: 'files' }); // an older server
  assert.match(api.thumbUrl('s'), /token=files/);
  localStorage.clear();
  assert.equal(api.thumbUrl('s'), 'https://app.test/api/thumb/s');
});
