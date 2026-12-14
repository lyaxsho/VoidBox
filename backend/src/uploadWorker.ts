/**
 * uploadWorker.ts — runs in a dedicated Node.js Worker Thread.
 *
 * All MTProto AES-IGE encryption runs here on its own OS thread,
 * leaving the main Express thread free to serve health checks and
 * CORS upload-progress polls without starvation.
 *
 * THROTTLE STRATEGY (the real fix for shared-CPU burst exhaustion)
 * ─────────────────────────────────────────────────────────────────
 * On Fly.io shared-cpu, you have a burst credit budget. When it drains
 * (after ~400 MB at full speed), the hypervisor steals CPU and you drop
 * to 1.5 MB/s for the rest of the file.
 *
 * Instead of bursting then throttling, we pace ourselves at exactly
 * SECURE_UPLOAD_RATE_MBPS (off unless set > 0) from the start:
 *
 *   - Pure-JS AES-IGE on Fly shared-cpu: ~80 MB/s at full burst
 *   - 2.5 MB/s = ~3% CPU usage → well under 12.5% sustained baseline
 *   - Burst credits NEVER drain → no steal time for the entire upload
 *   - 1.4 GB at 2.5 MB/s = ~9.5 minutes, consistent speed throughout
 *
 * This is better than 6 MB/s for 400 MB then 1.5 MB/s for 1 GB.
 *
 * Messages to parent:
 *   { type: 'progress', bytes: number }
 *   { type: 'done',     result: TelegramFileInfo }
 *   { type: 'error',    message: string }
 */

import { parentPort, workerData } from 'worker_threads';
import './env.js';
import './logRedact.js'; // the worker has its own console: scrub it too
import { patchGramJsCrypto } from './wasmIge.js';
patchGramJsCrypto();

import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { ConnectionTCPObfuscated } from 'telegram/network/connection/index.js';
import bigInt from 'big-integer';

interface WorkerInput {
  sessionStr: string;
  channelId: number;
  fileOrPath: string;
  filename: string;
  mimetype: string;
  fileSize: number;
  concurrency: number;
  /** Byte ranges of the temp file, each stored as its own Telegram file. Default: whole file. */
  parts?: { offset: number; size: number }[];
}

const { sessionStr, channelId, fileOrPath, filename, fileSize, concurrency, parts: partList } =
  workerData as WorkerInput;

/** Parts in flight on each connection (SECURE_UPLOAD_INFLIGHT, default 2). */
const inflight = Math.max(1, parseInt(process.env.SECURE_UPLOAD_INFLIGHT || '2', 10) || 2);

const TG_API_ID = parseInt(process.env.TG_API_ID || '0', 10);
const TG_API_HASH = process.env.TG_API_HASH || '';

/**
 * Token-bucket rate limiter.
 * Tracks how many bytes we've sent vs. how many we *should* have sent
 * by now at the target rate. If we're ahead, we sleep the difference.
 */
class RateLimiter {
  private targetBytesPerMs: number;
  private startMs: number;
  private bytesSent = 0;

  constructor(targetMBps: number) {
    this.targetBytesPerMs = (targetMBps * 1024 * 1024) / 1000;
    this.startMs = Date.now();
  }

  async throttle(justSentBytes: number): Promise<void> {
    this.bytesSent += justSentBytes;
    const elapsedMs = Date.now() - this.startMs;
    const expectedMs = this.bytesSent / this.targetBytesPerMs;
    const sleepMs = Math.floor(expectedMs - elapsedMs);
    if (sleepMs > 1) {
      await new Promise(r => setTimeout(r, sleepMs));
    }
  }
}

