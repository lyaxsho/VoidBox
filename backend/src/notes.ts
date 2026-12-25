/**
 * Editing notes. A note keeps its address, links, people, folder, tags and expiry; only its bytes change.
 *
 *   POST /notes/:slug                 multipart {file, base, name?, enc?}  save an edit made on version `base`
 *   GET  /notes/:slug/versions        the owner's list: now, and what each save replaced in the last 30 days
 *   GET  /notes/:slug/versions/:rev   one older version's bytes (an encrypted note's: still sealed)
 *   GET  /note-search?q=              the owner's plain notes that hold these words
 *
 * The new bytes are stored first. Only then does the File record point at them, in one step that also checks
 * nobody saved meanwhile. If anything fails before that, the note is what it was.
 */
import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { extractAuth } from './jwtAuth.js';
import { File, FileChunk, User, UserFile } from './models.js';
import { knownAccessHash } from './channelRecovery.js';
import { proofFor } from './captionProof.js';
import { NOTES } from './limits.js';
import { NoteText, NoteVersion, finishSave, oneSave, saveNoteText, searchNotes, versionKey, versionPurgeDate, type INoteVersion, type PendingRow } from './noteStore.js';
import { heavyLimiter, libraryLimiter } from './rateRules.js';
import { Unreadable, localUploadDir, readDrop } from './routes.js';
import { protectBytes } from './safeServe.js';
import { uploadPartsInWorker } from './secureUpload.js';
import { shownName } from './shownText.js';
import { uploadViaStandardQueue } from './standardStorage.js';
import { deleteBotMessage } from './telegramBot.js';
import { deleteStored } from './telegramDelete.js';
import { acquireClient, releaseClient } from './telegramPool.js';
import { buildCaption, classifyUploadError, isLoginDead } from './uploadIntegrity.js';
import { ENC_MIME, cleanEnc } from './vault.js';

const router = Router();
/** How an encrypted note reaches its owner's channel (the tests put a made-up one here). */
export const send = { toChannel: uploadPartsInWorker };

type Auth = NonNullable<ReturnType<typeof extractAuth>>;
class Refused extends Error { constructor(readonly status: number, readonly body: { error: string; code?: string; rev?: number; edited_at?: Date | null }) { super(body.error); } }
const signedIn = (fail: string, fn: (req: Request, res: Response, auth: Auth) => Promise<unknown>) => async (req: Request, res: Response) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try { await fn(req, res, auth); } catch (err: any) {
    if (err instanceof Refused) return res.status(err.status).json(err.body);
    if (err instanceof Unreadable) return res.status(err.status).json({ error: err.message });
    console.error('[notes]', req.method, req.params.slug ?? '', err?.message || err);
    if (!res.headersSent) res.status(502).json({ error: fail, code: 'not_saved' });
  }
};

/** The owner's note as it is stored now, or the reason it can't be opened for this. */
async function ownNote(slug: string, userId: string, editing: boolean) {
  const row = await UserFile.findOne({ slug, user_id: userId, trash_purging: { $ne: true } }).select('slug name type mimetype trashed_at enc').lean();
  const file = row && await File.findOne({ slug }).lean();
  if (!row || !file) throw new Refused(404, { error: 'File not found.' });
  if (file.expiry_at && new Date(file.expiry_at) < new Date()) throw new Refused(410, { error: 'File expired.' });
  const sealed = row.mimetype === ENC_MIME;
  if (!sealed && row.type !== 'note') throw new Refused(400, { error: 'Only notes can be edited.', code: 'not_a_note' });
  if (editing && row.trashed_at) throw new Refused(409, { error: 'This note is in Trash. Restore it to edit it.', code: 'trashed' });
  if (editing && (file.tg_upload_status ?? 'done') !== 'done') throw new Refused(409, { error: 'This note is still being saved. Try again in a moment.', code: 'processing' });
  return { row, file, sealed };
}
const changed = (file: { note_rev?: number; edited_at?: Date } | null) =>
  new Refused(409, { error: 'This note was changed in another tab.', code: 'changed', rev: file?.note_rev ?? 0, edited_at: file?.edited_at ?? null });

