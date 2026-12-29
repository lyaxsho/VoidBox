/**
 * secureUpload.ts
 *
 * Spawns the GramJS upload in a dedicated Worker Thread so the heavy
 * AES-IGE cryptography runs on a separate OS thread, completely off the
 * main event loop. The main thread stays idle to serve health checks
 * and CORS upload-progress polls without starvation or CPU steal.
 */
import { Worker } from 'worker_threads';
import { fileURLToPath } from 'url';
import path from 'path';
import { TelegramFileInfo } from './types.js';
import { setUploadProgressBytes } from './uploadProgressStore.js';
import { UPLOADS } from './limits.js';
import { sendParts } from './partSender.js';
import type { TelegramClient } from 'telegram';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface SecureUploadOptions {
  sessionStr: string;
  channelId: number;
  accessHash?: string;
  /** Absolute path to the temp file on disk (from express-fileupload useTempFiles). */
  filePath: string;
  filename: string;
  mimetype: string;
  fileSize: number;
  uploadId?: string;
  concurrency?: number;
  /** Byte ranges stored as separate Telegram files (multi-part). Default: the whole file.
   *  `index` is the part's place in the full plan (a resumed push sends only the missing parts). */
  parts?: { index?: number; offset: number; size: number; caption?: string; name?: string; sha256?: string }[];
  /** Unique id of the upload (drop slug): seeds Telegram random_id + caption lookups. */
  job?: string;
  totalParts?: number;
  /** Adopt parts of this job already in the channel (sent before a restart) instead of resending. */
  reconcile?: boolean;
  /** Bytes already stored by earlier runs (progress starts there). */
  baseBytes?: number;
  /** A client that is already connected as this login. Small files go over it, without a thread and new connections. */
  openClient?: () => Promise<TelegramClient>;
  /** Called as soon as each part is stored, so the caller can record it before the next one. */
  onPart?: (index: number, info: StoredPartInfo, reconciled: boolean) => Promise<void> | void;
}

export type StoredPartInfo = TelegramFileInfo & { size: number };

/** Split a file into parts no larger than maxPart (each becomes one Telegram file). */
export function splitParts(size: number, maxPart: number): { offset: number; size: number }[] {
  const out: { offset: number; size: number }[] = [];
  for (let offset = 0; offset < size; offset += maxPart) out.push({ offset, size: Math.min(maxPart, size - offset) });
  return out.length ? out : [{ offset: 0, size: 0 }];
}

/** Upload every part; resolves with one entry per part, in order. */
export async function uploadPartsInWorker(opts: SecureUploadOptions): Promise<StoredPartInfo[]> {
  // A retry gets its own connections, in case the open one is the problem.
  if (opts.openClient && !opts.reconcile && opts.fileSize <= SMALL_FILE) return sendOverOpen(opts, opts.openClient);
  return runWorker(opts);
}

/** Little enough to encrypt on the main thread. A thread of its own, with its logins, costs about 2 s first. */
export const SMALL_FILE = 4 * 1024 * 1024;

async function sendOverOpen(opts: SecureUploadOptions, openClient: () => Promise<TelegramClient>): Promise<StoredPartInfo[]> {
  let timer: NodeJS.Timeout | undefined, over = false;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('TIMEOUT: the upload stopped making progress')), UPLOADS.smallMs);
  });
  let recorded: Promise<void> = Promise.resolve();
  const send = async () => {
    const client = await openClient();
    if (over) throw new Error('TIMEOUT');
    const done = await sendParts(client, [{ send: (request) => client.invoke(request) }], { ...opts, fileOrPath: opts.filePath }, (msg) => {
      if (over) return; // a retry has taken over
      if (msg.type === 'progress' && opts.uploadId) setUploadProgressBytes(opts.uploadId, (opts.baseBytes ?? 0) + msg.bytes);
      if (msg.type === 'part' && opts.onPart) {
        recorded = recorded.then(() => opts.onPart!(msg.index, msg.info, false));
        recorded.catch(() => {}); // awaited below
      }
    });
    await recorded;
    return done;
  };
  try {
    return await Promise.race([send(), late]);
  } catch (err: any) {
    // The same error a worker reports.
    throw Object.assign(new Error(err?.errorMessage || err?.message || String(err)), err?.code && { code: err.code });
  } finally { over = true; clearTimeout(timer); }
}

