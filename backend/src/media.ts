// Player helpers (docs/player-mockups): list a video's audio and subtitle tracks, pull embedded
// text subtitles out as WebVTT, and stream any audio track the browser can't play (Dolby, DTS, a
// second language) as stereo AAC next to the untouched picture. ffmpeg reads the original through
// our own /download route, so it gets exactly the requester's access and Range seeking.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Response } from 'express';

const DIR = path.join(process.env.UPLOAD_TEMP_DIR || path.join(os.tmpdir(), 'voidbox_uploads'), 'media');
const PORT = process.env.PORT || '4000';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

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

const tracksCache = new Map<string, Promise<Tracks>>();

/** Track list of a video (ffprobe reads only the header). Cached per slug: a drop never changes. */
export function getTracks(slug: string, token?: string): Promise<Tracks> {
  const hit = tracksCache.get(slug);
  if (hit) return hit;
  const work = new Promise<Tracks>((resolve, reject) => {
    const p = spawn(FFPROBE, ['-v', 'error', '-show_entries',
      'format=duration:stream=index,codec_type,codec_name,channels:stream_tags=language,title:stream_disposition=default',
      '-of', 'json', sourceUrl(slug, token)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 60_000);
    p.stdout.on('data', (c: Buffer) => { out += c.toString(); });
    p.stderr.on('data', (c: Buffer) => { err = (err + c.toString()).slice(-500); });
    p.on('error', reject);
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`ffprobe exited ${code}: ${err.trim().split('\n').pop() || ''}`));
      try {
        const data = JSON.parse(out);
        const streams: any[] = data.streams || [];
        const tag = (s: any, k: string) => (s.tags?.[k] && s.tags[k] !== 'und' ? String(s.tags[k]) : null);
        const audio = streams.filter((s) => s.codec_type === 'audio').map((s, n) => ({
          n, codec: s.codec_name, channels: s.channels || 0, language: tag(s, 'language'), title: tag(s, 'title'),
          playable: BROWSER_AUDIO.has(s.codec_name), default: !!s.disposition?.default,
        }));
        const subtitles = streams.filter((s) => s.codec_type === 'subtitle').map((s, n) => ({
          n, codec: s.codec_name, language: tag(s, 'language'), title: tag(s, 'title'),
          text: TEXT_SUBS.has(s.codec_name), default: !!s.disposition?.default,
        }));
        resolve({ duration: parseFloat(data.format?.duration) || 0, audio, subtitles });
      } catch (e) { reject(e); }
    });
  });
  tracksCache.set(slug, work);
  work.catch(() => tracksCache.delete(slug)); // a failed probe may be retried
  return work;
}

// ── Subtitles: extracted once to <slug>.<n>.vtt; big files are read whole once, with progress ──
type SubJob = { status: 'working' | 'ready' | 'failed'; progress: number; error?: string };
const subJobs = new Map<string, SubJob>();
let subRunning = 0;
const subQueue: (() => Promise<void>)[] = [];
const vttPath = (slug: string, n: number) => path.join(DIR, `${slug.replace(/[^A-Za-z0-9_-]/g, '')}.${n}.vtt`);

export function subtitleFile(slug: string, n: number): string | null {
  const file = vttPath(slug, n);
  return fsSync.existsSync(file) ? file : null;
}

export function subtitleStatus(slug: string, n: number, token: string | undefined, duration: number): SubJob {
  if (subtitleFile(slug, n)) return { status: 'ready', progress: 1 };
  const key = `${slug}:${n}`;
  const existing = subJobs.get(key);
  if (existing && existing.status !== 'failed') return existing;
  const job: SubJob = { status: 'working', progress: 0 };
  subJobs.set(key, job);
  subQueue.push(() => extractSubtitle(slug, n, token, duration, job));
  pumpSubs();
  return job;
}

function pumpSubs() {
  while (subRunning < 1 && subQueue.length) {
    const next = subQueue.shift()!;
    subRunning++;
    next().finally(() => { subRunning--; pumpSubs(); });
  }
}

async function extractSubtitle(slug: string, n: number, token: string | undefined, duration: number, job: SubJob) {
  await fs.mkdir(DIR, { recursive: true });
  const target = vttPath(slug, n);
  const partial = `${target}.part`;
  try {
    await new Promise<void>((resolve, reject) => {
      // -vn/-an: skip decoding picture and sound; ffmpeg still has to read the whole file once.
      const ff = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1',
        '-i', sourceUrl(slug, token), '-map', `0:s:${n}`, '-vn', '-an', '-c:s', 'webvtt', '-f', 'webvtt', '-y', partial],
        { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      ff.stdout.on('data', (c: Buffer) => {
        const m = /out_time_us=(\d+)/.exec(c.toString());
        if (m && duration > 0) job.progress = Math.min(0.99, Number(m[1]) / 1e6 / duration);
      });
      ff.stderr.on('data', (c: Buffer) => { stderr = (stderr + c.toString()).slice(-1000); });
      ff.on('error', reject);
      ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.trim().split('\n').pop() || ''}`))));
    });
    await fs.rename(partial, target);
    job.status = 'ready';
    job.progress = 1;
  } catch (err: any) {
    await fs.unlink(partial).catch(() => {});
    job.status = 'failed';
    job.error = String(err?.message || err).slice(0, 300);
    console.error(`[media] subtitles ${slug}#${n} failed:`, job.error);
  }
}

// ── Converted audio: picture copied as-is, chosen audio → stereo AAC, fragmented MP4 from `t` ──
const MAX_STREAMS = Math.max(1, parseInt(process.env.MEDIA_STREAMS_MAX || '3', 10) || 3);
let streams = 0;

/**
 * `video: 'copy'` keeps the picture untouched (only the sound is converted: cheap).
 * `video: 'h264'` also re-encodes the picture live at up to 720p, for HEVC the browser can't decode:
 * playback starts within seconds instead of waiting for a whole converted copy.
 */
export function streamConverted(slug: string, token: string | undefined, opts: { audio: number | null; start: number; video: 'copy' | 'h264' }, res: Response) {
  if (streams >= MAX_STREAMS) return res.status(503).json({ error: 'Too many videos converting right now. Try again in a moment.' });
  streams++;
  const { audio, start, video } = opts;
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error',
    ...(start > 0 ? ['-ss', String(start)] : []),
    '-rw_timeout', '30000000', // µs: give up on a hung read of the source instead of waiting forever
    '-i', sourceUrl(slug, token),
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
  const finish = () => { if (done) return; done = true; streams--; clearTimeout(stall); ff.kill('SIGKILL'); };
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