/** Where new bytes went: the fields of a File record, and how to take them back. */
interface Stored { set: Record<string, unknown>; undo: () => Promise<unknown> }
async function store(file: any, name: string, tempPath: string, size: number, userId: string, rev: number, sha256: string): Promise<Stored> {
  const filename = `${crypto.randomBytes(16).toString('hex')}${path.extname(name)}`;
  const plain = { is_chunked: false, telegram_file_id: '', telegram_message_id: '' };
  if (localUploadDir && file.temp_file_path) {
    const at = path.join(localUploadDir, `${file.slug}.${rev}-${crypto.randomBytes(4).toString('hex')}`);
    await fs.copyFile(tempPath, at);
    return { set: { ...plain, temp_file_path: at }, undo: () => fs.unlink(at) };
  }
  if (file.storage_mode === 'secure') {
    const user = await User.findById(userId).select('telegram_session channel_id').lean();
    const session = user?.telegram_session, channelId = user?.channel_id;
    if (!session || !channelId) throw new Refused(409, { error: 'Reconnect Telegram to save this note.', code: 'telegram_reconnect' });
    // Labelled like any upload, so "bring back files from Telegram" knows whose it is.
    const caption = buildCaption({ slug: file.slug, index: 0, total: 1, partSize: size, partSha256: sha256, fileSize: size, fileSha256: sha256, name: file.name, proof: proofFor(channelId, file.slug) });
    const [part] = await send.toChannel({
      sessionStr: session, channelId, accessHash: knownAccessHash(userId, channelId), filePath: tempPath, filename, mimetype: file.mimetype, fileSize: size,
      job: `${file.slug}:${rev}:${sha256.slice(0, 16)}`, totalParts: 1, parts: [{ index: 0, offset: 0, size, sha256, caption }],
    }).catch((err) => {
      if (isLoginDead(err) || classifyUploadError(err).kind === 'channel_missing') throw new Refused(409, { error: 'Reconnect Telegram to save this note.', code: 'telegram_reconnect' });
      throw err;
    });
    if (!part?.message_id) throw new Error('Telegram did not return the stored message.');
    return {
      set: { ...plain, telegram_file_id: part.file_id, telegram_message_id: part.message_id, channel_id: channelId },
      undo: async () => {
        const key = `undo:${filename}`;
        await FileChunk.create({ file_slug: key, chunk_index: 0, telegram_file_id: part.file_id, telegram_message_id: part.message_id, size });
        const client = await acquireClient(session);
        try { await deleteStored(client, [channelId], { slug: key, is_chunked: true }); } finally { releaseClient(session); await FileChunk.deleteMany({ file_slug: key }); }
      },
    };
  }
  const info = await uploadViaStandardQueue(tempPath, filename, file.mimetype);
  if (!info?.file_id) throw new Error('Upload did not return a file_id.');
  return { set: { ...plain, telegram_file_id: info.file_id, telegram_message_id: info.message_id }, undo: () => deleteBotMessage(info.message_id) };
}

async function pointsAt(slug: string, set: Record<string, unknown>): Promise<boolean> {
  const now: any = await File.findOne({ slug }).select('temp_file_path telegram_message_id').lean();
  return !!now && (set.temp_file_path ? now.temp_file_path === set.temp_file_path : now.telegram_message_id === set.telegram_message_id);
}

/** List the note's current bytes as version `rev`, so they outlive the save that replaces them. Safe to repeat. */
async function keepVersion(file: any, row: { name: string }, userId: string, rev: number): Promise<void> {
  const key = versionKey(file.slug, rev), now = new Date();
  const words = (await NoteText.findOne({ _id: file.slug, rev }).select('words').lean())?.words;
  const parts = file.temp_file_path ? [] : file.is_chunked
    ? (await FileChunk.find({ file_slug: file.slug }).lean()).map((c) => ({ chunk_index: c.chunk_index, telegram_file_id: c.telegram_file_id, telegram_message_id: c.telegram_message_id, size: c.size }))
    : [{ chunk_index: 0, telegram_file_id: file.telegram_file_id, telegram_message_id: file.telegram_message_id, size: file.size }];
  for (const p of parts) await FileChunk.updateOne({ file_slug: key, chunk_index: p.chunk_index }, { $set: p }, { upsert: true });
  await NoteVersion.updateOne({ slug: file.slug, rev }, { $set: {
    user_id: userId, saved_at: file.edited_at ?? file.created_at, replaced_at: now, purge_at: versionPurgeDate(now.getTime()),
    name: row.name, size: file.size, words, storage_mode: file.storage_mode, part_transport: file.part_transport, channel_id: file.channel_id, path: file.temp_file_path, storage_ref: file.storage_ref,
  } }, { upsert: true });
}

