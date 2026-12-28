import { TelegramClient, Api, utils } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { ConnectionTCPObfuscated } from 'telegram/network/connection/index.js';
import type { Response } from 'express';
import { TelegramFileInfo } from './types.js';
import bigInt from 'big-integer';
import { setUploadProgressBytes } from './uploadProgressStore.js';
import { BLOCK, forgetMessages, keepBlock, readBlock, storedKey } from './blockCache.js';


const TG_API_ID = parseInt(process.env.TG_API_ID || '0', 10);
const TG_API_HASH = process.env.TG_API_HASH || '';

const STREAM_CHUNK_SIZE = 512 * 1024;

export interface ByteRange {
  start: number;
  end: number;
}

export interface StreamFileOptions {
  fileSize: number;
  mimetype: string;
  filename: string;
  inline?: boolean;
  range?: ByteRange | null;
  /** Write only the bytes (no headers, no end): used to stream one part of a multi-part file. */
  partial?: boolean;
  /** Read from this server's own copy where it has one, and keep what comes from Telegram (blockCache.ts). */
  cache?: boolean;
}

// Create a GramJS client from a session string
export function createClient(sessionStr: string): TelegramClient {
  const session = new StringSession(sessionStr);
  const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
    connectionRetries: 3,
    connection: ConnectionTCPObfuscated,
  });
  client.setLogLevel('none' as any);
  (client as any)._errorHandler = async (err: any) => {
    const msg: string = err?.message || String(err);
    if (msg.includes('TIMEOUT')) return;
    console.error('[Telegram]', msg);
  };
  return client;
}