export async function secureUploadInWorker(opts: SecureUploadOptions): Promise<TelegramFileInfo> {
  const parts = await runWorker(opts);
  return parts[0];
}

function runWorker(opts: SecureUploadOptions): Promise<StoredPartInfo[]> {
  // 4 connections x SECURE_UPLOAD_INFLIGHT (2) parts each = 8 parts of 512 KB in flight.
  // The old 2 x 1 left the link idle for most of every round trip to Telegram.
  // A small file doesn't fill them: each one opened for nothing is a handshake it waits for.
  const toSend = opts.parts?.reduce((n, p) => n + p.size, 0) ?? opts.fileSize;
  const concurrency = opts.concurrency
    ?? Math.min(Math.max(1, Math.ceil(toSend / (2 * 1024 * 1024))), Math.max(1, parseInt(process.env.SECURE_UPLOAD_CONCURRENCY || '4', 10) || 4));

  return new Promise<StoredPartInfo[]>((resolve, reject) => {
    const workerPath = path.join(__dirname, 'uploadWorker.js');

    const worker = new Worker(workerPath, {
      // Pass all process env vars so the worker can read TG_API_ID, TG_API_HASH etc.
      env: process.env as Record<string, string>,
      workerData: {
        sessionStr: opts.sessionStr,
        channelId: opts.channelId,
        accessHash: opts.accessHash,
        fileOrPath: opts.filePath,
        filename: opts.filename,
        mimetype: opts.mimetype,
        fileSize: opts.fileSize,
        concurrency,
        parts: opts.parts,
        job: opts.job,
        totalParts: opts.totalParts,
        reconcile: opts.reconcile,
      },
    });

    // Part records are written in order; 'done' waits for the last one.
    let recorded: Promise<void> = Promise.resolve();
    let recordError: unknown = null;
    // Always end the thread once it answered (a GramJS client left open would keep it alive).
    const end = () => { clearTimeout(silence); worker.terminate().catch(() => {}); };
    // Telegram can ask for minutes of patience, but a worker that says nothing at all is stuck: end it, or it
    // keeps one of the few places for good. The push tries again from the last stored part.
    let silence: NodeJS.Timeout | undefined;
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => { recorded.finally(() => reject(new Error('TIMEOUT: the upload stopped making progress'))); end(); }, UPLOADS.workerSilenceMs);
    };
    heard();
    worker.on('message', (msg: any) => {
      heard();
      if (msg.type === 'progress') {
        if (opts.uploadId) {
          setUploadProgressBytes(opts.uploadId, (opts.baseBytes ?? 0) + msg.bytes);
        }
      } else if (msg.type === 'log') {
        console.log(`[upload-worker] ${opts.job ?? ''} ${msg.message}`);
      } else if (msg.type === 'part') {
        if (opts.onPart) {
          recorded = recorded.then(() => opts.onPart!(msg.index, msg.info, !!msg.reconciled)).catch((e) => { recordError = e; });
        }
      } else if (msg.type === 'done') {
        recorded.then(() => recordError ? reject(recordError) : resolve((msg.parts ?? [msg.result]) as StoredPartInfo[])).finally(end);
      } else if (msg.type === 'error') {
        const e: any = new Error(msg.message);
        if (msg.code) e.code = msg.code;
        recorded.finally(() => { reject(e); end(); });
      }
    });

    // 8: records already sent still land before the caller sees the failure.
    worker.on('error', (err) => { clearTimeout(silence); recorded.finally(() => reject(err)); });
    // Also with code 0: after an answer this changes nothing, without one nobody else would say so.
    worker.on('exit', (code) => {
      clearTimeout(silence);
      recorded.finally(() => setImmediate(() => reject(new Error(`Upload worker exited with code ${code}`))));
    });
  });
}
