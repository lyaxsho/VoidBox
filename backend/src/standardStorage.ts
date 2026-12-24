import { sendFileToSharedChannel, isStandardStorageConfigured } from './telegramBot.js';
import { standardUploadQueue } from './uploadQueue.js';
import type { TelegramFileInfo } from './types.js';
import fs from 'fs/promises';

/**
 * Telegram Bot API getFile() endpoint only supports files ≤ 20 MB for download.
 * Keep chunks under 19 MB so every chunk can be retrieved via getFile.
 */
export const STANDARD_CHUNK_SIZE = 19 * 1024 * 1024;

/** Chunks of one file in line at the same time. */
const CHUNK_LANES = 6;

/** Total file size limit for standard uploads. */
export const STANDARD_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export function assertStandardAvailable() {
  if (!isStandardStorageConfigured()) {
    throw new Error(
      'Standard uploads are unavailable. Configure TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID.'
    );
  }
}

/** Upload a single file (must be < STANDARD_CHUNK_SIZE) via the shared bot queue. */
export async function uploadViaStandardQueue(
  fileOrPath: Buffer | string,
  filename: string,
  mimetype: string,
  caption?: string,
): Promise<TelegramFileInfo> {
  assertStandardAvailable();
  const buffer = typeof fileOrPath === 'string'
    ? await fs.readFile(fileOrPath)
    : fileOrPath;
  return standardUploadQueue.enqueue(() =>
    sendFileToSharedChannel(buffer, filename, mimetype, 3, caption)
  );
}

/**
 * Upload a large file in STANDARD_CHUNK_SIZE pieces via the bot queue.
 * A few chunks are in line at a time; standardUploadQueue limits how many are really sent at once.
 * Calls onChunk after each chunk is successfully stored in Telegram.
 */
export async function uploadChunkedViaQueue(
  fileOrPath: Buffer | string,
  filename: string,
  fileSize: number,
  onChunk: (chunkIndex: number, totalChunks: number, tgInfo: TelegramFileInfo) => Promise<void>,
  /** Chunks already stored (a resumed push): not sent again. */
  skip: Set<number> = new Set(),
  /** Caption for each chunk (self-describing message, see uploadIntegrity.buildCaption). */
  captionFor?: (chunkIndex: number) => string,
): Promise<void> {
  assertStandardAvailable();
  const isPath = typeof fileOrPath === 'string';
  const size = isPath ? fileSize : fileOrPath.length;
  const totalChunks = Math.ceil(size / STANDARD_CHUNK_SIZE);

  let fileHandle: any = null;
  if (isPath) {
    fileHandle = await fs.open(fileOrPath, 'r');
  }

  try {
    let aborted = false; // one chunk failed: chunks still queued don't start
    const left = Array.from({ length: totalChunks }, (_, i) => i).filter((i) => !skip.has(i));
    const send = (chunkIndex: number) => {
      const start = chunkIndex * STANDARD_CHUNK_SIZE;
      const chunkSize = Math.min(STANDARD_CHUNK_SIZE, size - start);

      return standardUploadQueue.enqueue(async () => {
          if (aborted) throw new Error('aborted');
          let chunk: Buffer;
          if (fileHandle) {
            chunk = Buffer.alloc(chunkSize);
            const { bytesRead } = await fileHandle.read(chunk, 0, chunkSize, start);
            if (bytesRead !== chunkSize) {
              chunk = chunk.subarray(0, bytesRead);
            }
          } else {
            chunk = (fileOrPath as Buffer).subarray(start, start + chunkSize);
          }

          const chunkFilename = `chunk_${chunkIndex}_${filename}`;
          const tgInfo = await sendFileToSharedChannel(chunk, chunkFilename, 'application/octet-stream', 3, captionFor?.(chunkIndex));
          await onChunk(chunkIndex, totalChunks, tgInfo);
        }).catch((err) => { aborted = true; throw err; });
    };
    const lane = async () => { while (!aborted && left.length) await send(left.shift()!); };

    // Let every chunk settle before failing: a chunk still in flight must not land after a retry started.
    const settled = await Promise.allSettled(Array.from({ length: CHUNK_LANES }, lane));
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected' && (r.reason as any)?.message !== 'aborted')
      ?? settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  } finally {
    if (fileHandle) {
      await fileHandle.close();
    }
  }
}

export { standardUploadQueue };
