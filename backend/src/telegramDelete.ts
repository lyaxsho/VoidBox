/**
 * Deletes a Secure drop's messages from the user's own channel, for the expiry clean-up, "Delete forever"
 * and given-up uploads. Message numbers only mean something inside one channel, and Telegram reports a
 * delete as done whatever the number was, so every message is read first and only goes when it holds this
 * drop's stored file. Anything else stays.
 */
import type { TelegramClient } from 'telegram';
import { Api } from 'telegram';
import { FileChunk } from './models.js';
import { forgetMessages } from './blockCache.js';
import { inputChannelPeer } from './telegram.js';
import { parseCaption } from './uploadIntegrity.js';

interface Drop { slug: string; is_chunked?: boolean; telegram_file_id?: string; telegram_message_id?: string }
interface Stored { id: number; doc: string; index: number }
const PAGE = 100;

/** A drop's own messages: its parts, or the one it points at. Parts first, because an upload in progress keeps a list of them. */
async function storedMessages(drop: Drop): Promise<Stored[]> {
  const chunks = await FileChunk.find({ file_slug: drop.slug }).select('telegram_message_id telegram_file_id chunk_index').lean();
  const list = chunks.length ? chunks.map((c) => ({ id: Number(c.telegram_message_id), doc: c.telegram_file_id, index: c.chunk_index }))
    : drop.is_chunked ? [] : [{ id: Number(drop.telegram_message_id), doc: drop.telegram_file_id ?? '', index: 0 }];
  return list.filter((m) => Number.isInteger(m.id) && m.id > 0);
}

/** Whether a message holds this stored file: the same Telegram document, or (old rows without one) the drop's own label. */
export function holds(message: any, drop: Drop, stored: Stored): boolean {
  const doc = message?.media?.document?.id ?? message?.media?.photo?.id;
  if (doc === undefined || doc === null) return false;
  if (/^\d+$/.test(stored.doc)) return String(doc) === stored.doc;
  const label = parseCaption(message.message);
  return !!label && label.slug === drop.slug && label.index === stored.index;
}

/**
 * `channels`: where the drop may be; one when its channel is known. Throws when Telegram can't be asked,
 * so the caller can try again later. Returns how many messages were left because they hold something else.
 */
export async function deleteStored(client: TelegramClient, channels: number[], drop: Drop): Promise<number> {
  const waiting = new Map((await storedMessages(drop)).map((m) => [m.index, m]));
  const strangers = new Set<number>();
  let failed: unknown;
  for (const channelId of channels) {
    if (!waiting.size) break;
    try {
      const channel = await inputChannelPeer(client, channelId) as any;
      const all = [...waiting.values()];
      for (let i = 0; i < all.length; i += PAGE) {
        const page = all.slice(i, i + PAGE);
        const got: any = await client.invoke(new Api.channels.GetMessages({ channel, id: page.map((m) => new Api.InputMessageID({ id: m.id })) }));
        const found = new Map<number, any>((got?.messages ?? []).map((m: any) => [Number(m.id), m]));
        const mine = page.filter((m) => holds(found.get(m.id), drop, m));
        for (const m of page) if (found.get(m.id)?.media && !mine.includes(m)) strangers.add(m.index);
        forgetMessages(channelId, mine.map((m) => m.id));
        if (mine.length) await client.invoke(new Api.channels.DeleteMessages({ channel, id: mine.map((m) => m.id) }));
        for (const m of mine) { waiting.delete(m.index); strangers.delete(m.index); }
      }
    } catch (err) { failed ??= err; }
  }
  // Only a channel that couldn't be read leaves a question open; a message that is in none of them is gone.
  if (failed && waiting.size) throw failed;
  if (strangers.size) console.warn(`[delete] ${drop.slug}: ${strangers.size} message(s) hold another file and were left in Telegram`);
  return strangers.size;
}
