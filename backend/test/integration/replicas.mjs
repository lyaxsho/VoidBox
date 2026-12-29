// Run via replicas.sh against two API processes on a disposable internal network.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { User, File, UserFile } from '../../dist/models.js';
import { ShareLink } from '../../dist/shareLinkModel.js';
import { signToken, buildJwtPayload } from '../../dist/jwtAuth.js';

const api = (worker, path, init = {}) => fetch(`http://${worker}:4000/api${path}`, {
  signal: AbortSignal.timeout(15000), ...init,
});
const post = (data, headers = {}) => ({
  method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(data),
});

async function check() {
  const password = randomBytes(24).toString('hex');
  const user = await User.create({ password_hash: await bcrypt.hash(password, 4), _id: 'fixture', email: 'test@example.invalid', email_verified: true,
    email_proven_at: new Date(), first_name: 'Fixture' });
  const headers = { authorization: 'Bearer ' + signToken(buildJwtPayload(user)) };
  const remaining = [];
  for (const worker of ['a', 'b']) {
    const response = await api(worker, '/auth/me', { headers });
    assert.equal(response.status, 200);
    remaining.push(Number(response.headers.get('ratelimit-remaining')));
    await response.arrayBuffer();
  }
  assert.equal(remaining[1], remaining[0] - 1, 'shared account limit');
  const attempts = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    api(i % 2 ? 'a' : 'b', '/admin/verify', post({ secret: 'fixture' }))));
  assert.equal(attempts.filter(r => r.status === 403).length, 10);
  assert.equal(attempts.filter(r => r.status === 429).length, 2);
  console.log('Shared account and admin limits passed');

  const issue = () => api('b', '/tokens', post({ name: 'fixture', scopes: ['files:read'] }, headers));
  assert.equal((await issue()).status, 403);
  assert.equal((await api('a', '/auth/confirm', post({ password }, headers))).status, 200);
  assert.equal((await issue()).status, 201);
  console.log('Confirmation on one worker accepted by the other');

  const bytes = randomBytes(8 * 1024 * 1024);
  const body = new FormData();
  body.append('access', 'restricted');
  body.append('file', new Blob([bytes]), 'fixture.bin');
  const start = performance.now();
  const upload = await api('a', '/upload', { method: 'POST', body, headers });
  assert.equal(upload.status, 201, await upload.clone().text());
  const { slug } = await upload.json();
  const download = await api('b', '/download/' + slug, { headers });
  assert.equal(download.status, 200);
  assert.ok(bytes.equals(Buffer.from(await download.arrayBuffer())));
  console.log('8 MiB upload and byte-verified download, ms', Math.round(performance.now() - start));
  const link = await api('a', '/mydrops/' + slug + '/links', post({ max_downloads: 1 }, headers));
  assert.equal(link.status, 201, await link.clone().text());
  const { token } = await link.json();
  const path = '/s/' + token + '/download?preview=1';
  await Promise.all(['a', 'b'].map(async (worker, i) => {
    const offset = i * 65536;
    const part = await api(worker, path, { headers: { range: `bytes=${offset}-${offset + 65535}`, 'user-agent': 'player' } });
    assert.equal(part.status, 206);
    assert.ok(bytes.subarray(offset, offset + 65536).equals(Buffer.from(await part.arrayBuffer())));
  }));
  assert.equal((await ShareLink.findOne({ token })).downloads, 1);
  assert.equal((await api('b', path, { headers: { 'user-agent': 'different' } })).status, 410);
  console.log('Concurrent cross-worker ranges counted once');

  const rows = Array.from({ length: 1000 }, (_, i) => ({
    slug: 'fixturefile' + i, name: 'document-' + i + '.txt', size: 1000 + i,
    mimetype: 'text/plain', storage_mode: 'standard',
  }));
  await File.insertMany(rows.map(row => ({ ...row, uploader_ip: 'test', access: 'restricted', tg_upload_status: 'done' })));
  await UserFile.insertMany(rows.map(row => ({ ...row, user_id: user.id })));
  for (const concurrency of [1, 4]) {
    const samples = [];
    const begin = performance.now();
    await Promise.all(Array.from({ length: concurrency }, async (_, i) => {
      while (performance.now() - begin < 15000) {
        const t = performance.now();
        const r = await api(i++ % 2 ? 'a' : 'b', '/mydrops?lite=1', { headers });
        assert.equal(r.status, 200);
        assert.equal((await r.json()).files.length, rows.length + 1);
        samples.push(performance.now() - t);
      }
    }));
    const seconds = (performance.now() - begin) / 1000;
    samples.sort((a,b) => a-b);
    const ms = p => Math.round(samples[Math.ceil(p * samples.length) - 1]);
    console.log({ concurrency, requests: samples.length, rps: +(samples.length / seconds).toFixed(1),
      p50ms: ms(.50), p95ms: ms(.95), p99ms: ms(.99) });
  }
  assert.equal((await api('b', '/auth/me', { headers })).status, 200);
  assert.equal((await api('a', '/auth/sign-out', post({}, headers))).status, 204);
  assert.equal((await api('b', '/auth/me', { headers })).status, 401);
  console.log('Immediate sign-out passed');
}

await mongoose.connect('mongodb://db:27017/voidbox_test');
try { await check(); } finally { await mongoose.disconnect(); }
