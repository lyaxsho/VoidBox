import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dns from 'node:dns';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fetchRemote, isPublicAddress, parseRemoteUrl, remoteName } from '../dist/remoteFetch.js';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-remote-'));
let n = 0;
const dest = () => path.join(dir, `f${n++}`);
const loop = (ip) => ip === '127.0.0.1';
const max = 1024 * 1024;

const hits = [];
const server = http.createServer((req, res) => {
  hits.push(req.url);
  const u = new URL(req.url, 'http://x');
  const to = u.searchParams.get('to');
  if (u.pathname === '/redirect') { res.writeHead(302, { location: to }); return res.end(); }
  if (u.pathname === '/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
  if (u.pathname === '/file.bin') { res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="../../etc/r.zip"', 'content-length': 5 }); return res.end('hello'); }
  if (u.pathname === '/page') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<html>'); }
  if (u.pathname === '/endless') { res.writeHead(200, {}); const t = setInterval(() => res.write(Buffer.alloc(200_000)), 1); return res.on('close', () => clearInterval(t)); }
  if (u.pathname === '/big') { res.writeHead(200, { 'content-length': max + 1 }); return res.write('x'); }
  if (u.pathname === '/short') { res.writeHead(200, { 'content-length': 100 }); res.write('abc'); return setTimeout(() => res.destroy(), 30); }
  if (u.pathname === '/bomb') { res.writeHead(200, { 'content-encoding': 'gzip' }); return res.end(zlib.gzipSync(Buffer.alloc(8 * max))); }
  if (u.pathname === '/slow') { res.writeHead(200, { 'content-length': 100 }); return res.write('a'); }
  res.writeHead(404); res.end();
});
// Port 8080 is one of the allowed ports; the fake site listens there on loopback.
await new Promise((ok, no) => server.once('error', no).listen(8080, '127.0.0.1', ok));
const base = 'http://127.0.0.1:8080';
test.after(async () => { server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); });
const code = (p) => p.then(() => 'ok', (e) => e.code);

test('private, reserved and wrapped addresses are not public', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '168.63.129.16',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:0:1::1', 'fe80::1%eth0', 'nonsense', '']) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('odd spellings of loopback, bad schemes, ports and credentials are refused without a request', async () => {
  const before = hits.length;
  for (const u of ['http://127.0.0.1:8080/file.bin', 'http://2130706433:8080/file.bin', 'http://0x7f.1:8080/file.bin', 'http://0177.0.0.1:8080/file.bin', 'http://127.1:8080/file.bin', 'http://localhost:8080/file.bin',
    'http://[::1]:8080/file.bin', 'http://[::ffff:127.0.0.1]:8080/file.bin', 'http://169.254.169.254/metadata']) assert.equal(await code(fetchRemote(u, dest(), { maxBytes: max })), 'blocked', u);
  for (const u of ['file:///etc/passwd', 'ftp://example.com/a', 'gopher://x', 'http://user:pw@example.com/', 'not a link', '']) assert.throws(() => parseRemoteUrl(u), { code: 'bad_link' }, u);
  for (const u of ['http://example.com:22/', 'http://example.com:27017/', 'http://example.com:6379/']) assert.throws(() => parseRemoteUrl(u), { code: 'blocked' }, u);
  assert.equal(hits.length, before);
});

test('the socket connects only to an address that was checked: DNS that turns private is refused', async (t) => {
  const answers = [[{ address: '10.0.0.5', family: 4 }], [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }]];
  let calls = 0;
  t.mock.method(dns, 'lookup', (_n, _o, cb) => { calls++; cb(null, answers.shift()); });
  assert.equal(await code(fetchRemote('http://rebind.test:8080/file.bin', dest(), { maxBytes: max })), 'blocked');
  assert.equal(await code(fetchRemote('http://mixed.test:8080/file.bin', dest(), { maxBytes: max })), 'blocked');
  assert.equal(calls, 2, 'one lookup per connection');
});

test('every redirect hop is checked again', async () => {
  const go = (to) => code(fetchRemote(`${base}/redirect?to=${encodeURIComponent(to)}`, dest(), { maxBytes: max, allow: loop }));
  assert.equal(await go('http://169.254.169.254/latest/meta-data'), 'blocked');
  assert.equal(await go('http://[::1]:8080/file.bin'), 'blocked');
  assert.equal(await go('file:///etc/passwd'), 'bad_link');
  assert.equal(await go('http://127.0.0.1:27017/'), 'blocked');
  assert.equal(await go('/file.bin'), 'ok');
  assert.equal(await code(fetchRemote(`${base}/loop`, dest(), { maxBytes: max, allow: loop })), 'redirects');
});

test('a good file is stored byte for byte under a safe name', async () => {
  const d = dest();
  const got = await fetchRemote(`${base}/file.bin`, d, { maxBytes: max, allow: loop });
  assert.deepEqual(got, { name: 'r.zip', mimetype: 'application/zip', size: 5 });
  assert.equal(await fs.readFile(d, 'utf8'), 'hello');
});

test('size caps hold with and without Content-Length, and after unzipping', async () => {
  const o = { maxBytes: max, allow: loop };
  assert.equal(await code(fetchRemote(`${base}/big`, dest(), o)), 'too_large');
  assert.equal(await code(fetchRemote(`${base}/endless`, dest(), o)), 'too_large');
  assert.equal(await code(fetchRemote(`${base}/bomb`, dest(), o)), 'too_large');
});

test('web pages, missing files, cut-off files and cancelling are told apart', async () => {
  const o = { maxBytes: max, allow: loop };
  assert.equal(await code(fetchRemote(`${base}/page`, dest(), o)), 'web_page');
  assert.equal(await code(fetchRemote(`${base}/nope`, dest(), o)), 'not_found');
  assert.equal(await code(fetchRemote(`${base}/short`, dest(), o)), 'cut_off');
  const ac = new AbortController(); setTimeout(() => ac.abort(), 100);
  assert.equal(await code(fetchRemote(`${base}/slow`, dest(), { ...o, signal: ac.signal })), 'cancelled');
});

test('names', () => {
  const u = new URL('https://x.com/a/My%20File.pdf?x=1');
  assert.equal(remoteName(u), 'My File.pdf');
  assert.equal(remoteName(u, "attachment; filename=a.txt; filename*=UTF-8''%E2%82%AC%20rates.txt"), '€ rates.txt');
  assert.equal(remoteName(u, 'attachment; filename="..\\\\..\\\\x.exe"'), 'x.exe');
  assert.equal(remoteName(new URL('https://x.com/')), 'x.com.bin');
});
