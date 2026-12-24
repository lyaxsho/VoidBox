// Which files ffprobe and ffmpeg may open, with the real tools: ordinary containers, and nothing a file points at.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { account, api, dir, drop, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';

const asked = [];
const other = http.createServer((req, res) => { asked.push(req.url); res.end(clip); });
await new Promise((r) => other.listen(0, '127.0.0.1', r));
after(() => { other.close(); other.closeAllConnections(); stop(); });
const skip = spawnSync('ffmpeg', ['-version']).error ? 'ffmpeg is not installed' : false;
const make = (name, ...args) => {
  const file = path.join(dir, name);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=1:s=64x64:r=5', '-f', 'lavfi', '-i', 'sine=d=1', ...args, '-y', file]);
  return fs.readFileSync(file);
};
const clip = skip ? Buffer.alloc(0) : make('clip.ts', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mpegts');
const until = async (what) => { for (let i = 0; i < 200; i++) { const v = await what(); if (v) return v; await new Promise((x) => setTimeout(x, 25)); } assert.fail('never happened'); };

test('a list of addresses with a video name is not followed by any tool', { skip }, async () => {
  const url = `http://127.0.0.1:${other.address().port}`;
  const lists = {
    'list.mp4': `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n${url}/part.ts\n#EXT-X-ENDLIST\n`,
    'manifest.mp4': `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1S"><Period><BaseURL>${url}/</BaseURL><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1"><BaseURL>one.ts</BaseURL></Representation></AdaptationSet></Period></MPD>`,
    'concat.mp4': `ffconcat version 1.0\nfile '${url}/joined.ts'\n`,
  };
  const me = await account();
  // Newer tools believe a list only when it is announced as one, so each comes with the type its sender would claim.
  const types = { 'list.mp4': 'audio/mpegurl', 'manifest.mp4': 'application/dash+xml', 'concat.mp4': 'video/mp4' };
  for (const [name, text] of Object.entries(lists)) {
    const slug = await drop(me, { name, mimetype: types[name], bytes: Buffer.from(text) });
    assert.equal((await api(`/media/${slug}/tracks`, { as: me })).ok, false, name);
    await until(async () => (await (await api(`/video-preview/${slug}/status`, { as: me })).json()).status === 'failed');
    await (await api(`/media/${slug}/stream?t=0`, { as: me })).arrayBuffer().catch(() => {});
    if (types[name].startsWith('video/')) { // the library only reads what calls itself a video
      await api('/mydrops', { as: me });
      await until(() => raw('userfiles').find((f) => f.slug === slug)?.media?.err);
    }
  }
  assert.deepEqual(asked, []);
});
test('ordinary containers still open', { skip }, async () => {
  const me = await account();
  const kinds = { 'a.mp4': [], 'a.mkv': [], 'a.mov': [], 'a.avi': ['-c:v', 'mpeg4', '-c:a', 'mp3'], 'a.ts': [], 'a.flv': ['-ar', '44100'], 'a.webm': ['-c:v', 'libvpx', '-c:a', 'libopus'], 'a.wmv': ['-c:v', 'msmpeg4', '-c:a', 'wmav2'], 'a.3gp': [], 'a.ogv': ['-c:v', 'libtheora', '-c:a', 'libvorbis'] };
  await Promise.all(Object.entries(kinds).map(async ([name, args]) => {
    let bytes; try { bytes = make(name, '-pix_fmt', 'yuv420p', ...args); } catch { return; } // this build has no such encoder
    const slug = await drop(me, { name, mimetype: 'video/mp4', bytes });
    let r; for (let i = 0; i < 50; i++) { r = await api(`/media/${slug}/tracks`, { as: me }); if (r.status !== 503) break; await new Promise((x) => setTimeout(x, 50)); }
    assert.equal(r.status, 200, name);
    assert.equal((await r.json()).audio.length, 1, name);
  }));
});
