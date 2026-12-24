/**
 * telegramQr.ts — sign in to Telegram by scanning a QR code (auth.exportLoginToken).
 *
 * One attempt per user, in memory: the login token belongs to a connection we have to keep open. The app
 * shows `url` as a QR code and long-polls waitQr(). Telegram pushes updateLoginToken once the code is
 * accepted; a token lives ~30 s, so it is renewed while the app keeps asking and dropped when it stops.
 */
import crypto from 'crypto';
import { Api, type TelegramClient } from 'telegram';
import { TELEGRAM } from './limits.js';
import type { StringSession } from 'telegram/sessions/index.js';

export type QrState =
  | { state: 'waiting'; url: string }
  /** Scanned, but the account has Two-Step Verification: continue with this session and the password. */
  | { state: 'password'; session: string }
  | { state: 'signed_in'; client: TelegramClient; user: any }
  | { state: 'failed'; error: string };

interface Attempt {
  id: string; userId: string; client: TelegramClient; now: QrState;
  askedAt: number; renew?: NodeJS.Timeout; wake: Set<() => void>; busy: Promise<void>;
}

/** The app stopped asking (closed, offline): give the connection up. */
const ABANDONED_MS = 45_000;
const attempts = new Map<string, Attempt>();

export const loginUrl = (token: Uint8Array) => `tg://login?token=${Buffer.from(token).toString('base64url')}`;

function set(a: Attempt, now: QrState): void {
  a.now = now;
  if (now.state !== 'waiting') {
    // Nobody may ever ask for the result: it doesn't keep a connection, or a login, open for good.
    clearTimeout(a.renew);
    a.renew = setTimeout(() => drop(a), TELEGRAM.qrKeepMs).unref();
  }
  for (const w of [...a.wake]) w();
}

function drop(a: Attempt, keepClient = false): void {
  clearTimeout(a.renew);
  if (attempts.get(a.userId) === a) attempts.delete(a.userId);
  if (!keepClient) a.client.destroy().catch(() => {});
  for (const w of [...a.wake]) w();
}

/** Ask Telegram where the login stands: a fresh token, or the signed-in account once it was scanned. */
async function step(a: Attempt, api: { id: number; hash: string }): Promise<void> {
  if (attempts.get(a.userId) !== a || a.now.state !== 'waiting') return;
  try {
    let r: any = await a.client.invoke(new Api.auth.ExportLoginToken({ apiId: api.id, apiHash: api.hash, exceptIds: [] }));
    if (r.className === 'auth.LoginTokenMigrateTo') {
      // The account lives in another data centre: finish the login there.
      await (a.client as any)._switchDC(r.dcId);
      r = await a.client.invoke(new Api.auth.ImportLoginToken({ token: r.token }));
    }
    if (r.className === 'auth.LoginTokenSuccess') return set(a, { state: 'signed_in', client: a.client, user: r.authorization?.user });
    if (r.className !== 'auth.LoginToken') throw new Error(`Unexpected ${r.className}`);
    set(a, { state: 'waiting', url: loginUrl(r.token) });
    clearTimeout(a.renew);
    const left = Math.min(Math.max(r.expires * 1000 - Date.now() - 2000, 5000), 60_000); // our clock may differ
    a.renew = setTimeout(() => {
      if (Date.now() - a.askedAt > ABANDONED_MS) return drop(a);
      next(a, api);
    }, left).unref();
  } catch (err: any) {
    const code = String(err?.errorMessage ?? err?.message ?? err);
    if (code.includes('SESSION_PASSWORD_NEEDED')) {
      const session = (a.client.session as StringSession).save();
      a.client.destroy().catch(() => {});
      return set(a, { state: 'password', session });
    }
    console.error('[qr-link] failed:', code);
    set(a, { state: 'failed', error: /AUTH_TOKEN_(EXPIRED|INVALID)/.test(code) ? 'That code expired. Get a new one and scan it again.' : 'Telegram did not answer. Get a new code and try again.' });
  }
}
/** Steps run one after another: a scan can arrive while the token is being renewed. */
const next = (a: Attempt, api: { id: number; hash: string }) => (a.busy = a.busy.then(() => step(a, api)));

export async function startQr(userId: string, client: TelegramClient, api: { id: number; hash: string }): Promise<{ id: string; now: QrState }> {
  cancelQr(userId);
  const a: Attempt = { id: crypto.randomUUID(), userId, client, now: { state: 'waiting', url: '' }, askedAt: Date.now(), wake: new Set(), busy: Promise.resolve() };
  attempts.set(userId, a);
  try {
    await client.connect();
  } catch (err) {
    drop(a);
    throw err;
  }
  client.addEventHandler((update: any) => { if (update?.className === 'UpdateLoginToken') void next(a, api); });
  await next(a, api);
  return { id: a.id, now: a.now };
}

/** Answers when something changed since `seenUrl`, or after `ms`. Null: no such attempt (restart, replaced, closed). */
export async function waitQr(userId: string, id: string, seenUrl: string, ms = 20_000): Promise<QrState | null> {
  const a = attempts.get(userId);
  if (!a || a.id !== id) return null;
  a.askedAt = Date.now();
  if (a.now.state === 'waiting' && a.now.url === seenUrl) {
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(t); a.wake.delete(done); resolve(); };
      const t = setTimeout(done, ms);
      a.wake.add(done);
    });
    a.askedAt = Date.now();
  }
  return attempts.get(userId) === a ? a.now : null;
}

/** The caller has taken the result over (a signed-in client stays open for it). */
export function finishQr(userId: string, id: string): void {
  const a = attempts.get(userId);
  if (a?.id === id) drop(a, true);
}

export function cancelQr(userId: string, id?: string): void {
  const a = attempts.get(userId);
  if (a && (!id || a.id === id)) drop(a);
}
