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
  parts?: { index?: number; offset: number; size: number; caption?: string; name?: string }[];
  /** Unique id of the upload (drop slug): seeds Telegram random_id + caption lookups. */
  job?: string;
  totalParts?: number;
  /** Adopt parts of this job already in the channel (sent before a restart) instead of resending. */
  reconcile?: boolean;
  /** Bytes already stored by earlier runs (progress starts there). */
  baseBytes?: number;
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
  return runWorker(opts);
}

export async function secureUploadInWorker(opts: SecureUploadOptions): Promise<TelegramFileInfo> {
  const parts = await runWorker(opts);
  return parts[0];
}

function runWorker(opts: SecureUploadOptions): Promise<StoredPartInfo[]> {
  // 4 connections x SECURE_UPLOAD_INFLIGHT (2) parts each = 8 parts of 512 KB in flight.
  // The old 2 x 1 left the link idle for most of every round trip to Telegram.
  const concurrency = opts.concurrency
    ?? Math.max(1, parseInt(process.env.SECURE_UPLOAD_CONCURRENCY || '4', 10) || 4);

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
    const end = () => { worker.terminate().catch(() => {}); };
    worker.on('message', (msg: any) => {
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
    worker.on('error', (err) => { recorded.finally(() => reject(err)); });
    worker.on('exit', (code) => {
      if (code !== 0) {
        recorded.finally(() => reject(new Error(`Upload worker exited with code ${code}`)));
      }
    });
  });
}
