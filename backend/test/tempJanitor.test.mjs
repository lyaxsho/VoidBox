// The temp janitor removes orphaned multipart temp files (> 3 h) and resumable sessions untouched
// for 24 h, and leaves fresh files, live sessions and the resumable/ folder alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './helpers/memoryDb.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-janitor-'));
process.env.UPLOAD_TEMP_DIR = dir;
process.env.JWT_SECRET ||= 'test-only';
const { cleanStaleTempFiles, sweepRequestTempFiles } = await import('../dist/cron.js');

const touch = (p, ageMs) => { fs.writeFileSync(p, 'x'); const t = (Date.now() - ageMs) / 1000; fs.utimesSync(p, t, t); };
const H = 3600e3;

test('janitor pass', async () => {
  const rdir = path.join(dir, 'resumable');
  fs.mkdirSync(rdir, { recursive: true });
  touch(path.join(dir, 'tmp-old'), 4 * H);
  touch(path.join(dir, 'tmp-fresh'), 10 * 60e3);
  const oldId = '11111111-1111-4111-8111-111111111111', liveId = '22222222-2222-4222-8222-222222222222';
  touch(path.join(rdir, `${oldId}.json`), 25 * H); touch(path.join(rdir, `${oldId}.part`), 25 * H);
  touch(path.join(rdir, `${liveId}.json`), 30 * H); touch(path.join(rdir, `${liveId}.part`), 2 * H); // chunk 2 h ago
  touch(path.join(rdir, '33333333-3333-4333-8333-333333333333.part'), 26 * H); // stray part, no session

  await cleanStaleTempFiles(dir);
  const left = [...fs.readdirSync(dir), ...fs.readdirSync(rdir)].sort();
  assert.deepEqual(left, [`${liveId}.json`, `${liveId}.part`, 'resumable', 'tmp-fresh'].sort());
});

test('request temp files are deleted when the request ends', async () => {
  const p = path.join(dir, 'tmp-request');
  fs.writeFileSync(p, 'x');
  const listeners = {};
  const res = { once: (ev, fn) => { (listeners[ev] ||= []).push(fn); } };
  let nextCalled = false;
  sweepRequestTempFiles({ files: { file: { tempFilePath: p } } }, res, () => { nextCalled = true; });
  assert.ok(nextCalled);
  assert.ok(fs.existsSync(p), 'kept while the request runs');
  listeners.finish.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!fs.existsSync(p));
});
