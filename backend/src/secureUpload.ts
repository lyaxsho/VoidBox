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
  /** Absolute path to the temp file on disk (from express-fileupload useTempFiles). */
  filePath: string;
  filename: string;
  mimetype: string;
  fileSize: number;
  uploadId?: string;
  concurrency?: number;
  /** Byte ranges stored as separate Telegram files (multi-part). Default: the whole file. */
  parts?: { offset: number; size: number }[];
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
        fileOrPath: opts.filePath,
        filename: opts.filename,
        mimetype: opts.mimetype,
        fileSize: opts.fileSize,
        concurrency,
        parts: opts.parts,
      },
    });

    worker.on('message', (msg: any) => {
      if (msg.type === 'progress') {
        if (opts.uploadId) {
          setUploadProgressBytes(opts.uploadId, msg.bytes);
        }
      } else if (msg.type === 'done') {
        resolve((msg.parts ?? [msg.result]) as StoredPartInfo[]);
      } else if (msg.type === 'error') {
        reject(new Error(msg.message));
      }
    });

    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`Upload worker exited with code ${code}`));
      }
    });
  });
}
