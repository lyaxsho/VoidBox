/**
 * What the server keeps beside a note's own bytes (notes.ts has the routes):
 *  - NoteText: a readable copy of a note's text, so My Drops can show and search it. Only for plain notes:
 *    an encrypted note reaches the server sealed and has no row here.
 *  - NoteVersion: the note as it was before a save, for VERSION_DAYS. Its bytes keep their place in Telegram
 *    and are listed as FileChunk rows under a name of their own (versionKey), so every clean-up that asks
 *    "whose message is this" finds them.
 */
import fs from 'fs/promises';
import mongoose, { Schema } from 'mongoose';
import { File, FileChunk, User, UserFile, type EncRecord } from './models.js';
import { FairQueue } from './fairQueue.js';
import { NOTES } from './limits.js';
import { matchIn, parseNote, snippetOf, wordCount } from './noteText.js';
import { deleteBotMessage } from './telegramBot.js';
import { deleteStored } from './telegramDelete.js';
import { acquireClient, releaseClient } from './telegramPool.js';

export const VERSION_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

interface INoteText { _id: string; user_id: string; title: string; text: string; snippet: string; words: number; rev: number }
const noteTextSchema = new Schema<INoteText>({
  _id: { type: String, required: true }, // the note's slug
  user_id: { type: String, required: true, index: true },
  title: { type: String, default: '' },
  text: { type: String, default: '' },
  snippet: { type: String, default: '' },
  words: { type: Number, default: 0 },
  rev: { type: Number, default: 0 },
}, { _id: false, versionKey: false });
export const NoteText = (mongoose.models.NoteText as mongoose.Model<INoteText>) ?? mongoose.model<INoteText>('NoteText', noteTextSchema);

export interface INoteVersion {
  slug: string; user_id: string; rev: number;
  /** When this version was saved, and when the next one took its place. */
  saved_at: Date; replaced_at: Date; purge_at: Date;
  name: string; size: number; words?: number; storage_mode: 'secure' | 'standard'; part_transport?: 'bot_api' | 'mtproto'; channel_id?: number;
  /** Local development only: the file on disk. */
  path?: string;
  /** The bytes are also those of a copy of the note (File.storage_ref). */
  storage_ref?: string;
}
const noteVersionSchema = new Schema<INoteVersion>({
  slug: { type: String, required: true },
  user_id: { type: String, required: true },
  rev: { type: Number, required: true },
  saved_at: { type: Date, required: true },
  replaced_at: { type: Date, required: true },
  purge_at: { type: Date, required: true, index: true },
  name: { type: String, required: true },
  size: { type: Number, required: true },
  words: { type: Number },
  storage_mode: { type: String, enum: ['secure', 'standard'], required: true },
  part_transport: { type: String },
  channel_id: { type: Number },
  path: { type: String },
  storage_ref: { type: String, index: true, sparse: true },
}, { versionKey: false });
noteVersionSchema.index({ slug: 1, rev: 1 }, { unique: true });
export const NoteVersion = (mongoose.models.NoteVersion as mongoose.Model<INoteVersion>) ?? mongoose.model<INoteVersion>('NoteVersion', noteVersionSchema);

/** True when another drop, or an older version of another note, still uses the same stored bytes, so they must stay. */
export async function bytesSharedElsewhere(file: { slug: string; storage_ref?: string | null }): Promise<boolean> {
  if (!file.storage_ref) return false;
  const others = { storage_ref: file.storage_ref, slug: { $ne: file.slug } };
  return await File.countDocuments(others) > 0 || await NoteVersion.countDocuments(others) > 0;
}

export const versionKey = (slug: string, rev: number) => `note:${slug}:${rev}`;
export const versionPurgeDate = (from = Date.now()) => new Date(from + VERSION_DAYS * DAY);

// ── The readable copy ──

