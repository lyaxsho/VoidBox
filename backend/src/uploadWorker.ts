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
 * SECURE_UPLOAD_RATE_MBPS (default 2.5 MB/s) from the start:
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
import { patchGramJsCrypto } from './nativeAesIge.js';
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
}

const { sessionStr, channelId, fileOrPath, filename, fileSize, concurrency } =
  workerData as WorkerInput;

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
  // Only throttle large files (>500 MB) — small files finish before burst credits drain.
  // 3 MB/s on shared-cpu-2x = ~4% CPU, well under the 12.5% sustained baseline.
  const LARGE_FILE_THRESHOLD = 500 * 1024 * 1024;
  const targetMBps = parseFloat(process.env.SECURE_UPLOAD_RATE_MBPS || '3');
  const rateLimiter = fileSize > LARGE_FILE_THRESHOLD ? new RateLimiter(targetMBps) : null;
  if (rateLimiter) {
    console.log(`[worker] Large file (${(fileSize / 1024 / 1024).toFixed(0)} MB) — throttling to ${targetMBps} MB/s`);
  }


  const session = new StringSession(sessionStr);
  const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
    connectionRetries: 5,
    connection: ConnectionTCPObfuscated,
  });
  client.setLogLevel('none' as any);
  await client.connect();

  const crypto = await import('crypto');
  const fs = await import('fs/promises');

  const isLarge = fileSize > 10 * 1024 * 1024;
  const partSize = 512 * 1024; // 512 KB — fewest round-trips
  const partCount = Math.ceil(fileSize / partSize);

  const fileId = bigInt(crypto.randomBytes(8).readBigInt64BE().toString());
  const dcId = (client.session as any).dcId as number;

  // Open connections — 2 is enough, staggered so only 1 encrypts at a time
  const senders: any[] = [];
  for (let i = 0; i < concurrency; i++) {
    const sender = (client as any)._createExportedSender(dcId);
    await (client as any)._connectSender(sender, dcId);
    senders.push(sender);
  }

  const fileHandle = await fs.open(fileOrPath, 'r');
  let uploadedBytes = 0;
  let activeUploads = 0;
  let partIndex = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      async function next() {
        if (partIndex >= partCount) {
          if (activeUploads === 0) resolve();
          return;
        }

        const currentPart = partIndex++;
        const sender = senders[currentPart % concurrency];
        const offset = currentPart * partSize;
        const chunkSize = Math.min(partSize, fileSize - offset);

        activeUploads++;

        try {
          const chunk = Buffer.alloc(chunkSize);
          const { bytesRead } = await fileHandle.read(chunk, 0, chunkSize, offset);
          const actualChunk = bytesRead < chunkSize ? chunk.subarray(0, bytesRead) : chunk;

          // Throttle BEFORE sending — ensures encryption+network fits within
          // the rate budget. The sleep here is what prevents burst exhaustion.
          if (rateLimiter) await rateLimiter.throttle(actualChunk.length);

          let retries = 5;
          while (retries > 0) {
            try {
              await sender.send(
                isLarge
                  ? new Api.upload.SaveBigFilePart({
                      fileId,
                      filePart: currentPart,
                      fileTotalParts: partCount,
                      bytes: actualChunk,
                    })
                  : new Api.upload.SaveFilePart({
                      fileId,
                      filePart: currentPart,
                      bytes: actualChunk,
                    })
              );
              break;
            } catch (err: any) {
              retries--;
              if (retries === 0) throw err;
              await new Promise(r => setTimeout(r, 1500));
            }
          }

          uploadedBytes += actualChunk.length;
          activeUploads--;

          parentPort!.postMessage({ type: 'progress', bytes: Math.min(uploadedBytes, fileSize) });

          next();
        } catch (err) {
          activeUploads--;
          reject(err);
        }
      }

      // Stagger worker starts (350ms apart) so workers don't encrypt simultaneously
      const slots = Math.min(concurrency, partCount);
      for (let w = 0; w < slots; w++) {
        setTimeout(() => next(), w * 350);
      }
    });
  } finally {
    await fileHandle.close().catch(() => {});
    for (const sender of senders) {
      try { await sender.disconnect(); } catch {}
    }
  }

  // Commit to channel
  const inputFile = isLarge
    ? new Api.InputFileBig({ id: fileId, parts: partCount, name: filename })
    : new Api.InputFile({ id: fileId, parts: partCount, name: filename, md5Checksum: '' });

  const peer = new Api.PeerChannel({ channelId: bigInt(channelId) });
  const inputPeer = await client.getInputEntity(peer);

  const result: any = await client.sendFile(inputPeer, {
    file: inputFile,
    forceDocument: true,
  });

  await client.disconnect();

  const messageId = result?.id || result?.message?.id;
  const media = result?.media;
  let fileIdStr = '';
  let fileUniqueId = '';

  if (media?.document) {
    fileIdStr = String(media.document.id);
    fileUniqueId = String(media.document.id);
  } else if (media?.photo) {
    fileIdStr = String(media.photo.id);
    fileUniqueId = String(media.photo.id);
  }

  parentPort!.postMessage({
    type: 'done',
    result: { file_id: fileIdStr, message_id: String(messageId), file_unique_id: fileUniqueId },
  });
}

run().catch(err => {
  parentPort!.postMessage({ type: 'error', message: err?.message || String(err) });
});
