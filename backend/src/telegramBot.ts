import { fileHeaders } from './safeServe.js';
import axios from 'axios';
import FormData from 'form-data';
import type { Response } from 'express';
import { TelegramFileInfo } from './types.js';
import { forgetMessages } from './blockCache.js';
import { botChannelId } from './botMtproto.js';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHANNEL_ID = process.env.TELEGRAM_CHANNEL_ID;

// TELEGRAM_BOT_API_BASE: a self-hosted Bot API server (or a fake one in tests). Default: Telegram's.
const API_BASE = (process.env.TELEGRAM_BOT_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const API_URL = BOT_TOKEN ? `${API_BASE}/bot${BOT_TOKEN}` : '';

export function isStandardStorageConfigured(): boolean {
  return Boolean(BOT_TOKEN && CHANNEL_ID);
}

function assertBotConfigured() {
  if (!BOT_TOKEN || !CHANNEL_ID) {
    throw new Error('Standard storage is not configured (TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID)');
  }
}

/** Extract retry_after seconds from a Telegram 429 error, or return 0. */
function parseTelegramRetryAfter(error: unknown): number {
  // Axios response error: error.response.data.parameters.retry_after
  const axiosErr = error as any;
  const retryAfter =
    axiosErr?.response?.data?.parameters?.retry_after ||
    axiosErr?.response?.data?.retry_after ||
    0;
  if (retryAfter && typeof retryAfter === 'number') return retryAfter;
  // Also try parsing the description string: "Too Many Requests: retry after 5"
  const desc: string =
    axiosErr?.response?.data?.description ||
    axiosErr?.message ||
    '';
  const m = desc.match(/retry after (\d+)/i);
  return m ? parseInt(m[1], 10) : 0;
}

const delay = (ms: number) => new Promise<void>(res => setTimeout(res, ms));

export async function sendFileToSharedChannel(
  fileBuffer: Buffer,
  filename: string,
  mimetype: string,
  maxRetries = 3,
  caption?: string,
): Promise<TelegramFileInfo> {
  assertBotConfigured();

  const normalized = (mimetype || '').toLowerCase().trim();
  let endpoint = 'sendDocument';
  let fileField = 'document';

  if (normalized.startsWith('video/')) {
    endpoint = 'sendVideo'; fileField = 'video';
  } else if (normalized.startsWith('audio/')) {
    endpoint = 'sendAudio'; fileField = 'audio';
  } else if (normalized.startsWith('image/')) {
    endpoint = 'sendPhoto'; fileField = 'photo';
    if (normalized === 'image/heic' || normalized === 'image/heif') {
      endpoint = 'sendDocument'; fileField = 'document';
    }
  }

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await postToTelegram(fileBuffer, filename, mimetype, endpoint, fileField, caption);
      return result; // ← success, return immediately
    } catch (error: unknown) {
      lastError = error;
      const statusCode = (error as any)?.response?.status;

      // ── Telegram 429: honour retry_after ──────────────────────────────────
      if (statusCode === 429 && attempt < maxRetries) {
        const retryAfter = parseTelegramRetryAfter(error);
        const wait = Math.min(Math.max(retryAfter, 1), 60) * 1000;
        console.warn(
          `[telegram] 429 on ${endpoint} — retry after ${retryAfter}s` +
          ` (attempt ${attempt + 1}/${maxRetries})`
        );
        await delay(wait);
        continue;
      }

      // ── sendPhoto → sendDocument fallback (only once, not retriable) ──────
      if (endpoint === 'sendPhoto' && normalized.startsWith('image/')) {
        endpoint = 'sendDocument';
        fileField = 'document';
        console.warn('[telegram] sendPhoto failed, falling back to sendDocument');
        try {
          const result = await postToTelegram(fileBuffer, filename, mimetype, endpoint, fileField, caption);
          return result;
        } catch (fallbackErr: unknown) {
          const fbStatus = (fallbackErr as any)?.response?.status;
          if (fbStatus === 429 && attempt < maxRetries) {
            const retryAfter = parseTelegramRetryAfter(fallbackErr);
            const wait = Math.min(Math.max(retryAfter, 1), 60) * 1000;
            console.warn(`[telegram] 429 on sendDocument fallback, retry after ${retryAfter}s`);
            await delay(wait);
            lastError = fallbackErr;
            continue;
          }
          throw fallbackErr;
        }
      }

      // Non-retriable error
      throw error;
    }
  }

  throw lastError ?? new Error('Telegram upload failed after retries');
}

/** Low-level: POST one file to Telegram and extract TelegramFileInfo. */
async function postToTelegram(
  fileBuffer: Buffer,
  filename: string,
  mimetype: string,
  endpoint: string,
  fileField: string,
  caption?: string,
): Promise<TelegramFileInfo> {
  const formData = new FormData();
  formData.append('chat_id', CHANNEL_ID!);
  if (caption) formData.append('caption', caption);
  formData.append(fileField, fileBuffer, { filename, contentType: mimetype });
  const res = await axios.post(`${API_URL}/${endpoint}`, formData, {
    headers: formData.getHeaders(),
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
  });
  if (!res.data.ok) throw new Error(res.data.description || 'Telegram API error');
  const msg = res.data.result;
  let fileObj = msg.document || msg.video || msg.audio;
  if (!fileObj && msg.photo) {
    fileObj = Array.isArray(msg.photo) ? msg.photo[msg.photo.length - 1] : msg.photo;
  }
  if (!fileObj) throw new Error('Telegram API: No file object in response');
  return {
    file_id: fileObj.file_id,
    message_id: String(msg.message_id),
    file_unique_id: fileObj.file_unique_id,
  };
}



