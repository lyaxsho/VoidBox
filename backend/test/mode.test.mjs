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
test('an admin secret is optional, and a short one is switched off outside local development', async (t) => {
  const { adminSecret } = await import('../dist/mode.js');
  const said = t.mock.method(console, 'error', () => {});
  assert.equal(adminSecret('', false), '');
  assert.equal(said.mock.callCount(), 0);
  for (const secret of ['abc', ' '.repeat(20), `  ${'x'.repeat(15)}  `]) assert.equal(adminSecret(secret, false), '');
  assert.equal(said.mock.callCount(), 3); assert.match(said.mock.calls[0].arguments[0], /ADMIN_SECRET is too short/);
  assert.equal(adminSecret('x'.repeat(16), false), 'x'.repeat(16));
  assert.equal(adminSecret('abc', true), 'abc');
  // The live site must come up whatever it holds.
  assert.equal(start({ JWT_SECRET: SECRET, NODE_ENV: 'production', ADMIN_SECRET: 'abc' }, './dist/adminSecret.js').ok, true);
});
