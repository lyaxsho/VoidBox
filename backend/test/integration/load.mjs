// Large libraries, sustained traffic and simultaneous large transfers: `sh replicas.sh load`. Takes about a minute.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import mongoose from 'mongoose';
import { User, File, UserFile } from '../../dist/models.js';
import { signToken, buildJwtPayload } from '../../dist/jwtAuth.js';

const MB = 1024 ** 2, CHUNK = 8 * MB, SIZE = 512 * MB, UPLOADS = 4, READERS = 4, OWN = 10_000, OTHERS = 40_000;
const agent = new http.Agent({ keepAlive: true });
/** One request; the body is read, hashed and dropped, or parsed when `json`. */
const call = (worker, path, { method = 'GET', headers = {}, body, json = true } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: worker, port: 4000, path: '/api' + path, method, headers, agent, timeout: 60_000 }, async (res) => {
    try {
      const hash = createHash('sha256'), parts = []; let bytes = 0;
      for await (const part of res) { bytes += part.length; if (json) parts.push(part); else hash.update(part); }
      resolve({ status: res.statusCode, bytes, ...(json ? { body: parts.length ? JSON.parse(Buffer.concat(parts)) : null } : { sha: hash.digest('hex') }) });
    } catch (err) { reject(err); }
  });
  req.on('timeout', () => req.destroy(new Error('No answer for 60 s: ' + path)));
  req.on('error', reject);
  req.end(body);
});
const jsonCall = (worker, path, data, headers) => {
  const body = JSON.stringify(data);
  return call(worker, path, { method: 'POST', body, headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } });
};
const report = (name, samples, seconds) => {
  samples.sort((a, b) => a - b);
  const ms = (p) => Math.round(samples[Math.ceil(p * samples.length) - 1]);
  console.log(name, { requests: samples.length, rps: +(samples.length / seconds).toFixed(1), p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99), maxms: ms(1) });
};
const login = async (id) => {
  const user = await User.create({ _id: id, email: `${id}@example.invalid`, email_verified: true, email_proven_at: new Date(), first_name: 'Load' });
  return { authorization: 'Bearer ' + signToken(buildJwtPayload(user)) };
};
const library = async (owner, count) => {
  for (let at = 0; at < count; at += 5000) {
    const rows = Array.from({ length: Math.min(5000, count - at) }, (_, i) => ({ slug: `${owner}x${at + i}`, name: `document-${at + i}.txt`, size: 1000 + i, mimetype: 'text/plain', storage_mode: 'standard' }));
    await File.insertMany(rows.map((r) => ({ ...r, uploader_ip: 'test', access: 'restricted', tg_upload_status: 'done' })), { lean: true });
    await UserFile.insertMany(rows.map((r) => ({ ...r, user_id: owner })), { lean: true });
  }
};

await mongoose.connect('mongodb://db:27017/voidbox_test');
try {
  const reader = await login('reader');
  await library('reader', OWN); await library('neighbour', OTHERS);

  /** Readers open the library and ask who they are, until `until` settles. */
  const read = async (name, until) => {
    let on = true; const lists = [], small = [], began = performance.now();
    const stop = until.finally(() => { on = false; });
    await Promise.all([stop, ...Array.from({ length: READERS }, async (_, i) => {
      while (on) {
        for (const [path, samples] of [['/mydrops?lite=1', lists], ['/auth/me', small]]) {
          const t = performance.now(), r = await call(i % 2 ? 'a' : 'b', path, { headers: reader });
          assert.equal(r.status, 200);
          if (samples === lists) assert.equal(r.body.files.length, OWN);
          samples.push(performance.now() - t);
        }
      }
    })]);
    const seconds = (performance.now() - began) / 1000;
    report(`${name}: library of ${OWN}`, lists, seconds); report(`${name}: account`, small, seconds);
  };
  await read('quiet', new Promise((ok) => setTimeout(ok, 12_000)));

  const transfer = async (n) => {
    const worker = n % 2 ? 'a' : 'b', headers = await login('mover' + n), block = Buffer.alloc(CHUNK, n + 1), want = createHash('sha256');
    let r = await jsonCall(worker, '/upload/resumable', { name: `big${n}.bin`, size: SIZE, mimetype: 'application/octet-stream' }, headers);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const { id } = r.body;
    for (let offset = 0; offset < SIZE; offset += CHUNK) {
      block.writeUInt32LE(offset / CHUNK); want.update(block);
      r = await call(worker, `/upload/resumable/${id}?offset=${offset}`, { method: 'PUT', body: block, headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': CHUNK } });
      assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.offset, offset + CHUNK);
    }
    r = await jsonCall(worker, `/upload/resumable/${id}/complete`, {}, headers);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const { slug } = r.body, sha = want.digest('hex');
    const link = await jsonCall(worker, `/mydrops/${slug}/links`, {}, headers);
    assert.equal(link.status, 201, JSON.stringify(link.body));
    // Three people fetch it at once, from both workers.
    const got = await Promise.all([0, 1, 2].map((i) => call(i % 2 ? 'a' : 'b', `/s/${link.body.token}/download`, { json: false, headers: { 'user-agent': `fetch${n}-${i}` } })));
    for (const g of got) { assert.equal(g.status, 200); assert.equal(g.bytes, SIZE); assert.equal(g.sha, sha); }
  };
  const began = performance.now();
  await read('busy', Promise.all(Array.from({ length: UPLOADS }, (_, n) => transfer(n))));
  const seconds = (performance.now() - began) / 1000;
  console.log(`${UPLOADS} uploads and ${UPLOADS * 3} downloads of ${SIZE / MB} MB, every byte checked`, { seconds: +seconds.toFixed(1), MBps: Math.round(UPLOADS * 4 * SIZE / MB / seconds) });

  // A download slower than the crash mark's 10 s keeps it alive: nobody gets a second copy meanwhile.
  const mover = { authorization: 'Bearer ' + signToken(buildJwtPayload(await User.findById('mover0'))) };
  const { slug } = await UserFile.findOne({ user_id: 'mover0' }).lean();
  const { body: { token } } = await jsonCall('a', `/mydrops/${slug}/links`, { max_downloads: 1 }, mover);
  const slow = await new Promise((ok, no) => { const q = http.get(`http://a:4000/api/s/${token}/download`, { headers: { 'user-agent': 'slow' } }, (res) => { res.once('data', () => { res.pause(); ok({ status: res.statusCode, q, res }); }); res.on('error', () => {}); }); q.on('error', no); });
  assert.equal(slow.status, 200);
  await new Promise((ok) => setTimeout(ok, 12_000));
  assert.equal((await call('b', `/s/${token}/download`, { headers: { 'user-agent': 'slow' } })).status, 410);
  assert.ok(!slow.res.destroyed, 'the slow download goes on'); slow.q.on('error', () => {}); slow.q.destroy();
  console.log('A download longer than its crash mark was not given twice');
} finally { agent.destroy(); await mongoose.disconnect(); }