async function run() {
  const LARGE_FILE_THRESHOLD = 500 * 1024 * 1024;
  // Off by default (WASM AES-IGE is cheap); set SECURE_UPLOAD_RATE_MBPS > 0 to cap large uploads.
  const targetMBps = parseFloat(process.env.SECURE_UPLOAD_RATE_MBPS || '0');
  const rateLimiter = targetMBps > 0 && fileSize > LARGE_FILE_THRESHOLD ? new RateLimiter(targetMBps) : null;

  const session = new StringSession(sessionStr);
  const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
    connectionRetries: 5,
    connection: ConnectionTCPObfuscated,
  });
  client.setLogLevel('none' as any);
  await client.connect();

  const crypto = await import('crypto');
  const fs = await import('fs/promises');
  const dcId = (client.session as any).dcId as number;

  // Channel peer: user sessions know it; a bot may need GetChannels with access hash 0.
  let inputPeer: any;
  try {
    inputPeer = await client.getInputEntity(new Api.PeerChannel({ channelId: bigInt(channelId) }));
  } catch {
    const got: any = await client.invoke(new Api.channels.GetChannels({
      id: [new Api.InputChannel({ channelId: bigInt(channelId), accessHash: bigInt.zero })],
    }));
    inputPeer = new Api.InputPeerChannel({ channelId: got.chats[0].id, accessHash: got.chats[0].accessHash });
  }

  // Open the connections in parallel (each is a full handshake, ~0.3-1 s).
  const senders: any[] = await Promise.all(Array.from({ length: concurrency }, async () => {
    const sender = (client as any)._createExportedSender(dcId);
    await (client as any)._connectSender(sender, dcId);
    return sender;
  }));

  const ranges = partList?.length ? partList : [{ offset: 0, size: fileSize }];
  const fileHandle = await fs.open(fileOrPath, 'r');
  let uploadedBytes = 0;
  const results: { file_id: string; message_id: string; file_unique_id: string; size: number }[] = [];

  /** Upload one byte range of the temp file as one Telegram document. */
  async function uploadRange(base: number, rangeSize: number, name: string) {
    const isLarge = rangeSize > 10 * 1024 * 1024;
    const partSize = 512 * 1024; // 512 KB: fewest round-trips
    const partCount = Math.ceil(rangeSize / partSize);
    const fileId = bigInt(crypto.randomBytes(8).readBigInt64BE().toString());
    let activeUploads = 0;
    let partIndex = 0;
    let failed = false;

    await new Promise<void>((resolve, reject) => {
      async function next() {
        if (failed) return;
        if (partIndex >= partCount) {
          if (activeUploads === 0) resolve();
          return;
        }
        const currentPart = partIndex++;
        const sender = senders[currentPart % senders.length];
        const offset = currentPart * partSize;
        const chunkSize = Math.min(partSize, rangeSize - offset);
        activeUploads++;
        try {
          const chunk = Buffer.alloc(chunkSize);
          const { bytesRead } = await fileHandle.read(chunk, 0, chunkSize, base + offset);
          const actualChunk = bytesRead < chunkSize ? chunk.subarray(0, bytesRead) : chunk;
          if (rateLimiter) await rateLimiter.throttle(actualChunk.length);
          let retries = 5;
          while (retries > 0) {
            try {
              await sender.send(
                isLarge
                  ? new Api.upload.SaveBigFilePart({ fileId, filePart: currentPart, fileTotalParts: partCount, bytes: actualChunk })
                  : new Api.upload.SaveFilePart({ fileId, filePart: currentPart, bytes: actualChunk })
              );
              break;
            } catch (err: any) {
              retries--;
              if (retries === 0) throw err;
              // Honour FLOOD_WAIT_X instead of retrying blindly.
              const secs = typeof err?.seconds === 'number' ? err.seconds : Number(/FLOOD_WAIT_(\d+)/.exec(err?.message || '')?.[1]);
              await new Promise(r => setTimeout(r, Number.isFinite(secs) && secs > 0 ? Math.min(secs, 60) * 1000 : 1500));
            }
          }
          uploadedBytes += actualChunk.length;
          activeUploads--;
          parentPort!.postMessage({ type: 'progress', bytes: Math.min(uploadedBytes, fileSize) });
          next();
        } catch (err) {
          activeUploads--;
          failed = true;
          reject(err);
        }
      }
      // inflight parts per connection: MTProto pipelines requests on one TCP connection, so a
      // connection keeps sending while earlier parts wait for their ack. Starts are staggered a
      // little so the first encryptions don't all land at once.
      const slots = Math.min(concurrency * inflight, partCount);
      for (let w = 0; w < slots; w++) setTimeout(() => next(), w * 50);
    });

    const inputFile = isLarge
      ? new Api.InputFileBig({ id: fileId, parts: partCount, name })
      : new Api.InputFile({ id: fileId, parts: partCount, name, md5Checksum: '' });
    const result: any = await client.sendFile(inputPeer, { file: inputFile, forceDocument: true });
    const media = result?.media;
    const docId = media?.document ? String(media.document.id) : media?.photo ? String(media.photo.id) : '';
    return { file_id: docId, message_id: String(result?.id || result?.message?.id), file_unique_id: docId, size: rangeSize };
  }

  try {
    for (let i = 0; i < ranges.length; i++) {
      const name = ranges.length === 1 ? filename : `${filename}.part${String(i + 1).padStart(3, '0')}`;
      results.push(await uploadRange(ranges[i].offset, ranges[i].size, name));
    }
  } finally {
    await fileHandle.close().catch(() => {});
    for (const sender of senders) {
      try { await sender.disconnect(); } catch {}
    }
  }
  await client.disconnect();

  parentPort!.postMessage({ type: 'done', result: results[0], parts: results });
}

run().catch(err => {
  parentPort!.postMessage({ type: 'error', message: err?.message || String(err) });
});
