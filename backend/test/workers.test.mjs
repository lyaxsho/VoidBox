// Several API processes on one database and one temp volume: nobody touches an upload another one is still sending.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { account, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
import { recoverInterruptedUploads } from '../dist/resumableUpload.js';
import { cleanStaleTempFiles } from '../dist/cron.js';
import { Worker, WORKER_ID, DEAD_MS, GONE_MS } from '../dist/workers.js';
after(stop);

const { File, UserFile } = models;
const temp = process.env.UPLOAD_TEMP_DIR;
const owner = await account();
let n = 0;
/** An upload still waiting for Telegram, held by `worker`. The size is wrong, so recovery drops it instead of sending it. */
const waiting = async (worker, { onDisk = true, status = 'pending' } = {}) => {
  const slug = `wait${++n}`, temp_file_path = path.join(temp, slug);
  if (onDisk) fs.writeFileSync(temp_file_path, 'bytes');
  await File.create({ slug, name: slug, size: 999, mimetype: 'text/plain', uploader_ip: 'test', storage_mode: 'standard', tg_upload_status: status, temp_file_path, ...(worker && { push_worker: worker }) });
  await UserFile.create({ user_id: owner.id, slug, name: slug, size: 999, mimetype: 'text/plain', storage_mode: 'standard' });
  return { slug, temp_file_path, row: () => raw('files').find((f) => f.slug === slug), listed: () => raw('userfiles').some((f) => f.slug === slug) };
};
const worker = async (id, ago, stopped = false) => { await Worker.create({ _id: id, seen: new Date(Date.now() - ago), stopped }); return id; };

test('recovery leaves uploads of a living worker, and its own, alone', async () => {
  const other = await waiting(await worker('alive', 1000)), mine = await waiting(WORKER_ID);
  await recoverInterruptedUploads();
  for (const f of [other, mine]) {
    assert.equal(f.row().tg_upload_status, 'pending'); assert.ok(f.listed()); assert.ok(fs.existsSync(f.temp_file_path));
  }
});
test('recovery takes over from a dead or stopped worker, and from before workers had names', async () => {
  const left = [await waiting(await worker('dead', DEAD_MS + 1000)), await waiting(await worker('stopped', 100, true)), await waiting()];
  await recoverInterruptedUploads();
  for (const f of left) { assert.equal(f.row().push_worker, WORKER_ID); assert.equal(f.row().tg_upload_status, 'failed'); }
});
test('bytes on a dead worker\'s own disk wait for it to come back before the upload is dropped', async () => {
  const id = await worker('elsewhere', DEAD_MS + 1000), f = await waiting(id, { onDisk: false });
  await recoverInterruptedUploads();
  assert.equal(f.row().push_worker, id); assert.ok(f.listed());
  await Worker.updateOne({ _id: id }, { $set: { seen: new Date(Date.now() - GONE_MS - 1000) } });
  await recoverInterruptedUploads();
  assert.equal(f.row().tg_upload_status, 'failed'); assert.ok(!f.listed());
});
test('two workers recovering at once: one takes the upload', async () => {
  const f = await waiting(await worker('crashed', DEAD_MS + 1000));
  const both = await Promise.all([recoverInterruptedUploads(), recoverInterruptedUploads()]);
  assert.equal(both.reduce((sum, r) => sum + r.discarded, 0), 1);
  assert.equal(f.row().push_worker, WORKER_ID);
});
test('the janitor keeps old temp files another worker still sends', async () => {
  const old = (p) => { const t = Date.now() / 1000 - 30 * 3600; fs.utimesSync(p, t, t); };
  const f = await waiting('alive'); old(f.temp_file_path);
  const id = '44444444-4444-4444-8444-444444444444', dir = path.join(temp, 'resumable');
  fs.mkdirSync(dir, { recursive: true });
  const part = path.join(dir, `${id}.part`), meta = path.join(dir, `${id}.json`), stray = path.join(temp, 'stray');
  for (const p of [part, meta, stray]) { fs.writeFileSync(p, 'x'); old(p); }
  const g = await waiting('alive', { onDisk: false });
  await File.updateOne({ slug: g.slug }, { $set: { temp_file_path: part } });
  await cleanStaleTempFiles(temp);
  assert.ok(fs.existsSync(f.temp_file_path)); assert.ok(fs.existsSync(part)); assert.ok(fs.existsSync(meta));
  assert.ok(!fs.existsSync(stray));
});
