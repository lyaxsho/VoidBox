import crypto from 'crypto';
import type { TelegramClient } from 'telegram';
import { createClient } from './telegram.js';

const IDLE_MS = 30 * 60 * 1000;       // 30 min — long enough to survive large uploads
const CLEANUP_INTERVAL_MS = 60 * 1000;

interface PoolEntry {
  client: TelegramClient;
  lastUsed: number;
  connectPromise: Promise<unknown> | null;
}

const pool = new Map<string, PoolEntry>();

function poolKey(sessionStr: string): string {
  return crypto.createHash('sha256').update(sessionStr).digest('hex').slice(0, 32);
}

async function ensureConnected(entry: PoolEntry): Promise<void> {
  const connected = entry.client.connected;
  if (connected) return;

  // Not connected — reconnect
  if (!entry.connectPromise) {
    entry.connectPromise = entry.client.connect().then(() => undefined).finally(() => {
      entry.connectPromise = null;
    });
  }
  await entry.connectPromise;
}

/** Reuse a connected GramJS client for the given session string. */
export async function acquireClient(sessionStr: string): Promise<TelegramClient> {
  const key = poolKey(sessionStr);
  let entry = pool.get(key);
  if (!entry) {
    entry = {
      client: createClient(sessionStr),
      lastUsed: Date.now(),
      connectPromise: null,
    };
    pool.set(key, entry);
  }
  entry.lastUsed = Date.now();
  await ensureConnected(entry);
  return entry.client;
}

/** Mark session as recently used (connection stays open). */
export function releaseClient(sessionStr: string): void {
  const key = poolKey(sessionStr);
  const entry = pool.get(key);
  if (entry) {
    entry.lastUsed = Date.now();
  }
}

/** Drop pooled connection after auth failures. */
export async function invalidateClient(sessionStr: string): Promise<void> {
  const key = poolKey(sessionStr);
  const entry = pool.get(key);
  if (!entry) return;
  pool.delete(key);
  try {
    await entry.client.disconnect();
  } catch {
    // ignore
  }
}

function cleanupIdleClients(): void {
  const now = Date.now();
  for (const [key, entry] of pool.entries()) {
    if (now - entry.lastUsed > IDLE_MS) {
      pool.delete(key);
      entry.client.disconnect().catch(() => {});
    }
  }
}

setInterval(cleanupIdleClients, CLEANUP_INTERVAL_MS).unref();
/**
 * Telegram's per-file cap: 4000 upload parts of 512 KB = 2000 MiB ("2 GB"), doubled with Premium.
 * Bots logged in over MTProto get the non-Premium limit. Larger files are stored as several parts.
 */
export const TELEGRAM_FILE_MAX = 2000 * 1024 * 1024;
export const TELEGRAM_PREMIUM_FILE_MAX = 4000 * 1024 * 1024;

/** Largest upload VoidBox accepts in total (any mode). The whole file sits on the server's disk
 *  until Telegram has it, so keep this below the free temp space. Override with MAX_UPLOAD_GB. */
export const MAX_UPLOAD_BYTES = Math.round(parseFloat(process.env.MAX_UPLOAD_GB || '8') * 1024 ** 3);
const limitCache = new Map<string, { bytes: number; at: number }>();

/**
 * Largest single Telegram file (one part) the linked account can store in its channel. Secure uploads are sent as one
 * Telegram file from the user's own account, so the account's Telegram limit applies.
 * Cached for 30 minutes per session; falls back to the non-Premium limit if Telegram can't be asked.
 */
export async function secureMaxBytes(sessionStr: string): Promise<number> {
  const hit = limitCache.get(sessionStr);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.bytes;
  let bytes = TELEGRAM_FILE_MAX;
  try {
    const client = await acquireClient(sessionStr);
    try {
      const me = (await client.getMe()) as { premium?: boolean };
      if (me?.premium) bytes = TELEGRAM_PREMIUM_FILE_MAX;
    } finally { releaseClient(sessionStr); }
  } catch { /* keep the safe default */ }
  limitCache.set(sessionStr, { bytes, at: Date.now() });
  return bytes;
}