export function parseRangeHeader(
  header: string | undefined,
  fileSize: number
): ByteRange | null {
  if (!header?.startsWith('bytes=')) return null;
  const rangeSpec = header.replace(/^bytes=/, '').split(',')[0].trim();
  const [startStr, endStr] = rangeSpec.split('-');

  let start: number;
  let end: number;

  if (startStr === '') {
    const suffixLen = parseInt(endStr, 10);
    if (isNaN(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = parseInt(startStr, 10);
    end = endStr ? parseInt(endStr, 10) : fileSize - 1;
  }

  if (isNaN(start) || isNaN(end) || start < 0 || start > end || start >= fileSize) {
    return null;
  }
  end = Math.min(end, fileSize - 1);
  return { start, end };
}

const peerCache = new WeakMap<TelegramClient, Map<number, Api.TypeInputPeer>>();

/**
 * Input peer for a channel. A user session usually has it cached; a bot logged in over MTProto
 * often does not, but bots may look up channels they administer with access hash 0.
 */
export async function inputChannelPeer(client: TelegramClient, channelId: number): Promise<Api.TypeInputPeer> {
  let cache = peerCache.get(client);
  if (!cache) { cache = new Map(); peerCache.set(client, cache); }
  const hit = cache.get(channelId);
  if (hit) return hit;
  let peer: Api.TypeInputPeer;
  try {
    peer = await client.getInputEntity(new Api.PeerChannel({ channelId: bigInt(channelId) }));
  } catch {
    const got: any = await client.invoke(new Api.channels.GetChannels({
      id: [new Api.InputChannel({ channelId: bigInt(channelId), accessHash: bigInt.zero })],
    }));
    const ch = got.chats[0];
    peer = new Api.InputPeerChannel({ channelId: ch.id, accessHash: ch.accessHash });
  }
  cache.set(channelId, peer);
  return peer;
}

export async function getChannelMessage(
  client: TelegramClient,
  channelId: number,
  messageId: number
): Promise<Api.Message> {
  const inputPeer = await inputChannelPeer(client, channelId);

  const result = await client.invoke(
    new Api.channels.GetMessages({
      channel: inputPeer as any,
      id: [new Api.InputMessageID({ id: messageId })],
    })
  );

  const messages = (result as any).messages;
  if (!messages?.length) {
    throw new Error('Message not found');
  }

  const message = messages[0];
  if (!message.media) {
    throw new Error('Message has no media');
  }

  return message;
}

// Create VoidBox Drive channel for a user
export async function createDriveChannel(client: TelegramClient): Promise<Api.Channel> {
  const result = await client.invoke(
    new Api.channels.CreateChannel({
      title: 'VoidBox Drive',
      about: 'Personal cloud storage powered by VoidBox',
      megagroup: false,
    })
  );

  const updates = result as any;
  const channel = updates.chats?.[0];
  if (!channel?.id) {
    throw new Error('Failed to create channel');
  }

  return channel;
}

/** The account is in this channel and may post files there. */
export function canStoreIn(chat: unknown): chat is Api.Channel {
  return chat instanceof Api.Channel && !chat.left && Boolean(chat.creator || chat.adminRights?.postMessages);
}

/**
 * The user's storage channel among the chats they are in: the saved one whatever it is called now, else
 * one titled "VoidBox Drive" that they created (never someone else's channel with that name).
 */
export async function findDriveChannel(client: TelegramClient, savedId?: number): Promise<Api.Channel | undefined> {
  const usable = (await client.getDialogs({})).map((d) => d.entity).filter(canStoreIn);
  return usable.find((c) => Number(c.id) === savedId)
    ?? usable.find((c) => c.creator && c.title === 'VoidBox Drive');
}


// Helper function to upload file parts in parallel using multiple MTProto connections
export async function uploadFileInParallel(
  client: TelegramClient,
  fileOrPath: Buffer | string,
  filename: string,
  fileSize: number,
  workersCount = 8,
  progressCallback?: (progress: number) => void
): Promise<Api.InputFile | Api.InputFileBig> {
  const isPath = typeof fileOrPath === 'string';
  const size = fileSize;

  const crypto = await import('crypto');
  const fileId = bigInt(crypto.randomBytes(8).readBigInt64BE().toString());

  const isLarge = size > 10 * 1024 * 1024; // 10MB threshold

  // Determine appropriate part size (KB)
  const partSizeKB = size < 104857600 ? 128 : size < 786432000 ? 256 : 512;
  const partSize = partSizeKB * 1024;
  const partCount = Math.floor((size + partSize - 1) / partSize);

  // Acquire / connect separate parallel senders
  const dcId = client.session.dcId;
  const senders: any[] = [];
  let fileHandle: any = null;

  try {
    for (let i = 0; i < workersCount; i++) {
      const sender = (client as any)._createExportedSender(dcId);
      await (client as any)._connectSender(sender, dcId);
      senders.push(sender);
    }

    const fs = await import('fs/promises');
    let buffer: Buffer | null = null;

    if (isPath) {
      fileHandle = await fs.open(fileOrPath as string, 'r');
    } else {
      buffer = fileOrPath as Buffer;
    }

    let progress = 0;
    let activeUploads = 0;
    let partIndex = 0;

    let settled = false;
    await new Promise<void>((resolve, reject) => {
      const safeResolve = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const safeReject = (err: any) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      async function next() {
        if (settled) return;
        if (partIndex >= partCount) {
          if (activeUploads === 0) safeResolve();
          return;
        }

        const currentPart = partIndex++;
        const sender = senders[currentPart % workersCount];
        const start = currentPart * partSize;
        const end = Math.min(start + partSize, size);
        const chunkSize = end - start;

        activeUploads++;

        try {
          let chunk: Buffer;
          if (fileHandle) {
            chunk = Buffer.alloc(chunkSize);
            const { bytesRead } = await fileHandle.read(chunk, 0, chunkSize, start);
            if (bytesRead !== chunkSize) {
              chunk = chunk.subarray(0, bytesRead);
            }
          } else {
            chunk = buffer!.subarray(start, end);
          }

          let retries = 5;
          while (retries > 0) {
            try {
              await sender.send(
                isLarge
                  ? new Api.upload.SaveBigFilePart({
                      fileId,
                      filePart: currentPart,
                      fileTotalParts: partCount,
                      bytes: chunk,
                    })
                  : new Api.upload.SaveFilePart({
                      fileId,
                      filePart: currentPart,
                      bytes: chunk,
                    })
              );
              break;
            } catch (err: any) {
              retries--;
              if (retries === 0) throw err;
              await new Promise(r => setTimeout(r, 1000));
            }
          }

          activeUploads--;
          progress++;
          if (progressCallback) {
            progressCallback(progress / partCount);
          }

          next();
        } catch (err) {
          activeUploads--;
          safeReject(err);
        }
      }

      // Stagger worker starts to spread CPU encryption load over time
      const initialWorkers = Math.min(workersCount, partCount);
      for (let w = 0; w < initialWorkers; w++) {
        setTimeout(() => next(), w * 350);
      }
    });
  } finally {
    if (fileHandle) {
      try {
        await fileHandle.close();
      } catch {
        /* ignore */
      }
    }
    // Clean up parallel senders
    for (const sender of senders) {
      try {
        await sender.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  return isLarge
    ? new Api.InputFileBig({
        id: fileId,
        parts: partCount,
        name: filename,
      })
    : new Api.InputFile({
        id: fileId,
        parts: partCount,
        name: filename,
        md5Checksum: '',
      });
}

// Upload a file to the user's channel using parallel senders
export async function sendFileToChannel(
  client: TelegramClient,
  channelId: number,
  fileOrPath: Buffer | string,
  filename: string,
  mimetype: string,
  fileSize?: number,
  uploadId?: string,
): Promise<TelegramFileInfo> {
  const peer = new Api.PeerChannel({ channelId: bigInt(channelId) });
  const inputPeer = await client.getInputEntity(peer);

  const isPath = typeof fileOrPath === 'string';
  let size: number;
  if (isPath) {
    if (fileSize !== undefined) {
      size = fileSize;
    } else {
      const { stat } = await import('fs/promises');
      const stats = await stat(fileOrPath);
      size = stats.size;
    }
  } else {
    size = fileOrPath.length;
  }

  let result: any;
  const secureConcurrency = process.env.SECURE_UPLOAD_CONCURRENCY
    ? parseInt(process.env.SECURE_UPLOAD_CONCURRENCY, 10)
    : 4; // Default to 4 connections to prevent CPU/event-loop starvation
  const inputFile = await uploadFileInParallel(
    client,
    fileOrPath,
    filename,
    size,
    secureConcurrency,
    (progress: number) => {
      if (uploadId) {
        setUploadProgressBytes(uploadId, Math.floor(progress * size));
      }
    }
  );

  result = await client.sendFile(inputPeer, {
    file: inputFile,
    forceDocument: true,
  });

  const messageId = result?.id || result?.message?.id;
  const media = result?.media;
  let fileId = '';
  let fileUniqueId = '';

  if (media?.photo) {
    fileId = String(media.photo.id);
    fileUniqueId = String(media.photo.id);
  } else if (media?.document) {
    fileId = String(media.document.id);
    fileUniqueId = String(media.document.id);
  }

  return {
    file_id: fileId,
    message_id: String(messageId),
    file_unique_id: fileUniqueId,
  };
}

function getDcId(media: any): number | undefined {
  if (!media) return undefined;
  if (media.document && typeof media.document.dcId === 'number') {
    return media.document.dcId;
  }
  if (media.photo && typeof media.photo.dcId === 'number') {
    return media.photo.dcId;
  }
  if (typeof media.dcId === 'number') {
    return media.dcId;
  }
  return undefined;
}

class RateLimiter {
  private targetBytesPerMs: number;
  private startMs: number;
  private bytesProcessed = 0;

  constructor(targetMBps: number) {
    this.targetBytesPerMs = (targetMBps * 1024 * 1024) / 1000;
    this.startMs = Date.now();
  }

  async throttle(bytes: number): Promise<void> {
    this.bytesProcessed += bytes;
    const elapsedMs = Date.now() - this.startMs;
    const expectedMs = this.bytesProcessed / this.targetBytesPerMs;
    const sleepMs = Math.floor(expectedMs - elapsedMs);
    if (sleepMs > 1) {
      await new Promise(r => setTimeout(r, sleepMs));
    }
  }
}

// ── Reused download connections ────────────────────────────────────────────────
// Opening senders costs ~0.25-1 s, and a video player sends a Range request per buffer/seek, so
// senders are pooled per client + DC and closed after a quiet minute.
interface SenderPool { opened: Promise<any>[]; users: number; dropped?: boolean; timer?: ReturnType<typeof setTimeout> }
const senderPools = new WeakMap<TelegramClient, Map<number, SenderPool>>();
const POOL_IDLE_MS = 60_000;

const GETFILE_TIMEOUT = 'GETFILE_TIMEOUT';
const GETFILE_TIMEOUT_MS = 20_000;
/** An answer this small normally takes well under a second: after this long the connection is taken for dead. */
const SMALL_ANSWER = 1024 * 1024;
const SMALL_TIMEOUT_MS = 5_000;
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(GETFILE_TIMEOUT)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** Opens only as many connections as asked for (one after another), so a small file waits for one. */
function borrowSenders(client: TelegramClient, dcId: number, count: number) {
  let byDc = senderPools.get(client);
  if (!byDc) { byDc = new Map(); senderPools.set(client, byDc); }
  const p: SenderPool = byDc.get(dcId) ?? { opened: [], users: 0 };
  byDc.set(dcId, p);
  const open = async (after?: Promise<any>) => {
    await after;
    const sender = (client as any)._createExportedSender(dcId);
    await (client as any)._connectSender(sender, dcId);
    return sender;
  };
  while (p.opened.length < count) p.opened.push(open(p.opened.at(-1)));
  p.users++;
  if (p.timer) { clearTimeout(p.timer); p.timer = undefined; }
  // New downloads get fresh connections at once; ones still using these are not cut off.
  const drop = () => { p.dropped = true; if (byDc!.get(dcId) === p) byDc!.delete(dcId); };
  const close = () => { drop(); p.opened.forEach((o) => o.then((x) => x.disconnect()).catch(() => {})); };
  let released = false;
  const release = (broken = false) => {
    if (released) return;
    released = true;
    p.users--;
    if (broken) drop();
    if (p.users > 0) return;
    if (p.dropped) close(); else p.timer = setTimeout(close, POOL_IDLE_MS);
  };
  // Each one can be used as soon as it is open: the first bytes don't wait for the last connection.
  const senders = p.opened.slice(0, count).map((o) => withTimeout(o, GETFILE_TIMEOUT_MS));
  senders.forEach((s) => s.catch(() => {})); // whoever uses it hears of it
  return { senders, release, drop };
}

/** Blocks on their way from Telegram, for everybody who wants the same ones at the same moment. */
const coming = new Map<string, Promise<Buffer | null>>();

/** The lookup is tiny. No answer means the main connection died quietly (GramJS needs up to ~40 s to
 *  notice): reconnect it, which also re-sends whatever was waiting on it, and ask once more. */
async function lookUpMessage(client: TelegramClient, channelId: number, messageId: number) {
  const first = getChannelMessage(client, channelId, messageId);
  try { return await withTimeout(first, SMALL_TIMEOUT_MS); }
  catch (err: any) {
    if (err?.message !== GETFILE_TIMEOUT) throw err;
    console.warn('[download] Telegram did not answer a file lookup: reconnecting');
    (client as any)._sender?.reconnect?.();
    return withTimeout(Promise.race([first, getChannelMessage(client, channelId, messageId)]), GETFILE_TIMEOUT_MS);
  }
}

// Message lookups are cached briefly: every Range request needs the file location.
const messageCache = new WeakMap<TelegramClient, Map<string, { msg: Api.Message; at: number }>>();
const MESSAGE_TTL_MS = 20 * 60_000;
async function cachedChannelMessage(client: TelegramClient, channelId: number, messageId: number, fresh = false) {
  let m = messageCache.get(client);
  if (!m) { m = new Map(); messageCache.set(client, m); }
  const key = `${channelId}:${messageId}`;
  const hit = m.get(key);
  if (!fresh && hit && Date.now() - hit.at < MESSAGE_TTL_MS) return hit.msg;
  const msg = await lookUpMessage(client, channelId, messageId);
  if (m.size > 500) m.clear();
  m.set(key, { msg, at: Date.now() });
  return msg;
}

/** Stream file bytes to an HTTP response (supports Range for video seek). */
export async function streamFileToResponse(
  client: TelegramClient,
  channelId: number,
  messageId: number,
  res: Response,
  options: StreamFileOptions
): Promise<void> {
  const { fileSize, mimetype, filename, inline, range } = options;

  const start = range?.start ?? 0;
  const stored = storedKey(channelId, messageId);
  // Where the bytes are in Telegram: asked first (a missing message must fail before anything is said to the
  // reader), and only when needed at all if the first block is already here.
  type Info = ReturnType<typeof utils.getFileInfo>;
  let info: Promise<Info> | undefined;
  const lookUp = (fresh = false) => info = cachedChannelMessage(client, channelId, messageId, fresh).then((m) => utils.getFileInfo(m.media! as any));
  /** This server's own copy of a block, when it has one. */
  const own = async (block: number) => {
    const b = options.cache ? await readBlock(stored, block) : null;
    return b?.length === Math.min(BLOCK, fileSize - block * BLOCK) ? b : null;
  };
  const kept = await own(Math.floor(start / BLOCK));
  if (!kept) await lookUp();
  const end = range?.end ?? fileSize - 1;
  const contentLength = end - start + 1;

  const disposition = inline ? 'inline' : 'attachment';
  const safeName = filename.replace(/[^\x20-\x7E]/g, '_');

  if (!options.partial) {
    res.setHeader('Content-Type', mimetype || 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);

    if (range) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(contentLength));
    } else {
      res.setHeader('Content-Length', String(fileSize));
    }
  }

  const fileBytesToDownload = contentLength;
  const envConcurrency = process.env.SECURE_DOWNLOAD_CONCURRENCY
    ? parseInt(process.env.SECURE_DOWNLOAD_CONCURRENCY, 10)
    : 4;

  const concurrency = fileBytesToDownload < 1024 * 1024
    ? 1
    : fileBytesToDownload < 10 * 1024 * 1024
      ? 2
      : envConcurrency;

  // 1 MB per request (Telegram's max for upload.getFile; offsets stay 1 MB aligned) halves the
  // round trips of the old 512 KB blocks.
  // SECURE_DOWNLOAD_CHUNK_KB may lower it (must divide 1024: 512, 256, ...), e.g. to compare.
  const CHUNK_SIZE = BLOCK;
  const firstBlock = Math.floor(start / CHUNK_SIZE);
  const lastBlock = Math.floor(end / CHUNK_SIZE);

  const LARGE_FILE_THRESHOLD = 500 * 1024 * 1024;
  // Off by default (WASM AES-IGE is cheap); set SECURE_DOWNLOAD_RATE_MBPS > 0 to cap large downloads.
  const targetMBps = parseFloat(process.env.SECURE_DOWNLOAD_RATE_MBPS || '0');
  const rateLimiter = targetMBps > 0 && fileSize > LARGE_FILE_THRESHOLD ? new RateLimiter(targetMBps) : null;

  let releaseSenders: (broken?: boolean) => void = () => {};
  let dropSenders = () => {};
  const completedChunks = new Map<number, Buffer>();
  let nextBlockToWrite = firstBlock;
  let isWriting = false;
  let aborted = false;
  let downloadError: any = null;
  let bytesSent = 0;

  const onClose = () => {
    aborted = true;
    wakeWindow();
  };
  res.on('close', onClose);

  async function triggerWrite() {
    if (isWriting) return;
    isWriting = true;

    try {
      while (completedChunks.has(nextBlockToWrite) && !aborted) {
        const chunkBytes = completedChunks.get(nextBlockToWrite)!;

        const alignedStart = nextBlockToWrite * CHUNK_SIZE;
        const alignedEnd = (nextBlockToWrite + 1) * CHUNK_SIZE - 1;
        const overlapStart = Math.max(start, alignedStart);
        const overlapEnd = Math.min(end, alignedEnd);

        const sliceStart = overlapStart - alignedStart;
        const length = overlapEnd - overlapStart + 1;

        const actualSliceStart = Math.min(sliceStart, chunkBytes.length);
        const actualSliceEnd = Math.min(sliceStart + length, chunkBytes.length);
        const slice = chunkBytes.subarray(actualSliceStart, actualSliceEnd);

        if (slice.length > 0) {
          const canWriteMore = res.write(slice);
          bytesSent += slice.length;
          if (!canWriteMore && !res.destroyed) {
            // Also wake on 'close': a cancelled request (seek, closed tab) never drains, and waiting
            // here forever kept this download's Telegram connections borrowed for good.
            await new Promise<void>((resolve) => {
              const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
              res.once('drain', done);
              res.once('close', done);
            });
          }
        }

        completedChunks.delete(nextBlockToWrite);
        nextBlockToWrite++;
        wakeWindow();
      }

      if (nextBlockToWrite > lastBlock && !aborted && !options.partial) {
        res.end();
      }
    } catch (err: any) {
      downloadError = err;
      aborted = true;
    } finally {
      isWriting = false;
    }
  }

  const blockIndices: number[] = [];
  for (let i = firstBlock; i <= lastBlock; i++) {
    blockIndices.push(i);
  }
  let nextIndexToDownload = 0;
  // Each connection carries several requests at once (MTProto pipelines them), so the link is never
  // idle waiting for a reply. SECURE_DOWNLOAD_INFLIGHT requests per connection, default 2.
  const inflightPerSender = Math.max(1, parseInt(process.env.SECURE_DOWNLOAD_INFLIGHT || '2', 10) || 2);
  const maxWindowSize = concurrency * inflightPerSender * 2;
  // Workers that ran ahead wait here until the writer catches up (no 50 ms polling).
  let windowWaiters: (() => void)[] = [];
  const wakeWindow = () => { const w = windowWaiters; windowWaiters = []; w.forEach((fn) => fn()); };

  // One silent connection must not fail the download: its requests go on over fresh ones, once.
  let renewed: Promise<Promise<any>[]> | null = null;
  const renew = () => renewed ??= (async () => {
    dropSenders();
    const again = borrowSenders(client, await targetDc(), concurrency), old = releaseSenders;
    releaseSenders = (broken) => { old(true); again.release(broken); };
    return again.senders;
  })();
  const targetDc = async () => (await (info ?? lookUp())).dcId ?? client.session.dcId;
  /** Pooled connections to Telegram, opened once per client and data centre. Only borrowed for bytes that aren't here. */
  let borrowed: Promise<Promise<any>[]> | null = null;
  const borrow = () => borrowed ??= targetDc().then((dc) => {
    const got = borrowSenders(client, dc, concurrency);
    releaseSenders = got.release;
    dropSenders = got.drop;
    return got.senders;
  });

  async function worker(n: number) {
    let sender: any, fresh = false;
    while (nextIndexToDownload < blockIndices.length && !aborted) {
      const blockIdx = blockIndices[nextIndexToDownload++];
      const offset = blockIdx * CHUNK_SIZE;

      // Limit memory buffer sliding window
      while (blockIdx > nextBlockToWrite + maxWindowSize && !aborted) {
        await new Promise<void>((resolve) => { windowWaiters.push(resolve); setTimeout(resolve, 500); });
      }

      if (aborted) break;

      const fromTelegram = async (): Promise<Buffer | null> => {
        let retries = 5;
        let chunkBytes: Buffer | null = null;
        const small = fileSize <= SMALL_ANSWER;
        sender ??= await (await borrow())[n];
        while (retries > 0 && !aborted) {
          try {
            const { location } = await (info ?? lookUp());
            const resObj = await withTimeout(client.invokeWithSender(
              new Api.upload.GetFile({
                location,
                offset: bigInt(offset),
                limit: CHUNK_SIZE,
              }),
              sender
            ), small && !fresh ? SMALL_TIMEOUT_MS : GETFILE_TIMEOUT_MS) as any;
            chunkBytes = resObj.bytes;
            break;
          } catch (err: any) {
            retries--;
            // A silent dead connection (idle TCP dropped by the network) never answers: leave it, and
            // give up only when a fresh one doesn't answer either.
            if (err?.message === GETFILE_TIMEOUT && !fresh && !aborted) {
              sender = await (await renew())[n];
              fresh = true;
              continue;
            }
            if (retries === 0 || err?.message === GETFILE_TIMEOUT) throw err;
            if (/FILE_REFERENCE/.test(err?.message || '')) {
              // Cached message is stale: fetch a fresh file reference.
              await lookUp(true);
              continue;
            }
            await new Promise((r) => setTimeout(r, floodWaitMs(err) ?? 1000));
          }
        }
        return chunkBytes;
      };

      try {
        const id = `${stored}:${blockIdx}`;
        let chunkBytes = blockIdx === firstBlock && kept ? kept : await own(blockIdx);
        // Two readers of one file share what is on its way. If the one who asked left or failed, this one asks too.
        const shared = !chunkBytes ? coming.get(id) : undefined;
        if (shared) chunkBytes = await shared.catch(() => null);
        if (!chunkBytes && !aborted) {
          const asked = fromTelegram();
          if (!coming.has(id)) {
            coming.set(id, asked);
            // Shared until it is on the disk, so nobody asks for it again in between.
            asked.then((b) => (options.cache && b?.length === Math.min(CHUNK_SIZE, fileSize - offset) ? keepBlock(stored, blockIdx, b) : undefined))
              .catch(() => {}).finally(() => coming.delete(id));
          }
          chunkBytes = await asked;
        }

        if (chunkBytes && !aborted) {
          if (rateLimiter) {
            await rateLimiter.throttle(chunkBytes.length);
          }
          completedChunks.set(blockIdx, chunkBytes);
          await triggerWrite();
        }
      } catch (err: any) {
        downloadError = err;
        aborted = true;
        wakeWindow();
        break;
      }
    }
  }

  try {
    // inflightPerSender workers per connection
    await Promise.all(Array.from({ length: concurrency * inflightPerSender }, (_, i) => worker(i % concurrency)));

    if (downloadError) {
      throw downloadError;
    }
  } catch (err: any) {
    if (options.partial) throw err;
    if (!aborted || downloadError) console.warn(`[download] stream failed | msg=${messageId} | sent=${bytesSent}/${contentLength} | ${err?.errorMessage || err?.message || err}`);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to download file.' });
    } else {
      res.destroy();
    }
  } finally {
    res.off('close', onClose);
    // A Telegram error may mean a dead connection: drop the pool so the next request reconnects.
    releaseSenders(!!downloadError);
  }
}

export interface StoredPart { messageId: number; size: number }

/**
 * Stream a file stored as several Telegram messages, in order, honouring an HTTP Range across
 * part boundaries (video seeking works on multi-part files).
 */
export async function streamPartsToResponse(
  client: TelegramClient,
  channelId: number,
  parts: StoredPart[],
  res: Response,
  options: Omit<StreamFileOptions, 'partial'>
): Promise<void> {
  const { fileSize, mimetype, filename, inline, range, cache } = options;
  const start = range?.start ?? 0;
  const end = range?.end ?? fileSize - 1;
  const safeName = filename.replace(/[^\x20-\x7E]/g, '_');
  res.setHeader('Content-Type', mimetype || 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`);
  if (range) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
  }
  res.setHeader('Content-Length', String(end - start + 1));
  try {
    let partStart = 0;
    for (const part of parts) {
      const partEnd = partStart + part.size - 1;
      if (partEnd >= start && partStart <= end && !res.destroyed) {
        await streamFileToResponse(client, channelId, part.messageId, res, {
          fileSize: part.size, mimetype, filename, inline, cache, partial: true,
          range: { start: Math.max(start, partStart) - partStart, end: Math.min(end, partEnd) - partStart },
        });
      }
      partStart += part.size;
      if (partStart > end) break;
    }
    res.end();
  } catch (err: any) {
    if (!res.destroyed) console.warn(`[download] multi-part stream failed | ${err?.errorMessage || err?.message || err}`);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to download file.' });
    else res.destroy();
  }
}

/** Whole multi-part file in memory (small files only: notes, ZIP listing). */
export async function downloadParts(client: TelegramClient, channelId: number, parts: StoredPart[]): Promise<Buffer> {
  const bufs: Buffer[] = [];
  for (const part of parts) bufs.push(await downloadFile(client, channelId, part.messageId));
  return Buffer.concat(bufs);
}

/** Download full file into memory (ZIP listing, small notes). */
export async function downloadFile(
  client: TelegramClient,
  channelId: number,
  messageId: number,
): Promise<Buffer> {
  const message = await getChannelMessage(client, channelId, messageId);
  const buffer = (await client.downloadMedia(message, {})) as Buffer;
  if (!buffer) {
    throw new Error('Failed to download file');
  }
  return buffer;
}

// Delete a message from the user's channel
export async function deleteMessage(
  client: TelegramClient,
  channelId: number,
  messageId: number,
): Promise<boolean> {
  forgetMessages(channelId, [messageId]);
  const peer = new Api.PeerChannel({ channelId: bigInt(channelId) });
  const inputPeer = await client.getInputEntity(peer);

  await client.invoke(
    new Api.channels.DeleteMessages({
      channel: inputPeer as any,
      id: [messageId],
    })
  );

  return true;
}

/** Milliseconds Telegram asked us to wait (FLOOD_WAIT_X), or undefined. Capped at 60 s. */
export function floodWaitMs(err: any): number | undefined {
  const secs = typeof err?.seconds === 'number' ? err.seconds : Number(/FLOOD_WAIT_(\d+)/.exec(err?.message || '')?.[1]);
  return Number.isFinite(secs) && secs > 0 ? Math.min(secs, 60) * 1000 : undefined;
}

export function isSessionAuthError(message: string): boolean {
  return (
    message.includes('AUTH_KEY') ||
    message.includes('SESSION') ||
    message.includes('Unauthorized')
  );
}
