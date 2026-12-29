import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// No payload allocation is necessary to guard the advertised and enforced default.
test('the default maximum single upload remains 8 GiB', () => {
  const env = { ...process.env, MAX_UPLOAD_GB: '' };
  const value = execFileSync(process.execPath, ['--input-type=module', '-e',
    "const { MAX_UPLOAD_BYTES } = await import('./dist/limits.js'); process.stdout.write(String(MAX_UPLOAD_BYTES));"],
  { cwd: new URL('..', import.meta.url), env, encoding: 'utf8' });
  assert.equal(Number(value), 8 * 1024 ** 3);
});
