// Playable copies of videos the browser can't decode (mostly HEVC / H.265 from phones).
// ffmpeg reads the original through our own /download route (same access rules, Range seeking),
// writes an H.264 + AAC MP4 with the index up front, and the copy is kept on disk for reuse.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { claimSpace, NoSpace, releaseSpace, SERVER, TEMP_DIR } from './diskSpace.js';
import { FairQueue, QueueFull } from './fairQueue.js';
import { MEDIA } from './limits.js';
import { FFMPEG, FFPROBE, JobList, readFrom, runTool } from './mediaTool.js';

const DIR = path.join(TEMP_DIR, 'previews');
/** Disk budget for copies; least recently used are removed first. */
const MAX_BYTES = Math.max(256, parseInt(process.env.VIDEO_PREVIEW_CACHE_MB || '4096', 10) || 4096) * 1024 * 1024;
/** Originals above this are not converted (too slow on a small VM); the app offers Download. */
export const VIDEO_PREVIEW_MAX_SOURCE = Math.max(1, parseInt(process.env.VIDEO_PREVIEW_MAX_SOURCE_MB || '2048', 10) || 2048) * 1024 * 1024;
const PORT = process.env.PORT || '4000';

type Job = { status: 'working' | 'ready' | 'failed'; progress: number; startedAt: number; endedAt?: number };
const jobs = new JobList<Job>();
/** One conversion at a time: the VM has 2 vCPUs and also serves uploads and downloads. */
const queue = new FairQueue(MEDIA.previews);

const outPath = (slug: string) => path.join(DIR, `${slug.replace(/[^A-Za-z0-9_-]/g, '')}.mp4`);

export function previewFile(slug: string): string | null {
  const file = outPath(slug);
  if (!fsSync.existsSync(file)) return null;
  const now = new Date();
  fs.utimes(file, now, now).catch(() => {}); // recently used: keep it in the cache
  return file;
}

export function previewStatus(slug: string): Job | { status: 'none'; progress: 0 } {
  if (previewFile(slug)) return { status: 'ready', progress: 1, startedAt: 0 };
  return jobs.get(slug) ?? { status: 'none', progress: 0 };
}

/** Starts (or joins) the conversion. `token` is the requester's download token, so ffmpeg reads the original
 *  with exactly the requester's access; `who` takes turns with others. Throws QueueFull when too many wait. */
export async function startPreview(slug: string, token: string | undefined, who: string): Promise<Job> {
  const existing = jobs.get(slug);
  if (existing) return existing;
  const job: Job = { status: 'working', progress: 0, startedAt: Date.now() };
  jobs.set(slug, job);
  const run = queue.run(who, () => convert(slug, token, job));
  const full = await Promise.race([run.then(() => null, (err) => err), new Promise<null>((r) => setImmediate(() => r(null)))]);
  if (full instanceof QueueFull) { jobs.delete(slug); throw full; }
  return job;
}

async function convert(slug: string, token: string | undefined, job: Job) {
  await fs.mkdir(DIR, { recursive: true });
  const target = outPath(slug);
  const partial = `${target}.part`;
  const query = new URLSearchParams({ preview: '1', ...(token ? { token } : {}) });
  const source = `http://127.0.0.1:${PORT}/api/download/${encodeURIComponent(slug)}?${query}`;
  const args = [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1',
    ...readFrom(source),
    '-map', '0:v:0', '-map', '0:a:0?',
    // 720p is plenty for an in-app preview and keeps conversion faster than real time on 2 vCPUs.
    '-vf', "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-threads', '2',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
    '-t', String(MEDIA.previewSeconds), '-fs', String(MEDIA.previewBytes),
    '-movflags', '+faststart', '-f', 'mp4', '-y', partial,
  ];
  try {
    const seconds = await probeDuration(source);
    if (seconds > MEDIA.previewSeconds) throw new Error('longer than a preview may be');
    await fs.writeFile(partial, '');
    const no = await claimSpace(partial, SERVER, MEDIA.previewBytes, { file: partial });
    if (no) throw new NoSpace(no);
    await runTool(FFMPEG, args, {
      ms: MEDIA.previewMs, silenceMs: MEDIA.silenceMs,
      onOutput: (text) => {
        const m = /out_time_us=(\d+)/.exec(text);
        if (m && seconds > 0) job.progress = Math.min(0.99, Number(m[1]) / 1e6 / seconds);
      },
    });
    // ffmpeg stops quietly at the size limit: a cut-off copy is not a copy.
    if ((await fs.stat(partial)).size >= MEDIA.previewBytes * 0.99) throw new Error('the copy became too large');
    await fs.rename(partial, target);
    job.status = 'ready';
    job.progress = 1;
    console.log(`[video-preview] ${slug} ready in ${((Date.now() - job.startedAt) / 1000).toFixed(1)} s`);
    void trimCache();
  } catch (err: any) {
    await fs.unlink(partial).catch(() => {});
    job.status = 'failed';
    console.error(`[video-preview] ${slug} failed:`, String(err?.message || err).slice(0, 300));
  } finally {
    job.endedAt = Date.now();
    releaseSpace(partial);
  }
}

async function probeDuration(source: string): Promise<number> {
  const out = await runTool(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', ...readFrom(source)], { ms: MEDIA.probeMs }).catch(() => '');
  const s = parseFloat(out);
  return Number.isFinite(s) ? s : 0;
}

async function trimCache() {
  const names = await fs.readdir(DIR).catch(() => [] as string[]);
  const files = (await Promise.all(names.filter((n) => n.endsWith('.mp4')).map(async (n) => {
    const st = await fs.stat(path.join(DIR, n)).catch(() => null);
    return st ? { file: path.join(DIR, n), size: st.size, used: st.atimeMs > st.mtimeMs ? st.atimeMs : st.mtimeMs } : null;
  }))).filter(Boolean) as { file: string; size: number; used: number }[];
  let total = files.reduce((sum, f) => sum + f.size, 0);
  for (const f of files.sort((a, b) => a.used - b.used)) {
    if (total <= MAX_BYTES) break;
    await fs.unlink(f.file).catch(() => {});
    total -= f.size;
  }
}

/** Remove a copy when its original is deleted. */
export function dropPreview(slug: string) {
  jobs.delete(slug);
  fs.unlink(outPath(slug)).catch(() => {});
}
