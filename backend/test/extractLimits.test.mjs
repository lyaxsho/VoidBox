// Unpacking stays inside its budget: disk, depth, entries and what is read.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import tar from 'tar-stream';

const MB = 1024 ** 2;
Object.assign(process.env, { EXTRACT_MAX_GB: String(8 / 1024), UPLOAD_SPACE_PER_USER_GB: String(24 / 1024), UPLOAD_SPACE_GB: String(48 / 1024), MAX_UPLOAD_GB: String(20 / 1024), DISK_RESERVE_GB: '0' });
const { account, api, drop, stop } = await import('./helpers/app.mjs');
const { raw } = await import('./helpers/memoryDb.mjs');
const { spaceUsed } = await import('../dist/diskSpace.js');
after(stop);

const zipOf = (files) => { const z = new AdmZip(); for (const [n, b] of Object.entries(files)) z.addFile(n, b); return z.toBuffer(); };
async function tgzOf(entries) {
  const p = tar.pack(), out = [];
  const done = (async () => { for await (const c of p.pipe(zlib.createGzip({ level: 1 }))) out.push(c); })();
  for (const [name, size] of entries) await new Promise((ok, no) => { const e = p.entry({ name, size }, (err) => (err ? no(err) : ok())); const block = Buffer.alloc(MB); let left = size; const write = () => { while (left > 0) { const b = block.subarray(0, Math.min(left, MB)); left -= b.length; if (!e.write(b)) return e.once('drain', write); } e.end(); }; write(); });
  p.finalize(); await done;
  return Buffer.concat(out);
}
const start = (as, slug) => api(`/mydrops/${slug}/extract`, { as, method: 'POST', json: { dest_folder_id: null, new_folder: true } });
async function finished(as, res) {
  let { job } = await res.json();
  while (job.state === 'queued' || job.state === 'running') { await new Promise((r) => setTimeout(r, 30)); job = (await (await api(`/extract-jobs/${job.id}`, { as })).json()).job; }
  return job;
}

test('a normal archive is unpacked, and gives its space back', async () => {
  const me = await account();
  const slug = await drop(me, { name: 'a.zip', bytes: zipOf({ 'one.txt': Buffer.from('1'), 'dir/two.txt': Buffer.from('2') }) });
  const job = await finished(me, await start(me, slug));
  assert.equal(job.state, 'done'); assert.equal(job.done, 2);
  assert.deepEqual(raw('userfiles').filter((f) => f.user_id === me.id).map((f) => f.name).sort(), ['a.zip', 'one.txt', 'two.txt']);
  assert.equal(raw('folders').length, 2);
  assert.ok(spaceUsed(me.id).bytes <= 2); // the archive and the budget are back; a stored file's claim lapses with its file
  assert.deepEqual(fs.readdirSync(process.env.UPLOAD_TEMP_DIR).filter((n) => /extract/.test(n)), []);
});
test('space for the unpacked files is claimed before the first one is written', async () => {
  const me = await account();
  const small = zipOf({ 'zeros.bin': Buffer.alloc(7 * MB) });
  assert.ok(small.length < 100_000);
  const slug = await drop(me, { name: 'z.zip', bytes: small });
  // 18 of this account's 24 MB wait elsewhere: the archive fits, what is in it doesn't.
  assert.equal((await api('/upload/resumable', { as: me, method: 'POST', json: { name: 'big.bin', size: 18 * MB } })).status, 201);
  const job = await finished(me, await start(me, slug));
  assert.equal(job.state, 'failed'); assert.equal(job.done, 0);
  assert.equal(raw('userfiles').filter((f) => f.user_id === me.id).length, 1);
});
test('skipped entries cannot make it read without end, and very deep paths are skipped', async () => {
  const me = await account();
  const bomb = await drop(me, { name: 'b.tgz', bytes: await tgzOf([['.DS_Store', 300 * MB], ['a.txt', 1]]) });
  const job = await finished(me, await start(me, bomb));
  assert.equal(job.state, 'failed'); assert.match(job.error, /more than the limit/);
  const deep = await drop(me, { name: 'd.zip', bytes: zipOf({ [`${'d/'.repeat(100)}x.txt`]: Buffer.from('x'), 'ok.txt': Buffer.from('y') }) });
  const j2 = await finished(me, await start(me, deep));
  assert.equal(j2.done, 1); assert.equal(j2.skipped[0].reason, 'too many folders deep');
});
