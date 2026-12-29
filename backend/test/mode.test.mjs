import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const cwd = new URL('..', import.meta.url);
const SECRET = 'a-long-secret-only-used-by-this-test-0123456789';
/** Loads the module that signs sessions, as a server start does, with exactly these settings. */
const start = (env, module = './dist/jwtAuth.js') => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import('${module}')`], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, JWT_SECRET: '', NODE_ENV: '', VOIDBOX_LOCAL_DEV: '', ...env } });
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
test('a signing secret needs 32 characters after trimming outside local development', () => {
  const short = SECRET.slice(0, 31);
  for (const NODE_ENV of ['', 'development', 'staging', 'production']) {
    const r = start({ NODE_ENV, JWT_SECRET: ` ${short} ` });
    assert.equal(r.ok, false, NODE_ENV);
    assert.match(r.said, /JWT_SECRET is too short/);
  }
  assert.equal(start({ NODE_ENV: 'production', JWT_SECRET: SECRET.slice(0, 32) }).ok, true);
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1', JWT_SECRET: short }).ok, true);
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1', NODE_ENV: 'production', JWT_SECRET: short }).ok, false);
});
test('local development is an explicit choice, and never one with NODE_ENV=production', () => {
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1' }).ok, true);
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1', JWT_SECRET: 'change-me-in-production' }).ok, true);
  assert.equal(start({ VOIDBOX_LOCAL_DEV: '1', NODE_ENV: 'production' }).ok, false);
});
test('an admin secret is optional, but a short one stops the start outside local development', () => {
  const admin = (env) => start({ JWT_SECRET: SECRET, NODE_ENV: 'production', ADMIN_SECRET: '', ...env }, './dist/adminSecret.js');
  assert.equal(admin({}).ok, true);
  for (const ADMIN_SECRET of ['abc', ' '.repeat(20), `  ${'x'.repeat(15)}  `]) {
    const r = admin({ ADMIN_SECRET });
    assert.equal(r.ok, false); assert.match(r.said, /ADMIN_SECRET is too short/);
  }
  assert.equal(admin({ ADMIN_SECRET: 'x'.repeat(16) }).ok, true);
  assert.equal(admin({ ADMIN_SECRET: 'abc', NODE_ENV: '', VOIDBOX_LOCAL_DEV: '1' }).ok, true);
});
