// The request limit answers before an upload is written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'production';
process.env.REQUESTS_PER_ACCOUNT = '5';
const { account, api, halfUpload, stop, tempFiles } = await import('./helpers/app.mjs');
after(stop);

test('over the limit: 429, and no temp file', async () => {
  const me = await account();
  let last;
  for (let i = 0; i < 6; i++) last = await api('/limits', { as: me });
  assert.equal(last.status, 429);
  const up = await halfUpload('/upload', { as: me, refused: true });
  assert.deepEqual(tempFiles(), []);
  assert.equal(up.answer?.statusCode, 429);
  await up.end();
});
