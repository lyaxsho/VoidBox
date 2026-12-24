// Picking a whole folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectFromRelativePaths, MAX_FOLDER_ITEMS } from '../src/lib/folderUpload.ts';

test('a picked folder with too many files stops at the limit', () => {
  const file = (p: string) => ({ name: p.split('/').pop(), webkitRelativePath: p }) as unknown as File;
  const [f] = collectFromRelativePaths(Array.from({ length: 60_000 }, (_, i) => file(`Top/d${i}/f`)));
  assert.ok(f.files.length <= MAX_FOLDER_ITEMS + 1); assert.equal((f as { capped?: boolean }).capped, true);
  const [ok] = collectFromRelativePaths([file('Top/a/x'), file('Top/a/y'), file('Top/.git/z'), file('Top/.git/q')]);
  assert.deepEqual([ok.files.length, ok.dirs, ok.skipped], [2, ['a'], ['.git/']]);
});
