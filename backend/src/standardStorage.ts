import { sendFileToSharedChannel, isStandardStorageConfigured } from './telegramBot.js';
import { standardUploadQueue } from './uploadQueue.js';
import type { TelegramFileInfo } from './types.js';
import fs from 'fs/promises';

/**
 * Telegram Bot API getFile() endpoint only supports files ≤ 20 MB for download.
 * Keep chunks under 19 MB so every chunk can be retrieved via getFile.
 */
export const STANDARD_CHUNK_SIZE = 19 * 1024 * 1024;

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
  mimetype: string
): Promise<TelegramFileInfo> {
  assertStandardAvailable();
  const buffer = typeof fileOrPath === 'string'
    ? await fs.readFile(fileOrPath)
    : fileOrPath;
  return standardUploadQueue.enqueue(() =>
    sendFileToSharedChannel(buffer, filename, mimetype)
  );
}

/**
 * Upload a large file in STANDARD_CHUNK_SIZE pieces via the bot queue.
 * Chunks are enqueued in parallel, with standardUploadQueue limiting actual concurrency.
 * Calls onChunk after each chunk is successfully stored in Telegram.
 */
export async function uploadChunkedViaQueue(
  fileOrPath: Buffer | string,
  filename: string,
  fileSize: number,
  onChunk: (chunkIndex: number, totalChunks: number, tgInfo: TelegramFileInfo) => Promise<void>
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
    const promises: Promise<void>[] = [];
    for (let i = 0; i < totalChunks; i++) {
      const chunkIndex = i;
      const start = chunkIndex * STANDARD_CHUNK_SIZE;
      const chunkSize = Math.min(STANDARD_CHUNK_SIZE, size - start);

      promises.push(
        standardUploadQueue.enqueue(async () => {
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
          const tgInfo = await sendFileToSharedChannel(chunk, chunkFilename, 'application/octet-stream');
          await onChunk(chunkIndex, totalChunks, tgInfo);
        })
      );
    }

    // Wait for all chunks to upload
    await Promise.all(promises);
  } finally {
    if (fileHandle) {
      await fileHandle.close();
    }
  }
}

export { standardUploadQueue };
