import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const cwd = new URL('..', import.meta.url);
const SECRET = 'a-long-secret-only-used-by-this-test-0123456789';
/** Loads the module that signs sessions, as a server start does, with exactly these settings. */
const start = (env) => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./dist/jwtAuth.js')"], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, JWT_SECRET: '', NODE_ENV: '', VOIDBOX_LOCAL_DEV: '', ...env } });
  return { ok: r.status === 0, said: r.stderr };
};

test('a server does not start with a missing or example JWT_SECRET', () => {
  for (const NODE_ENV of ['', 'development', 'staging', 'production']) {
    for (const JWT_SECRET of ['', '  ', 'change-me-in-production', 'voidbox-dev-secret-not-for-production']) {
      const r = start({ NODE_ENV, JWT_SECRET });
      assert.equal(r.ok, false, `${NODE_ENV || 'unset'} / "${JWT_SECRET}"`);
      assert.match(r.said, /JWT_SECRET is (not set|an example value)/);
    }
    assert.equal(start({ NODE_ENV, JWT_SECRET: SECRET }).ok, true, NODE_ENV);
  }
});
test('local development is an explicit choice, and never one with NODE_ENV=production', () => {
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1' }).ok, true);
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1', JWT_SECRET: 'change-me-in-production' }).ok, true);
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1', NODE_ENV: 'production' }).ok, false);
});
