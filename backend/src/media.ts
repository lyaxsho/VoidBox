// Player helpers (docs/player-mockups): list a video's audio and subtitle tracks, pull embedded
// text subtitles out as WebVTT, and stream any audio track the browser can't play (Dolby, DTS, a
// second language) as stereo AAC next to the untouched picture. ffmpeg reads the original through
// our own /download route, so it gets exactly the requester's access and Range seeking.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import { TEMP_DIR } from './diskSpace.js';
import { FairQueue, QueueFull, Slots } from './fairQueue.js';
import { MEDIA } from './limits.js';
import { FFMPEG, FFPROBE, JobList, readFrom, runTool } from './mediaTool.js';

const DIR = path.join(TEMP_DIR, 'media');
const PORT = process.env.PORT || '4000';

/** Audio codecs Chrome, Firefox and Safari all decode. Anything else gets the converted stream. */
const BROWSER_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
/** Subtitle codecs ffmpeg can turn into WebVTT (text). Picture subtitles (PGS, VobSub) can't. */
const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'microdvd', 'subviewer']);

export interface AudioTrack { n: number; codec: string; channels: number; language: string | null; title: string | null; playable: boolean; default: boolean }
export interface SubtitleTrack { n: number; codec: string; language: string | null; title: string | null; text: boolean; default: boolean }
export interface Tracks { duration: number; audio: AudioTrack[]; subtitles: SubtitleTrack[] }

export const sourceUrl = (slug: string, token?: string) => {
  const q = new URLSearchParams({ preview: '1', ...(token ? { token } : {}) });
  return `http://127.0.0.1:${PORT}/api/download/${encodeURIComponent(slug)}?${q}`;
};

/** The most recently used answers. */
const tracksCache = new Map<string, Promise<Tracks>>();
const tracksQueue = new FairQueue(MEDIA.tracks);

/** Track list of a video (ffprobe reads only the header). Cached per slug: a drop never changes. */
export function getTracks(slug: string, token: string | undefined, who: string): Promise<Tracks> {
  const hit = tracksCache.get(slug);
  tracksCache.delete(slug);
  const work = hit ?? tracksQueue.run(who, () => readTracks(slug, token));
  tracksCache.set(slug, work);
  if (hit) return hit;
  for (const old of tracksCache.keys()) { if (tracksCache.size <= MEDIA.tracksCached) break; tracksCache.delete(old); }
  work.catch(() => { if (tracksCache.get(slug) === work) tracksCache.delete(slug); }); // a failed probe may be retried
  return work;
}

async function readTracks(slug: string, token?: string): Promise<Tracks> {
  const data = JSON.parse(await runTool(FFPROBE, ['-v', 'error', '-show_entries',
    'format=duration:stream=index,codec_type,codec_name,channels:stream_tags=language,title:stream_disposition=default',
    '-of', 'json', ...readFrom(sourceUrl(slug, token))], { ms: MEDIA.tracksMs }));
  const streams: any[] = data.streams || [];
  const tag = (s: any, k: string) => (s.tags?.[k] && s.tags[k] !== 'und' ? String(s.tags[k]).slice(0, 200) : null);
  const audio = streams.filter((s) => s.codec_type === 'audio').slice(0, 100).map((s, n) => ({
    n, codec: s.codec_name, channels: s.channels || 0, language: tag(s, 'language'), title: tag(s, 'title'),
    playable: BROWSER_AUDIO.has(s.codec_name), default: !!s.disposition?.default,
  }));
  const subtitles = streams.filter((s) => s.codec_type === 'subtitle').slice(0, 100).map((s, n) => ({
    n, codec: s.codec_name, language: tag(s, 'language'), title: tag(s, 'title'),
    text: TEXT_SUBS.has(s.codec_name), default: !!s.disposition?.default,
  }));
  return { duration: parseFloat(data.format?.duration) || 0, audio, subtitles };
}

// ── Subtitles: extracted once to <slug>.<n>.vtt; big files are read whole once, with progress ──
type SubJob = { status: 'working' | 'ready' | 'failed'; progress: number; endedAt?: number };
const subJobs = new JobList<SubJob>();
const subQueue = new FairQueue(MEDIA.subtitles);
const vttPath = (slug: string, n: number) => path.join(DIR, `${slug.replace(/[^A-Za-z0-9_-]/g, '')}.${n}.vtt`);

export function subtitleFile(slug: string, n: number): string | null {
  const file = vttPath(slug, n);
  return fsSync.existsSync(file) ? file : null;
}

/** Starts (or joins) the job. Throws QueueFull when too many wait. */
export async function subtitleStatus(slug: string, n: number, token: string | undefined, duration: number, who: string): Promise<SubJob> {
  if (subtitleFile(slug, n)) return { status: 'ready', progress: 1 };
  const key = `${slug}:${n}`;
  const existing = subJobs.get(key);
  if (existing && existing.status !== 'ready') return existing; // 'ready' without its file: trimmed, make it again
  const job: SubJob = { status: 'working', progress: 0 };
  subJobs.set(key, job);
  const run = subQueue.run(who, () => extractSubtitle(slug, n, token, duration, job));
  const full = await Promise.race([run.then(() => null, (err) => err), new Promise<null>((r) => setImmediate(() => r(null)))]);
  if (full instanceof QueueFull) { subJobs.delete(key); throw full; }
  return job;
}

