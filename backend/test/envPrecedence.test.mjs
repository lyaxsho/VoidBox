import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Run the compiled loader in a disposable project so no real .env is read or changed.
function start(t, root, backend, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, 'backend');
  fs.mkdirSync(path.join(cwd, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'package.json'), '{"type":"module"}');
  fs.symlinkSync(fileURLToPath(new URL('../node_modules', import.meta.url)), path.join(cwd, 'node_modules'), 'junction');
  for (const file of ['env.js', 'mode.js']) {
    fs.copyFileSync(new URL('../dist/' + file, import.meta.url), path.join(cwd, 'dist', file));
  }
  if (root !== undefined) fs.writeFileSync(path.join(dir, '.env'), root);
  if (backend !== undefined) fs.writeFileSync(path.join(cwd, '.env'), backend);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { LOCAL_DEV } from './dist/mode.js';
    const { NODE_ENV, PORT, FRONTEND_URL, RESEND_API_KEY } = process.env;
    console.log(JSON.stringify({ LOCAL_DEV, NODE_ENV, PORT, FRONTEND_URL, RESEND_API_KEY }));
  `], { cwd, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

test('deployment settings survive conflicting files, including explicitly disabled keys', t => {
  const local = 'NODE_ENV=development\nVOIDBOX_LOCAL_DEV=1\nPORT=7777\nRESEND_API_KEY=fixture';
  assert.deepEqual(start(t, local, local, { NODE_ENV: 'production', PORT: '4000', RESEND_API_KEY: '' }),
    { LOCAL_DEV: false, NODE_ENV: 'production', PORT: '4000', RESEND_API_KEY: '' });
});

test('backend defaults precede root defaults and either file may be absent', t => {
  const root = 'PORT=6000\nFRONTEND_URL=https://app.test';
  const backend = 'PORT=5000';
  assert.deepEqual(start(t, root, backend), { LOCAL_DEV: false, PORT: '5000', FRONTEND_URL: 'https://app.test' });
  assert.equal(start(t, root).PORT, '6000');
  assert.equal(start(t, undefined, backend).PORT, '5000');
  assert.deepEqual(start(t), { LOCAL_DEV: false });
});

test('a test process never picks up keys from a real .env', t => {
  const env = start(t, 'RESEND_API_KEY=live', 'PORT=5000', { NODE_TEST_CONTEXT: 'child-v8' });
  assert.deepEqual(env, { LOCAL_DEV: false });
});