router.post('/notes/:slug', heavyLimiter, signedIn('Your changes weren’t saved. The old note is still there.', async (req, res, auth) => {
  const { slug } = req.params, base = Number(req.body?.base);
  const upload = (req as any).files?.file, sent = Array.isArray(upload) ? upload[0] : upload;
  if (!sent?.tempFilePath || !Number.isInteger(base) || base < 0) throw new Refused(400, { error: 'Nothing to save.' });
  if (!sent.size) throw new Refused(400, { error: 'A note can’t be empty.', code: 'empty_file' });
  if (sent.size > NOTES.bytes) throw new Refused(413, { error: `Notes can be up to ${NOTES.bytes / 1024 ** 2} MB.`, code: 'too_large' });
  const enc = req.body.enc ? cleanEnc(req.body.enc) : null;

  const out = await oneSave(slug, async () => {
    await finishSave(slug); // of a server that stopped halfway
    const { row, file, sealed } = await ownNote(slug, auth.id, true);
    if (sealed !== !!enc) throw new Refused(400, { error: sealed ? 'This note is encrypted. Edit it in the VoidBox app.' : 'Bad encrypted data.', code: sealed ? 'encrypted' : undefined });
    // The same file key as before, or the passphrase its people were given would stop working.
    if (enc && row.enc && sameKey(enc.head) !== sameKey(row.enc.head)) throw new Refused(400, { error: 'Bad encrypted data.' });
    const rev = file.note_rev ?? 0;
    if (rev !== base) throw changed(file);
    if (await NoteVersion.countDocuments({ slug }) >= NOTES.versions) {
      // Over the limit the oldest goes with the next clean-up.
      const oldest = await NoteVersion.findOne({ slug, purge_at: { $gt: new Date() } }).sort({ rev: 1 }).select('rev').lean();
      if (oldest) await NoteVersion.updateOne({ slug, rev: oldest.rev }, { $set: { purge_at: new Date() } });
    }
    const name = sealed ? null : noteName(req.body.name);
    const bytes = await fs.readFile(sent.tempFilePath);
    if (enc && bytes.subarray(0, 76).toString('base64') !== enc.head) throw new Refused(400, { error: 'Bad encrypted data.' });
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const stored = await store(file, name ?? row.name, sent.tempFilePath, bytes.length, auth.id, rev + 1, sha256);
    try {
      await keepVersion(file, row, auth.id, rev);
      // Moved to Trash or deleted while the bytes were on their way.
      await ownNote(slug, auth.id, true);
      const edited_at = new Date();
      const saving: PendingRow = { size: bytes.length, ...(name && { name }), ...(enc && { enc }), ...(file.sha256 && { sha256 }) };
      const done = await File.updateOne({ slug, note_rev: rev ? rev : { $in: [null, 0] } }, {
        $set: { ...stored.set, size: bytes.length, note_rev: rev + 1, edited_at, saving, ...(name && { name }), ...(file.sha256 && { sha256 }) },
        // The new bytes are this note's alone; the old ones may still be a copy's, which their version says.
        $unset: { part_transport: 1, total_chunks: 1, tg_filename: 1, storage_ref: 1 },
      }).catch(async (err) => {
        // The database may have done it and only the answer got lost.
        if (await pointsAt(slug, stored.set)) return { modifiedCount: 1 };
        throw err;
      });
      if (!done.modifiedCount) throw changed(await File.findOne({ slug }).select('note_rev edited_at').lean());
      // From here on the note is saved: what is left only tidies up, and is repeated at the next start.
      const late = (what: string) => (err: any) => { console.error(`[notes] ${slug}: ${what}:`, err?.message || err); return null; };
      await finishSave(slug).catch(late('owner row'));
      const text = sealed ? null : await saveNoteText(slug, auth.id, name ?? row.name, bytes, rev + 1).catch(late('search text'));
      return { rev: rev + 1, edited_at, size: bytes.length, ...(name && { name }), ...(text && { title: text.title, words: text.words }) };
    } catch (err) {
      // Never the bytes the note points at. When that can't be told, they stay where they are.
      if (await pointsAt(slug, stored.set).catch(() => true)) throw err;
      await stored.undo().catch((e: any) => console.warn(`[notes] ${slug}: unused bytes left behind:`, e?.message || e));
      throw err;
    }
  });
  res.json(out);
}));

