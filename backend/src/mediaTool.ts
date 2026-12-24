/**
 * Runs ffprobe and ffmpeg for media.ts, mediaLibrary.ts and videoPreview.ts: with a deadline, a watchdog
 * for a tool that got stuck, and a cap on what it may print. A tool that breaks one is killed.
 */
import { spawn } from 'node:child_process';
import { INTERNAL_READ_KEY } from './internalRead.js';
import { MEDIA } from './limits.js';

export const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

/**
 * What may be opened: plain video and sound files. Playlists and other formats that name further files or
 * addresses to read are not on the list, and the tools may only talk plain HTTP (to our own /download).
 */
const CONTAINERS = [
  'mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm', 'avi', 'mpegts', 'mpeg', 'mpegvideo', 'h264', 'hevc', 'm4v', 'flv', 'asf', 'mxf', 'nut', 'ivf', 'rm', 'dv', 'wtv',
  'mp3', 'aac', 'flac', 'ogg', 'wav', 'w64', 'aiff', 'caf', 'au', 'ac3', 'eac3', 'dts', 'amr', 'ape', 'tta', 'wv',
].join(',');
/** The input arguments for both tools. */
export const readFrom = (url: string) => ['-headers', `X-VB-Internal: ${INTERNAL_READ_KEY}\r\n`, '-protocol_whitelist', 'http,tcp', '-format_whitelist', CONTAINERS, '-i', url];

export interface ToolOptions {
  /** Longest it may run. */
  ms: number;
  /** Longest it may go without printing (tools started with -progress print all the time). */
  silenceMs?: number;
  /** Gets every piece of output; without it the output is collected and returned. */
  onOutput?: (text: string) => void;
}

/** Resolves with what the tool printed, rejects with its last error line. */
export function runTool(bin: string, args: string[], { ms, silenceMs, onOutput }: ToolOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', stopped = '';
    const stop = (why: string) => { stopped ||= why; p.kill('SIGKILL'); };
    const deadline = setTimeout(() => stop('took too long'), ms);
    let silence: NodeJS.Timeout | undefined;
    const heard = () => { if (silenceMs) { clearTimeout(silence); silence = setTimeout(() => stop('stopped making progress'), silenceMs); } };
    heard();
    p.stdout.on('data', (c: Buffer) => {
      heard();
      if (onOutput) return onOutput(c.toString());
      out += c.toString();
      if (out.length > MEDIA.outputBytes) { out = ''; stop('printed too much'); }
    });
    p.stderr.on('data', (c: Buffer) => { err = (err + c.toString()).slice(-2000); });
    const end = () => { clearTimeout(deadline); clearTimeout(silence); };
    p.on('error', (e) => { end(); reject(e); });
    p.on('close', (code) => {
      end();
      if (stopped) reject(new Error(`${bin.split('/').pop()} ${stopped}`));
      else if (code !== 0) reject(new Error(`${bin.split('/').pop()} exited ${code}: ${err.trim().split('\n').pop() || ''}`));
      else resolve(out);
    });
  });
}

/** Remembered jobs by key. The oldest finished ones go when there are too many. */
export class JobList<J extends { status: 'working' | 'ready' | 'failed'; endedAt?: number }> {
  private jobs = new Map<string, J>();
  /** The job for `key`, unless it failed long enough ago to be worth another try. */
  get(key: string): J | undefined {
    const j = this.jobs.get(key);
    return j && j.status === 'failed' && Date.now() - (j.endedAt ?? 0) > RETRY_AFTER_MS ? undefined : j;
  }
  set(key: string, job: J) {
    this.jobs.delete(key);
    this.jobs.set(key, job);
    if (this.jobs.size > MEDIA.jobsKept) for (const [k, j] of this.jobs) { if (this.jobs.size <= MEDIA.jobsKept) break; if (j.status !== 'working') this.jobs.delete(k); }
  }
  delete(key: string) { this.jobs.delete(key); }
}
/** A file that couldn't be converted is not tried again on every question. */
const RETRY_AFTER_MS = 10 * 60_000;