async function extractSubtitle(slug: string, n: number, token: string | undefined, duration: number, job: SubJob) {
  const target = vttPath(slug, n);
  const partial = `${target}.part`;
  try {
    await fs.mkdir(DIR, { recursive: true });
    // -vn/-an: skip decoding picture and sound; ffmpeg still has to read the whole file once.
    await runTool(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1',
      ...readFrom(sourceUrl(slug, token)), '-map', `0:s:${n}`, '-vn', '-an', '-c:s', 'webvtt', '-fs', String(MEDIA.subtitleBytes), '-f', 'webvtt', '-y', partial], {
      ms: MEDIA.subtitlesMs, silenceMs: MEDIA.silenceMs,
      onOutput: (text) => {
        const m = /out_time_us=(\d+)/.exec(text);
        if (m && duration > 0) job.progress = Math.min(0.99, Number(m[1]) / 1e6 / duration);
      },
    });
    await fs.rename(partial, target);
    job.status = 'ready';
    job.progress = 1;
    void trimSubtitles();
  } catch (err: any) {
    await fs.unlink(partial).catch(() => {});
    job.status = 'failed';
    console.error(`[media] subtitles ${slug}#${n} failed:`, String(err?.message || err).slice(0, 300));
  } finally { job.endedAt = Date.now(); }
}

/** Keep the newest subtitle files within their budget. */
async function trimSubtitles() {
  const files: { file: string; size: number; at: number }[] = [];
  for (const n of await fs.readdir(DIR).catch(() => [] as string[])) {
    const st = n.endsWith('.vtt') ? await fs.stat(path.join(DIR, n)).catch(() => null) : null;
    if (st) files.push({ file: path.join(DIR, n), size: st.size, at: st.mtimeMs });
  }
  let total = files.reduce((n, f) => n + f.size, 0);
  for (const f of files.sort((a, b) => a.at - b.at)) {
    if (total <= MEDIA.subtitleCacheBytes) break;
    await fs.unlink(f.file).catch(() => {});
    total -= f.size;
  }
}

// ── Converted audio: picture copied as-is, chosen audio → stereo AAC, fragmented MP4 from `t` ──
const live = new Slots(MEDIA.live.running, MEDIA.live.perViewer);

/**
 * `video: 'copy'` keeps the picture untouched (only the sound is converted: cheap).
 * `video: 'h264'` also re-encodes the picture live at up to 720p, for HEVC the browser can't decode:
 * playback starts within seconds instead of waiting for a whole converted copy.
 */
export function streamConverted(slug: string, token: string | undefined, opts: { audio: number | null; start: number; video: 'copy' | 'h264' }, who: string, res: Response) {
  if (!live.take(who)) return res.status(503).json({ error: 'Too many videos converting right now. Try again in a moment.' });
  const { audio, start, video } = opts;
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error',
    ...(start > 0 ? ['-ss', String(start)] : []),
    '-rw_timeout', '30000000', // µs: give up on a hung read of the source instead of waiting forever
    ...readFrom(sourceUrl(slug, token)),
    '-map', '0:v:0', '-map', audio === null ? '0:a:0?' : `0:a:${audio}`, '-sn', '-dn',
    ...(video === 'copy' ? ['-c:v', 'copy'] : [
      '-vf', "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '26', '-pix_fmt', 'yuv420p', '-g', '48', '-threads', '2',
    ]),
    '-c:a', 'aac', '-ac', '2', '-b:a', '160k',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'];
  const ff = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  ff.stderr.on('data', (c: Buffer) => { stderr = (stderr + c.toString()).slice(-1000); });
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  ff.stdout.pipe(res);
  let done = false;
  let stall: NodeJS.Timeout | undefined;
  const finish = () => { if (done) return; done = true; live.give(who); clearTimeout(stall); ff.kill('SIGKILL'); };
  res.on('close', finish); // seek / pause-close / tab closed: stop converting at once
  res.req?.on('close', finish); // the request can close without the response ever starting
  // Watchdog: a converter that sends nothing for a while is stuck (its own read of the source hung).
  // Without this, stuck jobs held every slot for hours and all videos needing conversion got 503.
  const STALL_MS = 45_000;
  const armStall = () => {
    clearTimeout(stall);
    stall = setTimeout(() => {
      console.error(`[media] stream ${slug} a${audio ?? 0} ${video}: no output for ${STALL_MS / 1000}s, stopping`);
      finish();
      if (!res.headersSent) res.status(504).json({ error: 'Converting took too long. Try again.' }); else res.destroy();
    }, STALL_MS);
  };
  armStall();
  ff.stdout.on('data', armStall);
  ff.on('error', (err) => { finish(); if (!res.headersSent) res.status(500).json({ error: 'Could not start the converter.' }); else res.destroy(err); });
  ff.on('close', (code) => {
    if (code && code !== 255 && !done) console.error(`[media] stream ${slug} a${audio ?? 0} ${video} exited ${code}: ${stderr.trim().split('\n').pop() || ''}`);
    finish();
    res.end();
  });
}

/** Forget cached tracks and subtitles when a drop is deleted. */
export async function dropMedia(slug: string) {
  tracksCache.delete(slug);
  const safe = slug.replace(/[^A-Za-z0-9_-]/g, '');
  const names = await fs.readdir(DIR).catch(() => [] as string[]);
  await Promise.all(names.filter((n) => n.startsWith(safe + '.')).map((n) => fs.unlink(path.join(DIR, n)).catch(() => {})));
}
