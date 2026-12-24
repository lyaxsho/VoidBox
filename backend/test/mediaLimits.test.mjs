// ffprobe and ffmpeg run in turn, inside limits. A script stands in for both, except where a real one is needed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-tools-'));
const real = path.join(dir, 'real.txt'), log = path.join(dir, 'log.txt');
const tool = path.join(dir, 'tool.sh');
// While real.txt exists it is the installed tool; otherwise it notes start and end and prints a track list.
fs.writeFileSync(tool, `#!/bin/bash
if [ -e ${real} ]; then exec "$(basename "$0" .fake)" "$@"; fi
echo start >> ${log}; sleep 0.15; echo end >> ${log}
echo '{"streams":[],"format":{"duration":"1"}}'
`, { mode: 0o755 });
for (const t of ['ffmpeg', 'ffprobe']) fs.symlinkSync(tool, path.join(dir, `${t}.fake`));
process.env.FFMPEG_PATH = path.join(dir, 'ffmpeg.fake'); process.env.FFPROBE_PATH = path.join(dir, 'ffprobe.fake');
const { account, api, drop, stop } = await import('./helpers/app.mjs');
const { runTool, JobList } = await import('../dist/mediaTool.js');
const { MEDIA } = await import('../dist/limits.js');
after(() => { stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a tool that hangs, goes quiet or prints without end is stopped', async () => {
  const sh = (script, o) => runTool('/bin/bash', ['-c', script], o);
  await assert.rejects(sh('exec sleep 20', { ms: 100 }), /took too long/);
  await assert.rejects(sh('echo hi; exec sleep 20', { ms: 5000, silenceMs: 100, onOutput: () => {} }), /stopped making progress/);
  await assert.rejects(sh('exec yes', { ms: 5000 }), /printed too much/);
  await assert.rejects(sh('echo broken >&2; exit 3', { ms: 5000 }), /exited 3: broken/);
  assert.equal(await sh('echo fine', { ms: 5000 }), 'fine\n');
});
test('track lists are read a few at a time, and a long line refuses', async () => {
  const me = await account();
  const slugs = []; for (let i = 0; i < 14; i++) slugs.push(await drop(me, { name: `v${i}.mp4`, mimetype: 'video/mp4' }));
  const got = await Promise.all(slugs.map((s) => api(`/media/${s}/tracks`, { as: me })));
  const status = got.map((r) => r.status);
  assert.equal(status.filter((s) => s === 200).length, MEDIA.tracks.waitingPerUser + 1);
  assert.equal(status.filter((s) => s === 503).length, 14 - MEDIA.tracks.waitingPerUser - 1);
  let now = 0, most = 0;
  for (const l of fs.readFileSync(log, 'utf8').trim().split('\n')) { now += l === 'start' ? 1 : -1; most = Math.max(most, now); }
  assert.ok(most <= MEDIA.tracks.running, `${most} at once`);
});
test('remembered jobs are few, running ones are never forgotten', () => {
  const list = new JobList();
  list.set('running', { status: 'working' });
  for (let i = 0; i < MEDIA.jobsKept + 50; i++) list.set(`k${i}`, { status: 'ready', endedAt: Date.now() });
  assert.ok(list.get('running')); assert.equal(list.get('k0'), undefined); assert.ok(list.get(`k${MEDIA.jobsKept + 49}`));
  list.set('bad', { status: 'failed', endedAt: Date.now() - 11 * 60_000 });
  assert.equal(list.get('bad'), undefined);
});
test('a real video still gets its track list, metadata, subtitles, a converted copy and a live stream', async () => {
  fs.writeFileSync(real, '');
  const srt = path.join(dir, 's.srt'), mkv = path.join(dir, 'v.mkv');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,000\nHello there\n');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=320x240:r=10', '-f', 'lavfi', '-i', 'sine=d=2', '-i', srt, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-c:s', 'srt', mkv]);
  const me = await account();
  const slug = await drop(me, { name: 'v.mkv', mimetype: 'video/x-matroska', bytes: fs.readFileSync(mkv) });
  const t = await (await api(`/media/${slug}/tracks`, { as: me })).json();
  assert.deepEqual([t.audio.length, t.subtitles.length, Math.round(t.duration)], [1, 1, 2]);
  const until = async (path, ok) => { for (let i = 0; i < 200; i++) { const r = await api(path, { as: me }); if (await ok(r)) return r; await new Promise((x) => setTimeout(x, 50)); } assert.fail(path); };
  const vtt = await until(`/media/${slug}/subtitles/0`, (r) => r.status === 200);
  assert.match(await vtt.text(), /Hello there/);
  await until(`/video-preview/${slug}/status`, async (r) => (await r.json()).status === 'ready');
  const copy = await api(`/video-preview/${slug}`, { as: me, headers: { range: 'bytes=0-99' } });
  assert.equal(copy.status, 206);
  assert.ok((await (await api(`/media/${slug}/stream?t=0`, { as: me })).arrayBuffer()).byteLength > 1000);
  await api('/mydrops', { as: me });
  const { raw } = await import('./helpers/memoryDb.mjs');
  await until('/mydrops', async () => raw('userfiles').find((f) => f.slug === slug)?.media?.w === 320);
});
