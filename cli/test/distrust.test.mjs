// What the CLI does when the server, a file name or the folder it runs in is not what it should be.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeApi, GOOD_TOKEN } from './fake-api.mjs';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'voidbox.mjs');
let api, tmp;
before(async () => { api = await startFakeApi(); });
after(() => api.close());
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbcli-'));
  Object.assign(api.state, { faults: [], puts: [], seen: [], odd: null });
  api.state.files.clear(); api.state.sessions.clear();
});
function run(args, { env = {}, input = '', ms = 15_000 } = {}) {
  const e = { ...process.env, VOIDBOX_API: api.url, VOIDBOX_TOKEN: GOOD_TOKEN, VOIDBOX_CONFIG_DIR: path.join(tmp, 'cfg'), VOIDBOX_RETRY_BASE_MS: '1', VOIDBOX_POLL_MS: '100', ...env };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [BIN, ...args], { env: e, cwd: tmp });
    let stdout = '', stderr = ''; p.stdout.on('data', (c) => { stdout += c; }); p.stderr.on('data', (c) => { stderr += c; });
    const t = setTimeout(() => p.kill('SIGKILL'), ms);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, stdout, stderr }); });
    p.stdin.on('error', () => {}); p.stdin.end(input);
  });
}
const store = (name, bytes, more = {}) => { api.state.files.set('s1', { slug: 's1', name, size: bytes.length, bytes, sha256: null, polls: 9, ...more }); return 's1'; };
const here = () => fs.readdirSync(tmp).filter((n) => n !== 'cfg').sort();
const file = (name, size = 10) => { fs.writeFileSync(path.join(tmp, name), Buffer.alloc(size, 7)); return name; };

