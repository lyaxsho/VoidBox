/**
 * What an admin deletes goes the same way as "Delete forever": the drop is marked, nobody can open it from
 * that moment, and trash.ts removes the bytes (Telegram, chunks, disk, rows), again and again until it
 * worked, also after a restart. Bytes another drop still uses stay.
 *
 * A deleted account keeps only an empty row while its drops go, because deleting from its own Telegram
 * channel needs that channel and session. The row can't be signed in to and holds no name or address;
 * it goes with the last drop. Older versions of the server read all of this the same way.
 */
import mongoose from 'mongoose';
import { User, UserFile } from './models.js';
import { forgetLogins } from './sessions.js';
import { ApiToken } from './apiTokens.js';
import { NoteText } from './noteStore.js';
import { Folder } from './folders.js';
import { IdempotencyRecord } from './idempotency.js';
import { PlaybackPosition } from './mediaLibrary.js';
import { SavedSearch } from './organize.js';
import { ShareLink } from './shareLinkModel.js';
import { Vault } from './vault.js';

const gone = () => { const now = new Date(); return { trashed_at: now, trash_purging: true, trash_purge_at: now }; };

/** Delete one drop. False when there is no such drop. */
export async function removeDrop(id: string): Promise<boolean> {
  const row = await UserFile.findOneAndUpdate({ _id: id }, { $set: gone() }, { projection: { slug: 1 } }).lean();
  if (!row) return false;
  await ShareLink.deleteMany({ slug: row.slug });
  return true;
}

/** Delete an account. False when there is none. The first write ends the account; the rest can be repeated. */
export async function removeAccount(userId: string): Promise<boolean> {
  const user = await User.findById(userId).lean();
  if (!user) return false;
  const keep = new Set(['_id', 'telegram_session', 'channel_id', 'channel_ids', 'created_at', 'deleted_at', '__v']);
  const drop = Object.keys(user).filter((k) => !keep.has(k));
  await User.collection.updateOne({ _id: userId } as any, {
    $set: { deleted_at: user.deleted_at ?? new Date() },
    ...(drop.length && { $unset: Object.fromEntries(drop.map((k) => [k, 1])) }),
  } as any);
  forgetLogins(userId);
  await clearAccount(userId);
  return true;
}

async function clearAccount(userId: string) {
  if (typeof userId !== 'string' || !userId) throw new Error('clearAccount needs an account id'); // never "everybody"
  await UserFile.updateMany({ user_id: userId, trash_purging: { $ne: true } }, { $set: gone() });
  await Promise.all([
    ShareLink.deleteMany({ user_id: userId }),
    ApiToken.deleteMany({ user_id: userId }),
    Folder.collection.deleteMany({ user_id: userId } as any), // also the ones in Trash
    SavedSearch.deleteMany({ user_id: userId }),
    PlaybackPosition.deleteMany({ user_id: userId }),
    mongoose.model('TgSync').deleteMany({ user_id: userId }),
    IdempotencyRecord.deleteMany({ who: userId }),
    Vault.deleteOne({ _id: userId }),
    NoteText.deleteMany({ user_id: userId }), // older versions go with their notes
  ]);
}

/** Before a sweep: catch what a deleted account's running uploads still added. */
export async function clearRemovedAccounts(): Promise<void> {
  for (const u of await User.find({ deleted_at: { $ne: null } }, { _id: 1 }).lean()) await clearAccount(u._id);
}
/** After a sweep: accounts whose last drop is gone lose their row too. */
export async function finishRemovedAccounts(): Promise<void> {
  for (const u of await User.find({ deleted_at: { $ne: null } }, { _id: 1 }).lean()) {
    if (!await UserFile.exists({ user_id: u._id })) await User.deleteOne({ _id: u._id, deleted_at: { $ne: null } });
  }
}