export async function saveNoteText(slug: string, userId: string, name: string, bytes: Buffer | null, rev: number): Promise<{ title: string; words: number }> {
  const { title, body } = parseNote(name, bytes ? bytes.toString('utf-8') : '');
  const row = { user_id: userId, title: title.slice(0, 300), text: body.slice(0, NOTES.searched), snippet: snippetOf(body), words: wordCount(body), rev };
  // Never an older text over a newer one: a slow first read can end after a save.
  await NoteText.updateOne({ _id: slug, rev: { $lte: rev } }, { $set: row }, { upsert: true }).catch((err) => { if (err?.code !== 11000) throw err; });
  return row;
}

/** What My Drops shows of the account's notes, by slug. Without their whole text. */
export async function noteCards(userId: string): Promise<Map<string, { title: string; snippet: string; words: number; rev: number }>> {
  const rows = await NoteText.find({ user_id: userId }).select('title snippet words rev').lean();
  return new Map(rows.map(({ _id, title, snippet, words, rev }) => [_id, { title, snippet, words, rev }]));
}

const escaped = (q: string) => q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
/** The account's own notes whose title or text holds `q`, newest first, with the words around it. Not the ones in Trash or expired. */
export async function searchNotes(userId: string, q: string): Promise<{ slug: string; match: string | null }[]> {
  const re = { $regex: escaped(q.trim()), $options: 'i' };
  // The limit counts what is shown, so notes in Trash can't push the others out.
  const rows = await UserFile.find({ user_id: userId, type: 'note', trashed_at: null }).select('slug created_at').lean();
  const files = await File.find({ slug: { $in: rows.map((r) => r.slug) }, $or: [{ expiry_at: null }, { expiry_at: { $gt: new Date() } }] }).select('slug edited_at').lean();
  const live = new Map(files.map((f) => [f.slug, f.edited_at]));
  const found = await NoteText.find({ user_id: userId, _id: { $in: [...live.keys()] }, $or: [{ text: re }, { title: re }] }).select('text').limit(NOTES.found).lean();
  const text = new Map(found.map((f) => [f._id, f.text]));
  return rows.filter((r) => text.has(r.slug))
    .sort((a, b) => +new Date(live.get(b.slug) ?? b.created_at) - +new Date(live.get(a.slug) ?? a.created_at))
    .map((r) => ({ slug: r.slug, match: matchIn(text.get(r.slug) ?? '', q) }));
}

const reading = new Set<string>();
const readQueue = new FairQueue(NOTES.reading);
/** Notes from before the readable copy existed are read once, in the background, when their owner's list is asked for. */
export function queueNoteTexts(rows: { slug: string; user_id: string; name: string; type?: string; mimetype?: string }[], have: Set<string>, read: (slug: string) => Promise<{ bytes: Buffer | null; rev: number } | null>) {
  for (const r of rows) {
    if (r.type !== 'note' || r.mimetype !== 'text/plain' || have.has(r.slug) || reading.has(r.slug)) continue;
    reading.add(r.slug);
    readQueue.run(r.user_id, async () => {
      const got = await read(r.slug);
      if (got && await UserFile.exists({ slug: r.slug })) await saveNoteText(r.slug, r.user_id, r.name, got.bytes, got.rev);
      reading.delete(r.slug);
    }).catch((err) => {
      if (!/busy/.test(err?.message ?? '')) console.warn(`[notes] could not read ${r.slug}:`, err?.message || err);
      // Not again with every list: a note Telegram can't give now is asked for later.
      setTimeout(() => reading.delete(r.slug), NOTES.readAgainMs).unref();
    });
  }
}

// ── Saves in progress ──

const saving = new Map<string, Promise<unknown>>();
/** One save of a note at a time; deleting it waits for that one, so no bytes are left behind. */
export function oneSave<T>(slug: string, fn: () => Promise<T>): Promise<T> {
  const run = (saving.get(slug) ?? Promise.resolve()).then(fn, fn);
  const settled = run.catch(() => {}).finally(() => { if (saving.get(slug) === settled) saving.delete(slug); });
  saving.set(slug, settled);
  return run;
}

/**
 * The second half of a save. The File record changes first, in one step, and says there what the owner's row
 * should hold; a server that stops in between does the rest when it starts again.
 */