test('login takes the token from stdin', async () => {
  const r = await run(['login'], { input: `${GOOD_TOKEN}\n`, env: { VOIDBOX_TOKEN: undefined } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'cfg', 'config.json'), 'utf8')).token, GOOD_TOKEN);
  assert.equal((await run(['login'], { input: 'something else', env: { VOIDBOX_TOKEN: undefined } })).code, 2);
});
test('a token is only sent over https, or to this computer', async () => {
  for (const bad of ['http://example.com/api', 'ftp://127.0.0.1/', 'example.com', 'http://127.0.0.1.example.com', 'https://me:pw@example.com']) {
    const r = await run(['login', '--api', bad, '--token', GOOD_TOKEN]);
    assert.equal(r.code, 2, `${bad}: ${r.stderr}`);
    assert.equal((await run(['whoami'], { env: { VOIDBOX_API: bad } })).code, 2, bad);
  }
});
test('a saved token stays with the server it was saved for', async () => {
  await run(['login', '--token', GOOD_TOKEN]);
  const other = await startFakeApi();
  const r = await run(['whoami'], { env: { VOIDBOX_API: other.url, VOIDBOX_TOKEN: undefined } });
  await other.close();
  assert.equal(r.code, 3); assert.deepEqual(other.state.seen, []);
  assert.equal((await run(['whoami'], { env: { VOIDBOX_TOKEN: undefined } })).code, 0);
});
test('get leaves files and links that are already there alone', async () => {
  file('mine.txt', 3);
  const slug = store('new.bin', Buffer.from('fresh'));
  fs.symlinkSync('mine.txt', path.join(tmp, 'new.bin.part'));
  assert.equal((await run(['get', slug])).code, 0);
  assert.equal(fs.readFileSync(path.join(tmp, 'mine.txt')).length, 3);
  assert.equal(fs.readFileSync(path.join(tmp, 'new.bin'), 'utf8'), 'fresh');
  fs.symlinkSync('nowhere', path.join(tmp, 'dangling'));
  assert.equal((await run(['get', slug, '-o', 'dangling'])).code, 5);
  assert.deepEqual(here(), ['dangling', 'mine.txt', 'new.bin', 'new.bin.part']);
});
test('get never makes a hidden or special file by itself', async () => {
  for (const [name, saved] of [['.bashrc', '_.bashrc'], ['../../up.txt', 'up.txt'], ['con.txt', '_con.txt'], ['a\u001b]0;x\u0007.txt', 'a_]0;x_.txt']]) {
    store(name, Buffer.from('x'));
    assert.equal((await run(['get', 's1'])).code, 0);
    assert.deepEqual(here(), [saved]);
    fs.rmSync(path.join(tmp, saved));
  }
  store('.env', Buffer.from('x'));
  assert.equal((await run(['get', 's1', '-o', '.env'])).code, 0); // asked for by name
});
test('get stops at the size of the file, and when nothing more comes', async () => {
  const slug = store('endless.bin', Buffer.alloc(10));
  let sent = 0;
  api.state.odd = (m, p) => p.startsWith('/download/') && ((res) => {
    res.writeHead(200);
    const go = () => { while (!res.destroyed && sent < 200e6 && res.write(Buffer.alloc(65536))) sent += 65536; if (sent >= 200e6) res.end(); };
    res.on('drain', go); go();
  });
  const r = await run(['get', slug, '--json']);
  assert.equal(JSON.parse(r.stderr).error.code, 'integrity'); assert.ok(sent < 50e6, `${sent}`); assert.deepEqual(here(), []);
  api.state.odd = (m, p) => p.startsWith('/download/') && ((res) => { res.writeHead(200); res.write('abc'); });
  const quiet = await run(['get', slug, '--json'], { env: { VOIDBOX_STALL_MS: '300' } });
  assert.equal(quiet.code, 6); assert.deepEqual(here(), []);
});
test('put stops waiting for Telegram, and says so', async () => {
  file('a.bin');
  api.state.odd = (m, p) => p.startsWith('/file/') && { name: 'a.bin', size: 10, tg_upload_status: 'pending' };
  const r = await run(['put', 'a.bin'], { env: { VOIDBOX_WAIT_MS: '300', VOIDBOX_POLL_MS: '-5' } });
  assert.equal(r.code, 0, r.stderr);
  const [f] = JSON.parse(r.stdout).data.files;
  assert.equal(f.status, 'pending'); assert.equal(f.verified, null);
  assert.ok(api.state.seen.filter((s) => s.startsWith('GET /file/')).length <= 5);
});
test('put does not send the same bytes without end', async () => {
  file('b.bin', 3000);
  const put = async () => { const r = await run(['put', 'b.bin', '--json']); return [r.code, api.state.seen.length]; };
  api.state.odd = (m) => m === 'PUT' && { offset: 0 };
  const [code, asked] = await put();
  assert.equal(code, 1); assert.ok(asked < 60, `${asked}`);
  for (const offset of [-1, 1.5, 3001, 1e18]) {
    api.state.odd = (m) => m === 'PUT' && { offset }; api.state.sessions.clear(); api.state.seen.length = 0;
    assert.equal((await put())[0], 1); assert.ok(api.state.seen.length <= 3, String(offset));
  }
  api.state.odd = (m, p) => p.endsWith('/complete') && ((res) => { res.writeHead(409, { 'content-type': 'application/json' }); res.end('{"error":"no","offset":0}'); });
  api.state.seen.length = 0;
  assert.equal((await put())[0], 1); assert.ok(api.state.seen.length < 40);
});
test('control characters from elsewhere never reach the terminal', async () => {
  const evil = 'a\u001b[2J\u009b31m\u202ename\r\n.txt';
  store(evil, Buffer.from('x'));
  const ok = (s) => assert.doesNotMatch(s, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
  for (const args of [['ls', '--plain'], ['info', 's1', '--plain'], ['ls', '--json']]) { const r = await run(args); assert.equal(r.code, 0, r.stderr); ok(r.stdout); }
  assert.equal((await run(['ls', '--plain'])).stdout.trim().split('\n').length, 2);
  assert.equal(JSON.parse((await run(['ls', '--json'])).stdout).data.files[0].name, evil);
  api.state.odd = () => (res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: evil })); };
  const e = await run(['ls', '--plain']); assert.equal(e.code, 1); ok(e.stderr);
});
test('an endless answer is not kept in memory', async () => {
  let sent = 0;
  api.state.odd = () => (res) => { const go = () => { while (!res.destroyed && sent < 400e6 && res.write(Buffer.alloc(1 << 20, 32))) sent += 1 << 20; if (sent >= 400e6) res.end(); }; res.on('drain', go); go(); };
  const r = await run(['ls', '--json']);
  assert.equal(JSON.parse(r.stderr).error.code, 'bad_answer'); assert.ok(sent < 120e6, `${sent}`);
});
test('a file named like an option does not become one', async () => {
  file('--link'); file('c.bin');
  const r = await run(['put', '--link', 'c.bin', '--no-wait']);
  assert.equal(r.code, 2); assert.equal(api.state.files.size, 0);
  const ok = await run(['put', '--no-wait', '--', '--link', 'c.bin']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual([...api.state.files.values()].map((f) => [f.name, f.fields.access]), [['--link', 'restricted'], ['c.bin', 'restricted']]);
});