/** The part of a sealed header that decides the file's key: its id and salt (frontend/src/lib/vault/crypto.ts). */
const sameKey = (head: string) => Buffer.from(head, 'base64').subarray(0, 56).toString('base64');
const noteName = (v: unknown): string | null => { const n = shownName(typeof v === 'string' ? v.replace(/\.txt$/i, '') : ''); return n ? `${n.slice(0, 196)}.txt` : null; };

router.get('/notes/:slug/versions', libraryLimiter, signedIn('Could not load the versions.', async (req, res, auth) => {
  const { file } = await ownNote(req.params.slug, auth.id, false);
  const rev = file.note_rev ?? 0;
  const [old, text] = await Promise.all([
    NoteVersion.find({ slug: file.slug, rev: { $lt: rev }, purge_at: { $gt: new Date() } }).sort({ rev: -1 }).lean(),
    NoteText.findById(file.slug).select('words').lean(),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ versions: [
    { rev, saved_at: file.edited_at ?? file.created_at, size: file.size, words: text?.words ?? null, current: true },
    ...old.map((v) => ({ rev: v.rev, saved_at: v.saved_at, size: v.size, words: v.words ?? null, name: v.name, until: v.purge_at })),
  ] });
}));

/** A stored version, as the reader of whole files takes it. */
const asFile = (v: INoteVersion, mimetype: string) => ({
  slug: versionKey(v.slug, v.rev), size: v.size, mimetype, storage_mode: v.storage_mode, tg_upload_status: 'done', temp_file_path: v.path,
  is_chunked: true, part_transport: v.part_transport, channel_id: v.channel_id,
});
router.get('/notes/:slug/versions/:rev', heavyLimiter, signedIn('Could not open this version.', async (req, res, auth) => {
  const { file } = await ownNote(req.params.slug, auth.id, false);
  const rev = Number(req.params.rev);
  const v = Number.isInteger(rev) && rev < (file.note_rev ?? 0) ? await NoteVersion.findOne({ slug: file.slug, rev, purge_at: { $gt: new Date() } }).lean() : null;
  if (!v) throw new Refused(404, { error: 'This version is no longer kept.', code: 'version_gone' });
  const stored: any = asFile(v, file.mimetype);
  // One stored message is read by its number, as the note itself was.
  if (v.storage_mode === 'secure' && !v.path) stored.telegram_message_id = (await FileChunk.findOne({ file_slug: stored.slug, chunk_index: 0 }).lean())?.telegram_message_id;
  const bytes = await readDrop(stored, 'owner', auth);
  res.setHeader('Content-Type', file.mimetype === ENC_MIME ? 'application/octet-stream' : 'text/plain; charset=utf-8');
  protectBytes(res, file.mimetype === ENC_MIME ? 'application/octet-stream' : 'text/plain');
  res.setHeader('Cache-Control', 'no-store');
  res.end(bytes);
}));

router.get('/note-search', libraryLimiter, signedIn('Could not search your notes.', async (req, res, auth) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
  res.setHeader('Cache-Control', 'no-store');
  res.json({ notes: q.length < 2 ? [] : await searchNotes(auth.id, q) });
}));

export default router;
