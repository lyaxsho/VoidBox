/**
 * channelRecovery.ts — a user's storage channel ("VoidBox Drive") stopped working: check that it is
 * really gone, then use another one of theirs or make a new one.
 *
 * A channel is only ever created after Telegram said "no such channel" AND listed the account's chats
 * without a usable one. A network, flood-wait or auth error stops before that, and the user's Secure
 * pushes pause instead (User.secure_push_pause, in Mongo, so a restart keeps it).
 */
import { Api, type TelegramClient } from 'telegram';
import bigInt from 'big-integer';
import { User } from './models.js';
import { canStoreIn, createDriveChannel, findDriveChannel } from './telegram.js';
import { acquireClient, invalidateClient, releaseClient } from './telegramPool.js';
import { classifyUploadError, type UploadErrorKind } from './uploadIntegrity.js';

/** Paused by something that passes by itself (network, flood wait): try again after this. */
const AUTO_RETRY_MS = 5 * 60_000;
/** Telegram can leave a request unanswered forever; the user's other uploads are waiting on this one. */
const RECOVERY_TIMEOUT_MS = 2 * 60_000;

export interface OpenChannel { channelId: number; accessHash: string; how: 'kept' | 'found' | 'created' }
/** `retry_at` unset: only the user can fix it (reconnect Telegram, or leave some channels). */
export interface PushPause { kind: UploadErrorKind; at: Date; retry_at?: Date }

const opened = (c: { id: unknown; accessHash?: unknown }, how: OpenChannel['how']): OpenChannel =>
  ({ channelId: Number(c.id), accessHash: String(c.accessHash), how });

/** The saved channel if this account can still store files in it, else another of its own, else a new one. */
export async function openDriveChannel(client: TelegramClient, savedId?: number): Promise<OpenChannel> {
  if (savedId) {
    try {
      const got: any = await client.invoke(new Api.channels.GetChannels({
        id: [new Api.InputChannel({ channelId: bigInt(savedId), accessHash: bigInt.zero })],
      }));
      if (canStoreIn(got.chats[0])) return opened(got.chats[0], 'kept');
    } catch (err) {
      if (classifyUploadError(err).kind !== 'channel_missing') throw err;
    }
  }
  // The account's own chat list settles it: it also has the access hash the lookup above lacked.
  const found = await findDriveChannel(client, savedId);
  if (found) return opened(found, Number(found.id) === savedId ? 'kept' : 'found');
  return opened(await createDriveChannel(client), 'created');
}

/** Why recovery failed, and when to try again by itself (no retryMs: the user has to act). */
export function pauseReason(err: unknown): { kind: UploadErrorKind; retryMs?: number } {
  const { kind } = classifyUploadError(err);
  const code = Number((err as any)?.code);
  if (kind === 'auth' || code === 401) return { kind: 'auth' };
  if (kind === 'rate_limit') return { kind, retryMs: Math.max(AUTO_RETRY_MS, (Number((err as any)?.seconds) || 0) * 1000) };
  // Telegram said no (too many channels, restricted account): asking again won't change that.
  if (code >= 400 && code < 500) return { kind: 'channel_missing' };
  return { kind: kind === 'network' ? kind : 'unknown', retryMs: AUTO_RETRY_MS };
}

// ── One at a time per user ────────────────────────────────────────────────────────────────────
const locks = new Map<string, Promise<unknown>>();
/** Everything that may create a user's channel runs in here, so a batch makes one channel, not one each. */
export async function withChannelLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const mine = (locks.get(userId) ?? Promise.resolve()).then(fn, fn);
  locks.set(userId, mine);
  try { return await mine; } finally { if (locks.get(userId) === mine) locks.delete(userId); }
}

/** Access hashes learned by recovery: the upload worker's fresh session has none. */
const accessHashes = new Map<string, string>();
export const knownAccessHash = (userId: string, channelId: number) => accessHashes.get(`${userId}:${channelId}`);

export async function pauseSecurePushes(userId: string, reason: { kind: UploadErrorKind; retryMs?: number }): Promise<PushPause> {
  const pause: PushPause = { kind: reason.kind, at: new Date(), ...(reason.retryMs && { retry_at: new Date(Date.now() + reason.retryMs) }) };
  await User.updateOne({ _id: userId }, { $set: { secure_push_pause: pause } });
  return pause;
}

/**
 * Give the user a working channel and lift their pause, or pause them. Returns the pause still in force.
 * `failedId`: the channel an upload just failed on. Uploads failing together wait here in turn and find
 * the first one's result (a new channel, or a pause). Without it, always asks Telegram again.
 */
export function recoverChannel(userId: string, failedId?: number): Promise<PushPause | null> {
  return withChannelLock(userId, async () => {
    const user: any = await User.findById(userId).select('channel_id telegram_session secure_push_pause').lean();
    if (!user) return null;
    if (failedId !== undefined) {
      if (user.secure_push_pause) return user.secure_push_pause;
      if (user.channel_id && user.channel_id !== failedId) return null;
    }
    const session: string | undefined = user.telegram_session;
    let timer: NodeJS.Timeout | undefined;
    try {
      if (!session) throw new Error('AUTH_KEY_UNREGISTERED: no Telegram session saved');
      const ch = await Promise.race([
        acquireClient(session).then((client) => openDriveChannel(client, user.channel_id)),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('TIMEOUT')), RECOVERY_TIMEOUT_MS); }),
      ]);
      // Only if the user did not relink or unlink meanwhile: the channel belongs to this session's account.
      const saved = await User.updateOne({ _id: userId, telegram_session: session }, {
        $set: { channel_id: ch.channelId },
        $addToSet: { channel_ids: { $each: [user.channel_id, ch.channelId].filter(Boolean) } },
        $unset: { secure_push_pause: 1 },
      });
      if (!saved.matchedCount) throw new Error('The Telegram link changed during recovery.');
      accessHashes.set(`${userId}:${ch.channelId}`, ch.accessHash);
      console.warn(`[channel] storage channel ${ch.how} | user=${userId} | ${user.channel_id ?? 'none'} -> ${ch.channelId}`);
      return null;
    } catch (err: any) {
      const reason = pauseReason(err);
      console.error(`[channel] recovery failed (${reason.kind}), Secure pushes paused | user=${userId} | ${err?.errorMessage || err?.message}`);
      if (reason.kind === 'auth' && session) await invalidateClient(session);
      return pauseSecurePushes(userId, reason);
    } finally {
      clearTimeout(timer);
      if (session) releaseClient(session);
    }
  });
}
