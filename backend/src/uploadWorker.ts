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
 *   { type: 'progress', bytes: number }            bytes sent in this run
 *   { type: 'part',     index, info, reconciled? }  one part is stored (record it now: a restart
 *                                                   resumes after the last recorded part)
 *   { type: 'done',     result, parts }
 *   { type: 'error',    message, code? }
 *
 * Every part is posted with messages.sendMedia and a random_id derived from (job, part), so a send
 * that is retried after an unknown outcome cannot post the part twice (TDrive's StableRandomID).
 */

import { parentPort, workerData } from 'worker_threads';
import './env.js';
import './logRedact.js'; // the worker has its own console: scrub it too
import { patchGramJsCrypto } from './wasmIge.js';
patchGramJsCrypto();

import { TelegramClient, Api, utils } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { ConnectionTCPObfuscated } from 'telegram/network/connection/index.js';
import bigInt from 'big-integer';

interface WorkerInput {
  sessionStr: string;
  channelId: number;
  /** Set after a channel recovery; without it the worker looks the channel up by id alone. */
  accessHash?: string;
  fileOrPath: string;
  filename: string;
  mimetype: string;
  fileSize: number;
  concurrency: number;
  /** Byte ranges of the temp file still to send, each stored as its own Telegram file. Default: whole file. */
  parts?: WorkerPart[];
  /** Unique id of this upload (the drop slug): seeds random_id and the caption marker. */
  job?: string;
  /** Total number of parts in the plan (parts may be a subset when resuming). */
  totalParts?: number;
  /** Look through recent channel messages for parts of this job sent before a restart (user sessions only). */
  reconcile?: boolean;
}

interface WorkerPart { index?: number; offset: number; size: number; caption?: string; name?: string }

const { sessionStr, channelId, accessHash, fileOrPath, filename, mimetype, fileSize, concurrency, parts: partList, job, totalParts, reconcile } =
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
  if (accessHash) inputPeer = new Api.InputPeerChannel({ channelId: bigInt(channelId), accessHash: bigInt(accessHash) });
  else try {
    inputPeer = await client.getInputEntity(new Api.PeerChannel({ channelId: bigInt(channelId) }));
  } catch {
    const got: any = await client.invoke(new Api.channels.GetChannels({
      id: [new Api.InputChannel({ channelId: bigInt(channelId), accessHash: bigInt.zero })],
    }));
    if (!got.chats[0]) throw new Error('CHANNEL_INVALID');
    inputPeer = new Api.InputPeerChannel({ channelId: got.chats[0].id, accessHash: got.chats[0].accessHash });
  }

  // Open the connections in parallel (each is a full handshake, ~0.3-1 s).
  const senders: any[] = await Promise.all(Array.from({ length: concurrency }, async () => {
    const sender = (client as any)._createExportedSender(dcId);
    await (client as any)._connectSender(sender, dcId);
    return sender;
  }));

  const ranges: WorkerPart[] = (partList?.length ? partList : [{ offset: 0, size: fileSize }])
    .map((p, i) => ({ ...p, index: p.index ?? i }));
  const total = totalParts ?? ranges.length;
  const { stableRandomId, parseCaption } = await import('./uploadIntegrity.js');

  /** messages.sendMedia result → { message id, document id } for the message our random_id made. */
  function readSent(updates: any, randomId: bigint): { message_id: string; file_id: string } | null {
    const list: any[] = updates?.updates ?? (updates?.update ? [updates.update] : []);
    const idUpd = list.find((u) => u?.className === 'UpdateMessageID' && String(u.randomId) === String(randomId));
    const newMsgs = list.filter((u) => u?.className === 'UpdateNewChannelMessage' || u?.className === 'UpdateNewMessage');
    const msg = (idUpd ? newMsgs.find((u) => u.message?.id === idUpd.id) : newMsgs[0])?.message;
    const id = idUpd?.id ?? msg?.id;
    if (!id) return null;
    const media = msg?.media;
    const docId = media?.document ? String(media.document.id) : media?.photo ? String(media.photo.id) : '';
    return { message_id: String(id), file_id: docId };
  }

  /** Our parts already in the channel (caption marker s=<job>): index → stored info. Users only; bots can't read history. */
  async function findSentParts(limit = 200): Promise<Map<number, { message_id: string; file_id: string; size: number }>> {
    const found = new Map<number, { message_id: string; file_id: string; size: number }>();
    if (!job) return found;
    const msgs: any[] = await client.getMessages(inputPeer, { limit });
    for (const m of msgs) {
      const c = parseCaption(m?.message);
      if (!c || c.slug !== job || found.has(c.index)) continue;
      const media = m.media;
      const docId = media?.document ? String(media.document.id) : media?.photo ? String(media.photo.id) : '';
      const size = Number(media?.document?.size ?? c.partSize);
      found.set(c.index, { message_id: String(m.id), file_id: docId, size });
    }
    return found;
  }

  /** Post the uploaded file once. Retries reuse the same random_id; a duplicate means it already went out. */
  async function publish(inputFile: any, part: WorkerPart, name: string) {
    const step = `part:${part.index}`;
    const randomId = job ? stableRandomId(job, step) : BigInt.asIntN(64, crypto.randomBytes(8).readBigInt64BE()) & 0x7fffffffffffffffn;
    const media = new Api.InputMediaUploadedDocument({
      file: inputFile,
      mimeType: total > 1 ? 'application/octet-stream' : (mimetype || 'application/octet-stream'),
      attributes: [new Api.DocumentAttributeFilename({ fileName: name })],
      forceFile: true,
    });
    let lastErr: any;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const updates = await client.invoke(new Api.messages.SendMedia({
          peer: inputPeer, media, message: part.caption ?? '', randomId: bigInt(randomId.toString()),
        }));
        const sent = readSent(updates, randomId);
        if (sent) return sent;
        // Sent, but the answer didn't say which message: look it up by caption.
        if (job && !isBot) { const got = (await findSentParts().catch(() => new Map())).get(part.index!); if (got) return got; }
        throw new Error('Telegram did not return the stored message.');
      } catch (err: any) {
        lastErr = err;
        const m = String(err?.errorMessage ?? err?.message ?? '');
        if (/RANDOM_ID_DUPLICATE/.test(m)) {
          // An earlier attempt did post it. Users can find it in history; a bot cannot, so it posts a fresh copy.
          if (job && !isBot) { const got = (await findSentParts()).get(part.index!); if (got) return got; }
          // Bots can't read history: the first copy stays in the channel unrecorded (logged, not deleted).
          console.warn(`[upload-worker] RANDOM_ID_DUPLICATE without history access: posting part ${part.index} of ${job} again`);
          return publishFresh(inputFile, part, name);
        }
        const secs = typeof err?.seconds === 'number' ? err.seconds : Number(/FLOOD_WAIT_(\d+)/.exec(m)?.[1]);
        const transient = Number.isFinite(secs) && secs > 0
          || /TIMEOUT|Not connected|disconnect|ECONNRESET|RPC_CALL_FAIL|-500/i.test(m);
        if (!transient) throw err;
        await new Promise(r => setTimeout(r, Number.isFinite(secs) && secs > 0 ? Math.min(secs, 60) * 1000 : 2000 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  async function publishFresh(inputFile: any, part: WorkerPart, name: string) {
    const randomId = BigInt.asIntN(64, crypto.randomBytes(8).readBigInt64BE()) & 0x7fffffffffffffffn;
    const updates = await client.invoke(new Api.messages.SendMedia({
      peer: inputPeer,
      media: new Api.InputMediaUploadedDocument({
        file: inputFile, mimeType: 'application/octet-stream',
        attributes: [new Api.DocumentAttributeFilename({ fileName: name })], forceFile: true,
      }),
      message: part.caption ?? '', randomId: bigInt(randomId.toString()),
    }));
    const sent = readSent(updates, randomId);
    if (!sent) throw new Error('Telegram did not return the stored message.');
    return sent;
  }

  const isBot = Boolean((await client.getMe().catch(() => null) as any)?.bot);
  let todo = ranges;
  if (reconcile && job && !isBot) {
    // Parts that went out before a restart but were never recorded: adopt them instead of resending.
    const already = await findSentParts().catch(() => new Map());
    for (const r of ranges) {
      const got = already.get(r.index!);
      if (got && got.size === r.size) {
        parentPort!.postMessage({ type: 'part', index: r.index, info: { ...got, file_unique_id: got.file_id, size: r.size }, reconciled: true });
      }
    }
    todo = ranges.filter((r) => { const got = already.get(r.index!); return !(got && got.size === r.size); });
  }
  const fileHandle = await fs.open(fileOrPath, 'r');
  let uploadedBytes = 0;
  const results: { file_id: string; message_id: string; file_unique_id: string; size: number }[] = [];

  /** Upload one byte range of the temp file as one Telegram document. */
  async function uploadRange(part: WorkerPart, name: string) {
    const base = part.offset;
    const rangeSize = part.size;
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
              const saved = await sender.send(
                isLarge
                  ? new Api.upload.SaveBigFilePart({ fileId, filePart: currentPart, fileTotalParts: partCount, bytes: actualChunk })
                  : new Api.upload.SaveFilePart({ fileId, filePart: currentPart, bytes: actualChunk })
              );
              // Telegram answers boolTrue; anything else means the piece was not stored: send it again.
              if (saved === false) throw new Error(`PART_NOT_SAVED ${currentPart}`);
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
    const sent = await publish(inputFile, part, name);
    await verifyStored(Number(sent.message_id), part);
    return { file_id: sent.file_id, message_id: sent.message_id, file_unique_id: sent.file_id, size: rangeSize };
  }

  /**
   * Compare what Telegram stored with the temp file, without downloading it: upload.getFileHashes
   * gives the SHA-256 of every 128 KB block of the stored document. A mismatch deletes the message
   * and fails the part (the push sends it again). Skipped where Telegram offers no hashes.
   */
  async function verifyStored(messageId: number, part: WorkerPart) {
    if (process.env.UPLOAD_VERIFY_REMOTE === 'off') return;
    const got: any = await client.invoke(new Api.channels.GetMessages({ channel: inputPeer, id: [new Api.InputMessageID({ id: messageId })] }));
    const media = got?.messages?.[0]?.media;
    if (!media?.document) return;
    const info = utils.getFileInfo(media);
    const STEP = 1024 * 1024; // one call covers 8 x 128 KB
    let next = 0; let checked = 0; let mismatch: string | null = null; let unsupported = false;
    const fh = await fs.open(fileOrPath, 'r');
    try {
      await Promise.all(Array.from({ length: 6 }, async () => {
        const local = Buffer.alloc(STEP);
        while (!mismatch && !unsupported && next * STEP < part.size) {
          const off = next++ * STEP;
          let hashes: any[] = [];
          for (let a = 0; a < 3; a++) {
            try { hashes = await client.invoke(new Api.upload.GetFileHashes({ location: info.location, offset: bigInt(off) }), info.dcId); break; }
            catch (err: any) {
              if (/METHOD_INVALID|LOCATION_INVALID|NOT_SUPPORTED/.test(err?.errorMessage || '')) { unsupported = true; return; }
              if (a === 2) throw err;
              await new Promise(r => setTimeout(r, 1000 * (a + 1)));
            }
          }
          for (const h of hashes) {
            const o = Number(h.offset); if (o < off || o >= off + STEP || o >= part.size) continue;
            const len = Math.min(h.limit, part.size - o);
            const { bytesRead } = await fh.read(local, 0, len, part.offset + o);
            const mine = crypto.createHash('sha256').update(local.subarray(0, bytesRead)).digest();
            if (!mine.equals(Buffer.from(h.hash))) { mismatch = `block at ${o}`; return; }
            checked++;
          }
        }
      }));
    } finally {
      await fh.close().catch(() => {});
    }
    if (mismatch) {
      await client.invoke(new Api.channels.DeleteMessages({ channel: inputPeer, id: [messageId] })).catch(() => {});
      throw new Error(`REMOTE_HASH_MISMATCH part ${part.index} ${mismatch}`);
    }
    if (!unsupported) parentPort!.postMessage({ type: 'log', message: `part ${part.index} verified against Telegram (${checked} blocks)` });
  }

  try {
    for (const part of todo) {
      const name = part.name ?? (total === 1 ? filename : `${filename}.part${String(part.index! + 1).padStart(3, '0')}`);
      const info = await uploadRange(part, name);
      results.push(info);
      parentPort!.postMessage({ type: 'part', index: part.index, info });
    }
  } finally {
    await fileHandle.close().catch(() => {});
    for (const sender of senders) {
      try { await sender.disconnect(); } catch {}
    }
    await client.disconnect().catch(() => {});
  }

  parentPort!.postMessage({ type: 'done', result: results[0], parts: results });
}

run().catch(err => {
  parentPort!.postMessage({ type: 'error', message: err?.errorMessage || err?.message || String(err), code: err?.code });
});