export async function finishSave(slug: string): Promise<void> {
  const file = await File.findOne({ slug, saving: { $exists: true } }).select('saving note_rev edited_at').lean();
  if (!file?.saving) return;
  const { size, name, enc, sha256 } = file.saving;
  await UserFile.updateOne({ slug }, { $set: { size, note_rev: file.note_rev, edited_at: file.edited_at, ...(name && { name }), ...(enc && { enc }), ...(sha256 && { sha256 }) } });
  // Its old bytes are listed under the version now, so the note's own parts can go from the list.
  await FileChunk.deleteMany({ file_slug: slug });
  await File.updateOne({ slug, note_rev: file.note_rev }, { $unset: { saving: 1 } });
}
export async function finishSaves(): Promise<void> {
  for (const f of await File.find({ saving: { $exists: true } }).select('slug').lean()) await oneSave(f.slug, () => finishSave(f.slug)).catch((err) => console.error(`[notes] ${f.slug}:`, err?.message));
}
export interface PendingRow { size: number; name?: string; enc?: EncRecord; sha256?: string }

// ── Removing ──

/** Delete one stored version, bytes first unless a copy still uses them. False when Telegram couldn't do it now. */
async function removeVersion(v: INoteVersion): Promise<boolean> {
  const key = versionKey(v.slug, v.rev);
  if (!await bytesSharedElsewhere(v)) try {
    if (v.path) await fs.unlink(v.path).catch((err) => { if (err.code !== 'ENOENT') throw err; });
    const parts = await FileChunk.find({ file_slug: key }).select('telegram_message_id').lean();
    if (parts.length && v.storage_mode === 'secure') {
      const session = (await User.findById(v.user_id).select('telegram_session').lean())?.telegram_session;
      if (session && v.channel_id) {
        const client = await acquireClient(session);
        try { await deleteStored(client, [v.channel_id], { slug: key, is_chunked: true }); } finally { releaseClient(session); }
      }
    } else for (const p of parts) await deleteBotMessage(p.telegram_message_id);
  } catch (err: any) {
    console.warn(`[notes] could not delete an older version of ${v.slug}:`, err?.message || err);
    return false;
  }
  await FileChunk.deleteMany({ file_slug: key });
  await NoteVersion.deleteOne({ slug: v.slug, rev: v.rev });
  return true;
}

/** Everything kept beside a note that is being deleted for good. False: something is still in Telegram, ask again (`force`: only the rows go). */
export async function removeNoteData(slug: string, force = false): Promise<boolean> {
  await NoteText.deleteOne({ _id: slug });
  // A save that stopped halfway can have listed the current bytes as a version: those go with the note itself.
  const now = (await File.findOne({ slug }).select('note_rev').lean())?.note_rev ?? 0;
  let clean = true;
  for (const v of await NoteVersion.find({ slug, rev: { $lt: now } }).lean()) if (!await removeVersion(v)) clean = false;
  if (!clean && !force) return false;
  const rest = await NoteVersion.find({ slug }).select('rev').lean();
  await FileChunk.deleteMany({ file_slug: { $in: rest.map((v) => versionKey(slug, v.rev)) } });
  await NoteVersion.deleteMany({ slug });
  return true;
}

/** Versions past their 30 days. One that Telegram won't delete is tried again for a day, then only its rows go. */
export async function purgeVersions(now = Date.now()): Promise<void> {
  for (const v of await NoteVersion.find({ purge_at: { $lte: new Date(now) } }).sort({ purge_at: 1 }).limit(500).lean()) {
    const file = await File.findOne({ slug: v.slug }).select('note_rev').lean();
    const stale = !!file && (file.note_rev ?? 0) <= v.rev; // its bytes are the note's own
    if (!stale && await removeVersion(v)) continue;
    if (!stale && now - new Date(v.purge_at).getTime() < DAY) continue;
    await FileChunk.deleteMany({ file_slug: versionKey(v.slug, v.rev) });
    await NoteVersion.deleteOne({ slug: v.slug, rev: v.rev });
  }
}
