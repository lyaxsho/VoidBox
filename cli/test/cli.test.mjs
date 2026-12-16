import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { startFakeApi, GOOD_TOKEN } from './fake-api.mjs';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'voidbox.mjs');
let api, tmp, cfg;

before(async () => { api = await startFakeApi({ chunkBytes: 1000 }); });
after(async () => { await api.close(); });
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbcli-'));
  cfg = path.join(tmp, 'cfg');
  Object.assign(api.state, { faults: [], puts: [], tamper: false });
  api.state.files.clear();
  api.state.sessions.clear();
});

function run(args, env = {}) {
  const e = { ...process.env, VOIDBOX_API: api.url, VOIDBOX_CONFIG_DIR: cfg, VOIDBOX_RETRY_BASE_MS: '5', VOIDBOX_POLL_MS: '20' };
  delete e.VOIDBOX_TOKEN;
  return new Promise((resolve) => {
    execFile(process.execPath, [BIN, ...args], { env: { ...e, ...env }, cwd: tmp }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
}
const authed = (args, env) => run(args, { VOIDBOX_TOKEN: GOOD_TOKEN, ...env });
const makeFile = (name, size) => {
  const p = path.join(tmp, name);
  const b = crypto.randomBytes(size);
  fs.writeFileSync(p, b);
  return { p, bytes: b, sha: crypto.createHash('sha256').update(b).digest('hex') };
};

test('login saves config (0600-style file), hides the token; whoami works', async () => {
  const l = await run(['login', '--token', GOOD_TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  assert.ok(!l.stdout.includes(GOOD_TOKEN));
  assert.ok(l.stdout.includes('vbp_good…'));
  const saved = JSON.parse(fs.readFileSync(path.join(cfg, 'config.json'), 'utf8'));
  assert.equal(saved.token, GOOD_TOKEN);
  assert.equal(saved.api, api.url);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(cfg, 'config.json')).mode & 0o777, 0o600);
  const w = await run(['whoami', '--json']); // token comes from the saved config
  assert.equal(w.code, 0, w.stderr);
  const env = JSON.parse(w.stdout);
  assert.deepEqual([env.schema_version, env.ok, env.command, env.data.user.email], [1, true, 'whoami', 'me@example.com']);
  assert.ok(!w.stdout.includes(GOOD_TOKEN));
  const out = await run(['logout']);
  assert.equal(out.code, 0);
  assert.equal(fs.existsSync(path.join(cfg, 'config.json')), false);
});

test('bad token -> exit 3 with error envelope', async () => {
  const r = await run(['whoami', '--json'], { VOIDBOX_TOKEN: 'vbp_wrong' });
  assert.equal(r.code, 3);
  assert.equal(r.stdout, '');
  const e = JSON.parse(r.stderr);
  assert.equal(e.ok, false);
  assert.equal(e.error.code, 'auth');
  assert.equal((await run(['login', '--token', 'vbp_wrong'])).code, 3);
  assert.equal((await run(['ls'])).code, 3); // no token at all
});

test('ls --json envelope and filters', async () => {
  const a = makeFile('a.bin', 10);
  await authed(['put', a.p, '--no-wait']);
  const r = await authed(['ls', '--json', '--search', 'A.BIN']);
  assert.equal(r.code, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true);
  assert.equal(env.command, 'ls');
  assert.equal(env.data.files.length, 1);
  assert.equal((await authed(['ls', '--json', '--search', 'zzz'])).stdout.includes('"files":[]'), true);
  const human = await authed(['ls', '--plain']);
  assert.match(human.stdout, /SLUG\s+NAME\s+SIZE/);
});

test('put: 3 chunks, transient 503 and injected 422, verified true', async () => {
  const f = makeFile('big.bin', 2500);
  api.state.faults = [null, 503, 'integrity'];
  const r = await authed(['put', f.p, '--json', '--link']);
  assert.equal(r.code, 0, r.stderr);
  const d = JSON.parse(r.stdout).data.files[0];
  assert.equal(d.verified, true);
  assert.equal(d.sha256, f.sha);
  assert.equal(d.status, 'done');
  assert.equal(d.url.endsWith(`/file/${d.slug}`), true);
  const stored = api.state.files.get(d.slug);
  assert.ok(stored.bytes.equals(f.bytes));
  assert.equal(stored.fields.access, 'link');
  assert.ok(stored.fields.upload_id);
  assert.ok(api.state.puts.length >= 5); // 3 chunks + 2 retries
});

test('put resumes an interrupted upload from the saved session', async () => {
  const f = makeFile('resume.bin', 2500);
  api.state.faults = [null, 400]; // chunk 1 lands, chunk 2 is rejected for good
  const first = await authed(['put', f.p, '--json']);
  assert.equal(first.code, 1);
  assert.equal(api.state.sessions.size, 1);
  api.state.puts = [];
  const second = await authed(['put', f.p, '--json']);
  assert.equal(second.code, 0, second.stderr);
  assert.equal(api.state.sessions.size, 1, 'same session reused');
  assert.equal(api.state.puts[0].offset, 1000, 'continued where the server stopped');
  assert.equal(JSON.parse(second.stdout).data.files[0].verified, true);
});

test('get verifies sha256; tampered download -> integrity, exit 1, nothing left behind', async () => {
  const f = makeFile('g.bin', 1500);
  const slug = JSON.parse((await authed(['put', f.p, '--json'])).stdout).data.files[0].slug;
  const out = path.join(tmp, 'copy.bin');
  const ok = await authed(['get', slug, '-o', out, '--json']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).data.verified, true);
  assert.ok(fs.readFileSync(out).equals(f.bytes));
  assert.equal(fs.existsSync(out + '.part'), false);

  const again = await authed(['get', slug, '-o', out]);
  assert.equal(again.code, 5);
  assert.equal((await authed(['get', slug, '-o', out, '--force'])).code, 0);

  api.state.tamper = true;
  const bad = path.join(tmp, 'bad.bin');
  const t = await authed(['get', slug, '-o', bad, '--json']);
  assert.equal(t.code, 1);
  assert.equal(JSON.parse(t.stderr).error.code, 'integrity');
  assert.equal(fs.existsSync(bad), false);
  assert.equal(fs.existsSync(bad + '.part'), false);
});

test('rm needs --yes (exit 5); unknown slug -> exit 4', async () => {
  const f = makeFile('r.bin', 20);
  const slug = JSON.parse((await authed(['put', f.p, '--json', '--no-wait'])).stdout).data.files[0].slug;
  const no = await authed(['rm', slug]);
  assert.equal(no.code, 5);
  assert.match(no.stderr, /--yes/);
  assert.equal(api.state.files.has(slug), true);
  assert.equal((await authed(['rm', slug, '--yes'])).code, 0);
  assert.equal(api.state.files.has(slug), false);
  assert.equal((await authed(['rm', 'nope', '--yes'])).code, 4);
  assert.equal((await authed(['info', 'nope'])).code, 4);
  assert.equal((await authed(['get', 'nope'])).code, 4);
});

test('usage errors exit 2; commands manifest lists put', async () => {
  assert.equal((await authed(['put'])).code, 2);
  assert.equal((await authed(['ls', '--bogus'])).code, 2);
  assert.equal((await authed(['nonsense'])).code, 2);
  const m = JSON.parse((await run(['commands', '--json'])).stdout);
  assert.ok(m.data.commands.some((c) => c.name === 'put' && c.flags.some((x) => x.name === 'no-wait')));
});

test('share --expires parsing', async () => {
  const { parseExpires } = await import('../src/commands/share.mjs');
  assert.deepEqual(parseExpires('never'), { expires_in_days: 0 });
  assert.deepEqual(parseExpires('7d'), { expires_in_days: 7 });
  assert.deepEqual(parseExpires('2w'), { expires_in_days: 14 });
  assert.equal(parseExpires('24h').expires_in_days, 1);
  assert.throws(() => parseExpires('soon'));
});