export async function getBotFilePath(fileId: string): Promise<string> {
  assertBotConfigured();
  const res = await axios.get(`${API_URL}/getFile`, {
    params: { file_id: fileId },
  });
  if (!res.data.ok) {
    throw new Error(res.data.description || 'getFile failed');
  }
  return res.data.result.file_path as string;
}

interface StandardStreamOptions {
  mimetype: string;
  filename: string;
  inline?: boolean;
  /** Total bytes of the stored file. */
  fileSize: number;
  /** Parsed HTTP Range, or null for the whole file. */
  range: { start: number; end: number } | null;
}

/** Status + headers for a (possibly partial) file answer. Browsers need real 206s to seek video. */
function writeStreamHeaders(res: Response, o: StandardStreamOptions) {
  const start = o.range?.start ?? 0;
  const end = o.range?.end ?? o.fileSize - 1;
  fileHeaders(res, o);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', String(end - start + 1));
  if (o.range) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${o.fileSize}`);
  }
  return { start, end };
}

/**
 * Copy bytes [from, to] of a Telegram file URL into res. Asks Telegram for just that range; if it
 * answers with the whole file instead, skips and trims locally, so the reply is correct either way.
 * Stops (and drops the upstream download) when the browser cancels.
 */
export async function pipeSlice(url: string, from: number, to: number, res: Response, preview?: StandardStreamOptions): Promise<void> {
  const up = await axios.get(url, {
    responseType: 'stream',
    headers: { Range: `bytes=${from}-${to}` },
    validateStatus: (s) => s === 200 || s === 206,
  });
  const src = up.data as NodeJS.ReadableStream & { destroy(): void };
  let skip = up.status === 206 ? 0 : from;
  let left = to - from + 1;
  await new Promise<void>((resolve, reject) => {
    const finish = () => { res.off('close', finish); src.destroy(); resolve(); };
    res.once('close', finish);
    src.on('data', (chunk: Buffer) => {
      let buf = chunk;
      if (skip) {
        if (buf.length <= skip) { skip -= buf.length; return; }
        buf = buf.subarray(skip);
        skip = 0;
      }
      // Never treat a later range or part as the file prefix. A short first packet fails closed.
      if (preview?.inline && from === 0 && left === to + 1 && buf.length) fileHeaders(res, preview, buf);
      if (buf.length > left) buf = buf.subarray(0, left);
      left -= buf.length;
      if (buf.length && !res.write(buf)) {
        src.pause();
        res.once('drain', () => src.resume());
      }
      if (left <= 0) finish();
    });
    src.on('end', finish);
    src.on('error', (err) => { res.off('close', finish); reject(err); });
  });
}

export async function streamBotFileToResponse(fileId: string, res: Response, options: StandardStreamOptions): Promise<void> {
  assertBotConfigured();
  const filePath = await getBotFilePath(fileId);
  const downloadUrl = `${API_BASE}/file/bot${BOT_TOKEN}/${filePath}`;
  const { start, end } = writeStreamHeaders(res, options);
  await pipeSlice(downloadUrl, start, end, res, options);
  res.end();
}

export async function downloadBotFileBuffer(fileId: string): Promise<Buffer> {
  assertBotConfigured();
  const filePath = await getBotFilePath(fileId);
  const downloadUrl = `${API_BASE}/file/bot${BOT_TOKEN}/${filePath}`;
  const tgRes = await axios.get(downloadUrl, { responseType: 'arraybuffer' });
  return Buffer.from(tgRes.data);
}

export async function deleteBotMessage(messageId: string): Promise<void> {
  forgetMessages(botChannelId(), [messageId]);
  assertBotConfigured();
  // Retry: a transient failure here would leave an orphaned message in the channel.
  for (let attempt = 1; ; attempt++) {
    try {
      await axios.post(`${API_URL}/deleteMessage`, { chat_id: CHANNEL_ID, message_id: messageId });
      return;
    } catch (err: any) {
      const desc: string = err?.response?.data?.description || '';
      if (/message to delete not found/i.test(desc)) return; // already gone
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

/** Stream a file stored as several Bot API chunks, honouring an HTTP Range across chunks. */
export async function streamChunkedBotFileToResponse(
  chunks: Array<{ telegram_file_id: string; size?: number }>,
  res: Response,
  options: StandardStreamOptions & { chunkSize: number }
): Promise<void> {
  assertBotConfigured();
  const { start, end } = writeStreamHeaders(res, options);
  let chunkStart = 0;
  for (let i = 0; i < chunks.length && chunkStart <= end && !res.destroyed; i++) {
    // Older rows have no size: every chunk is chunkSize except the last.
    const size = chunks[i].size || Math.min(options.chunkSize, options.fileSize - chunkStart);
    const chunkEnd = chunkStart + size - 1;
    if (chunkEnd >= start) {
      const filePath = await getBotFilePath(chunks[i].telegram_file_id);
      const downloadUrl = `${API_BASE}/file/bot${BOT_TOKEN}/${filePath}`;
      await pipeSlice(downloadUrl, Math.max(start, chunkStart) - chunkStart, Math.min(end, chunkEnd) - chunkStart, res, i === 0 ? options : undefined);
    }
    chunkStart += size;
  }
  res.end();
}

/** Download all chunks and concatenate into a single Buffer (for notes / ZIP listing). */
export async function downloadChunkedBotFileBuffer(
  chunks: Array<{ telegram_file_id: string }>
): Promise<Buffer> {
  assertBotConfigured();
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const filePath = await getBotFilePath(chunk.telegram_file_id);
    const downloadUrl = `${API_BASE}/file/bot${BOT_TOKEN}/${filePath}`;
    const tgRes = await axios.get(downloadUrl, { responseType: 'arraybuffer' });
    buffers.push(Buffer.from(tgRes.data));
  }
  return Buffer.concat(buffers);
}
