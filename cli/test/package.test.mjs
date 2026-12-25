// The package as npm would send it out: what a person gets with `npm install -g voidbox-cli`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('the package can be published, and holds the program and nothing else', () => {
  assert.equal(pkg.private, undefined);
  const [{ files }] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' }));
  const names = files.map((f) => f.path);
  assert.ok(names.includes(pkg.bin.voidbox) && names.includes('LICENSE'));
  assert.equal(pkg.license, 'MIT');
  assert.deepEqual(names.filter((n) => !/^(package\.json|README\.md|LICENSE|(bin|src)\/[\w/-]+\.mjs)$/.test(n)), []);
});
