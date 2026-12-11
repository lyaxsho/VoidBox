/**
 * The Standard-storage bot, logged in over MTProto instead of the Bot API.
 *
 * Why: the Bot API caps bot uploads at 50 MB and downloads at 20 MB, which forced 19 MB chunks.
 * Over MTProto a bot has the same 2000 MiB per-file limit as a normal account, and with the WASM
 * AES-IGE patch it measured ~19 MB/s up / ~17 MB/s down on the VM (vs 13 / 7.5 MB/s chunked).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { ConnectionTCPObfuscated } from 'telegram/network/connection/index.js';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHANNEL_ID = process.env.TELEGRAM_CHANNEL_ID;
const TG_API_ID = parseInt(process.env.TG_API_ID || '0', 10);
const TG_API_HASH = process.env.TG_API_HASH || '';
const SESSION_FILE = process.env.BOT_MTPROTO_SESSION_FILE || path.join(os.tmpdir(), 'voidbox-bot.session');

/** MTProto needs API credentials as well as the bot token. Off unless all are set. */
export function isBotMtprotoConfigured(): boolean {
  return Boolean(BOT_TOKEN && CHANNEL_ID && TG_API_ID && TG_API_HASH) && process.env.STANDARD_TRANSPORT !== 'bot_api';
}

/** Bot API channel ids look like -1001234567890; MTProto wants 1234567890. */
export function botChannelId(): number {
  return Number(String(CHANNEL_ID).replace(/^-100/, ''));
}

let client: TelegramClient | null = null;
let starting: Promise<TelegramClient> | null = null;

/** Shared, logged-in bot client (one login per process; the session is cached on disk). */
export function getBotClient(): Promise<TelegramClient> {
  if (client?.connected) return Promise.resolve(client);
  if (starting) return starting;
  starting = (async () => {
    const saved = fs.existsSync(SESSION_FILE) ? fs.readFileSync(SESSION_FILE, 'utf8').trim() : '';
    const c = new TelegramClient(new StringSession(saved), TG_API_ID, TG_API_HASH, {
      connectionRetries: 5,
      connection: ConnectionTCPObfuscated,
    });
    c.setLogLevel('none' as any);
    await c.start({ botAuthToken: BOT_TOKEN! });
    try { fs.writeFileSync(SESSION_FILE, String(c.session.save()), { mode: 0o600 }); } catch { /* memory only */ }
    client = c;
    return c;
  })().finally(() => { starting = null; });
  return starting;
}

/** Session string for upload workers (they connect with it instead of logging in again). */
export async function botSessionString(): Promise<string> {
  const c = await getBotClient();
  return String(c.session.save());
}
