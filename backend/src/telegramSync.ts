/**
 * telegramSync.ts — keep My Drops and the user's own Telegram in step.
 *   POST /telegram/sync     {manual?}               files posted straight into the VoidBox channel become drops;
 *                                                   drops whose message is gone are marked (never deleted)
 *   GET  /telegram/chats                            Saved Messages, channels and groups to import from
 *   GET  /telegram/files    ?chat=&before=          files in one of them, newest first
 *   POST /telegram/import   {chat, ids, folder_id?} copy them into the VoidBox channel (Telegram copies, no re-upload)
 *   POST /telegram/rebuild                          read the whole channel and bring back drops missing here
 *   GET  /telegram/status                           last sync + rebuild progress
 *
 * Every drop made here points at a message in the VoidBox channel, so opening and deleting it works like any
 * Secure drop and never touches the original message in another chat.
 */
import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import mongoose, { Schema } from 'mongoose';
import rateLimit from './rateStore.js';
import bigInt from 'big-integer';
import { Api, utils, type TelegramClient } from 'telegram';
import { callerKey, extractAuth } from './jwtAuth.js';
import { File, FileChunk, User, UserFile } from './models.js';
import { inputChannelPeer } from './telegram.js';
import { acquireClient, invalidateClient, releaseClient } from './telegramPool.js';
import { buildCaption, classifyUploadError, isLoginDead, parseCaption } from './uploadIntegrity.js';
import { proofFor, provenHere } from './captionProof.js';
import { shownName } from './shownText.js';
import { recoverChannel } from './channelRecovery.js';
import { resolveFolderTarget } from './folders.js';
import { ENC_MIME, ENC_NAME, PLAIN_IN_VAULT } from './vault.js';
import { LOCAL_DEV } from './mode.js';
import { FairQueue, QueueFull } from './fairQueue.js';
import { TELEGRAM } from './limits.js';

const PAGE = 100;
/** One sync request works at most this long, then answers {more: true} and the app asks again. */
const SYNC_BUDGET_MS = 15_000;
/** Checking every drop's message costs a request per 100 drops: by itself only this often. */
const MISSING_CHECK_EVERY_MS = 6 * 60 * 60_000;
const OPEN_SYNC_EVERY_MS = 60_000;
export const MAX_IMPORT = 10;

/** How far a channel has been read: every message up to last_id was looked at. */
interface ITgSync { _id: string; user_id: string; channel_id: number; last_id: number; checked_at?: Date; /** An unfinished check goes on after this drop. */ check_from?: string }
const TgSync = mongoose.model<ITgSync>('TgSync', new Schema<ITgSync>({
  _id: { type: String, required: true }, // <user>:<channel>
  user_id: { type: String, required: true },
  channel_id: { type: Number, required: true },
  last_id: { type: Number, default: 0 },
  checked_at: { type: Date },
  check_from: { type: String },
}));

// ── What a message holds ──────────────────────────────────────────────────────────────────────
export interface TgFile { id: number; name: string; size: number; mimetype: string; date: Date; doc: string; tags: string[]; inline?: string }

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
  'video/x-matroska': 'mkv', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/flac': 'flac', 'application/pdf': 'pdf', 'application/zip': 'zip', 'text/plain': 'txt',
};
/** Multi-part uploads are stored as plain bytes; their type comes back from the name. */
const mimeByName = (name: string) => {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return Object.keys(EXT).find((m) => EXT[m] === ext) ?? 'application/octet-stream';
};
const cleanName = shownName;
const stamp = (d: Date) => d.toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');

export function captionTags(text: string | undefined): string[] {
  return [...new Set([...(text ?? '').matchAll(/(?:^|\s)#([\p{L}\p{N}_-]{1,60})/gu)].map((m) => m[1]))].slice(0, 12);
}

/** Bytes of one stored photo size (the largest is what a download gets). */
const photoBytes = (s: any): number => Number(s?.size ?? (s?.sizes?.length ? Math.max(...s.sizes) : 0));

/** The file in a message, or null (text, sticker, poll, link preview, self-destructing media...). */
export function fileOf(m: any): TgFile | null {
  if (m?.className !== 'Message' || !m.media || m.media.ttlSeconds) return null;
  const date = new Date(m.date * 1000);
  const base = { id: m.id as number, date, tags: captionTags(m.message) };
  if (m.media.className === 'MessageMediaPhoto' && m.media.photo?.className === 'Photo') {
    const size = photoBytes(m.media.photo.sizes?.at(-1));
    if (!size) return null;
    return { ...base, name: `photo_${stamp(date)}.jpg`, size, mimetype: 'image/jpeg', doc: String(m.media.photo.id), inline: strippedThumb(m.media.photo.sizes) };
  }
  const d = m.media.className === 'MessageMediaDocument' ? m.media.document : null;
  if (d?.className !== 'Document') return null;
  const attr = (name: string) => d.attributes?.find((a: any) => a.className === `DocumentAttribute${name}`);
  if (attr('Sticker') || attr('CustomEmoji')) return null;
  const mimetype = String(d.mimeType || 'application/octet-stream').slice(0, 255);
  let name = cleanName(attr('Filename')?.fileName ?? '');
  if (!name) {
    const audio = attr('Audio');
    const title = audio && !audio.voice ? cleanName([audio.performer, audio.title].filter(Boolean).join(' - ')) : '';
    const kind = audio?.voice ? 'voice' : mimetype.split('/')[0].replace('application', 'file');
    name = `${title || `${kind}_${stamp(date)}`}.${EXT[mimetype] ?? 'bin'}`;
  }
  return { ...base, name, size: Number(d.size), mimetype, doc: String(d.id), inline: strippedThumb(d.thumbs) };
}

/** The ~1 KB blurred preview Telegram puts in the message itself. */
function strippedThumb(sizes: any[] | undefined): string | undefined {
  const s = sizes?.find((x) => x?.className === 'PhotoStrippedSize');
  if (!s) return undefined;
  try { return `data:image/jpeg;base64,${Buffer.from((utils as any).strippedPhotoToJpg(Buffer.from(s.bytes))).toString('base64')}`; } catch { return undefined; }
}

/** VoidBox's own uploads from before captions existed: random hex names. Never taken for the user's files. */
export const isUnlabelledUpload = (name: string) => /^[0-9a-f]{32}(\.[^.]*)?$/i.test(name);

/** A small preview from Telegram's own thumbnail. Best effort: a drop without one is fine. */
async function thumbOf(client: TelegramClient, m: any, inline?: string): Promise<string | undefined> {
  const sizes: any[] = m.media?.photo?.sizes ?? m.media?.document?.thumbs ?? [];
  const pick = sizes.filter((s) => /^PhotoSize(Progressive)?$/.test(s?.className) && Math.max(s.w, s.h) <= 480).at(-1);
  if (!pick) return inline;
  let timer: NodeJS.Timeout | undefined;
  try {
    const buf = await Promise.race([
      client.downloadMedia(m, { thumb: pick.type }) as Promise<Buffer>,
      new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), 6000); }),
    ]);
    return buf?.length && buf.length < 190_000 ? `data:image/jpeg;base64,${buf.toString('base64')}` : inline;
  } catch { return inline; } finally { clearTimeout(timer); }
}

// ── Drops ─────────────────────────────────────────────────────────────────────────────────────
/** Which of these channel messages some drop already uses (whole files, parts, copies, old rows without a channel id). */
async function usedMessages(channelId: number, ids: number[]): Promise<Set<number>> {
  const telegram_message_id = { $in: ids.map(String) };
  const here = { storage_mode: 'secure' as const, channel_id: { $in: [channelId, null] } };
  const [whole, parts] = await Promise.all([
    File.find({ telegram_message_id, ...here } as any).select('telegram_message_id').lean(),
    FileChunk.find({ telegram_message_id }).select('file_slug telegram_message_id').lean(),
  ]);
  const owners = parts.length ? new Set(await File.find({ slug: { $in: parts.map((p) => p.file_slug) }, ...here } as any).distinct('slug')) : new Set();
  return new Set([...whole, ...parts.filter((p) => owners.has(p.file_slug))].map((x) => Number(x.telegram_message_id)));
}

interface NewDrop {
  userId: string; channelId: number; name: string; size: number; mimetype: string; created_at: Date;
  parts: { messageId: number; doc: string; size: number; sha256?: string }[];
  slug?: string; sha256?: string; tags?: string[]; thumbnail?: string; folder_id?: string | null; tg_source?: string;
}
async function createDrop(d: NewDrop): Promise<string> {
  const slug = d.slug ?? crypto.randomBytes(12).toString('base64url');
  const many = d.parts.length > 1;
  // An encrypted drop coming back: the app reads its real name from the file's own sealed header.
  let claimed: unknown;
  const common = { name: d.name, size: d.size, mimetype: ENC_NAME.test(d.name) ? ENC_MIME : d.mimetype, slug, storage_mode: 'secure' as const, created_at: d.created_at, ...(d.sha256 && { sha256: d.sha256 }) };
  try {
    // The File row claims the address: two accounts can't both get it, and what is undone below is only this drop's.
    claimed = (await File.create({
      ...common, uploader_ip: 'telegram', access: 'restricted', tg_upload_status: 'done', channel_id: d.channelId, tg_source: d.tg_source,
      telegram_file_id: many ? '' : d.parts[0].doc, telegram_message_id: many ? '' : String(d.parts[0].messageId),
      ...(many && { is_chunked: true, total_chunks: d.parts.length, part_transport: 'mtproto' }),
    }))._id;
    if (many) {
      await FileChunk.insertMany(d.parts.map((p, i) => ({ file_slug: slug, chunk_index: i, telegram_file_id: p.doc, telegram_message_id: String(p.messageId), size: p.size, sha256: p.sha256 })));
    }
    await UserFile.create({ ...common, user_id: d.userId, tags: d.tags ?? [], thumbnail: d.thumbnail, folder_id: d.folder_id ?? null, type: 'file' });
  } catch (err) {
    if (claimed) await Promise.allSettled([FileChunk.deleteMany({ file_slug: slug }), File.deleteOne({ _id: claimed } as any)]);
    throw err;
  }
  return slug;
}

/** Make drops of the user's own files on one page of channel messages. Returns how many. */
async function adopt(client: TelegramClient, userId: string, channelId: number, msgs: any[]): Promise<number> {
  const found = msgs.map((m) => ({ m, f: fileOf(m) }))
    .filter((x): x is { m: any; f: TgFile } => !!x.f && !parseCaption(x.m.message) && !isUnlabelledUpload(x.f.name));
  if (!found.length) return 0;
  const used = await usedMessages(channelId, found.map((x) => x.f.id));
  const fresh = found.filter((x) => !used.has(x.f.id));
  for (let i = 0; i < fresh.length; i += 4) {
    await Promise.all(fresh.slice(i, i + 4).map(async ({ m, f }) => createDrop({
      userId, channelId, name: f.name, size: f.size, mimetype: f.mimetype, created_at: f.date, tags: f.tags,
      thumbnail: await thumbOf(client, m, f.inline), parts: [{ messageId: f.id, doc: f.doc, size: f.size }],
    })));
  }
  return fresh.length;
}

/** The next page of a channel after `after`, oldest first. */
const pageAfter = async (client: TelegramClient, peer: any, after: number): Promise<any[]> =>
  ((await client.getMessages(peer, { limit: PAGE, minId: after, reverse: true })) as any[]).filter((m) => m?.id > after);

const saveProgress = (userId: string, channelId: number, last_id: number) =>
  TgSync.updateOne({ _id: `${userId}:${channelId}` }, { $set: { user_id: userId, channel_id: channelId }, $max: { last_id } }, { upsert: true });

/**
 * Drops whose Telegram message was deleted get tg_missing; ones that are back lose it. Goes through the
 * drops in order until `until`, and on from there the next time (`more`).
 */
export async function markMissing(client: TelegramClient, peer: any, userId: string, channelId: number, from: string | undefined, until: number): Promise<{ missing: number; more: boolean }> {
  const slugs = (await UserFile.find({ user_id: userId, storage_mode: 'secure', ...(from && { slug: { $gt: from } }) }).distinct('slug') as string[]).sort();
  const key = { _id: `${userId}:${channelId}` }, who = { user_id: userId, channel_id: channelId };
  let missing = 0;
  for (let i = 0; i < slugs.length; i += PAGE) {
    if (Date.now() > until) {
      await TgSync.updateOne(key, { $set: { ...who, check_from: slugs[i - 1] ?? from } }, { upsert: true });
      return { missing, more: true };
    }
    missing += await checkDrops(client, peer, userId, channelId, slugs.slice(i, i + PAGE));
  }
  await TgSync.updateOne(key, { $set: { ...who, checked_at: new Date() }, $unset: { check_from: 1 } }, { upsert: true });
  return { missing, more: false };
}

async function checkDrops(client: TelegramClient, peer: any, userId: string, channelId: number, slugs: string[]): Promise<number> {
  const files = await File.find({ slug: { $in: slugs }, channel_id: channelId, tg_upload_status: 'done' }).select('slug is_chunked telegram_message_id').lean();
  const chunks = await FileChunk.find({ file_slug: { $in: files.filter((f) => f.is_chunked).map((f) => f.slug) } }).select('file_slug telegram_message_id').lean();
  const refs = [
    ...files.filter((f) => !f.is_chunked).map((f) => ({ slug: f.slug, id: Number(f.telegram_message_id) })),
    ...chunks.map((c) => ({ slug: c.file_slug, id: Number(c.telegram_message_id) })),
  ].filter((r) => r.id > 0);
  const ids = [...new Set(refs.map((r) => r.id))];
  const gone = new Set<number>(), there = new Set<number>();
  for (let i = 0; i < ids.length; i += PAGE) {
    const r: any = await client.invoke(new Api.channels.GetMessages({ channel: peer, id: ids.slice(i, i + PAGE).map((id) => new Api.InputMessageID({ id })) }));
    // Only what Telegram answered counts: "empty" is deleted, silence means nothing.
    for (const m of r.messages ?? []) (m.className === 'MessageEmpty' ? gone : there).add(Number(m.id));
  }
  const lost = new Set(refs.filter((r) => gone.has(r.id)).map((r) => r.slug));
  const back = [...new Set(refs.filter((r) => there.has(r.id)).map((r) => r.slug))].filter((s) => !lost.has(s));
  await UserFile.updateMany({ user_id: userId, slug: { $in: back }, tg_missing: { $ne: null } }, { $unset: { tg_missing: 1 } });
  const marked = await UserFile.updateMany({ user_id: userId, slug: { $in: [...lost] }, tg_missing: null }, { $set: { tg_missing: new Date() } });
  await File.updateMany({ slug: { $in: [...lost] } }, { $unset: { tg_source: 1 } }); // can be imported again
  return marked.modifiedCount;
}

// ── Per user ──────────────────────────────────────────────────────────────────────────────────
class NotLinked extends Error {}
class Busy extends Error {}

async function linked(userId: string): Promise<{ session: string; channelId: number; channels: number[] }> {
  const u: any = await User.findById(userId).select('telegram_session channel_id channel_ids').lean();
  if (!u?.telegram_session || !u.channel_id) throw new NotLinked();
  return { session: u.telegram_session, channelId: u.channel_id, channels: [...new Set<number>([u.channel_id, ...(u.channel_ids ?? [])])] };
}

async function withClient<T>(session: string, fn: (client: TelegramClient) => Promise<T>): Promise<T> {
  try {
    return await fn(await acquireClient(session));
  } catch (err) {
    if (isLoginDead(err)) await invalidateClient(session);
    throw err;
  } finally { releaseClient(session); }
}

/** Sync, import and rebuild of one account take turns, so a message never becomes two drops. A few accounts
 *  at once; an account with several requests in line already is told to wait. */
const reading = new FairQueue(TELEGRAM.reading);
const inTurn = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  reading.run(userId, fn).catch((err) => { throw err instanceof QueueFull ? new Busy() : err; });

/** Run on each channel the user has had. One that is gone or belongs to another account is passed over. */
async function eachChannel(client: TelegramClient, channels: number[], fn: (peer: any, channelId: number) => Promise<void>): Promise<void> {
  for (const id of channels) {
    try {
      await fn(await inputChannelPeer(client, id), id);
    } catch (err) {
      if (classifyUploadError(err).kind !== 'channel_missing') throw err;
    }
  }
}

export interface SyncResult { added: number; missing: number; more: boolean; synced_at: Date }
const syncing = new Map<string, Promise<SyncResult>>();
/** Asking again while a sync is running or in line gets that one's answer. */
export function syncUser(userId: string, opts: { manual?: boolean } = {}): Promise<SyncResult> {
  const now = syncing.get(userId);
  if (now) return now;
  const run = readChannels(userId, opts).finally(() => syncing.delete(userId));
  syncing.set(userId, run);
  return run;
}
function readChannels(userId: string, opts: { manual?: boolean }): Promise<SyncResult> {
  return inTurn(userId, async () => {
    const { session, channels } = await linked(userId);
    const until = Date.now() + SYNC_BUDGET_MS;
    const out: SyncResult = { added: 0, missing: 0, more: false, synced_at: new Date() };
    await withClient(session, (client) => eachChannel(client, channels, async (peer, channelId) => {
      if (Date.now() > until) { out.more = true; return; }
      const saved = await TgSync.findById(`${userId}:${channelId}`).lean();
      let last = saved?.last_id ?? 0;
      for (;;) {
        const msgs = await pageAfter(client, peer, last);
        if (!msgs.length) break;
        out.added += await adopt(client, userId, channelId, msgs);
        last = Math.max(...msgs.map((m) => m.id));
        await saveProgress(userId, channelId, last);
        if (Date.now() > until) { out.more = true; return; }
      }
      const checked = saved?.checked_at ? new Date(saved.checked_at).getTime() : 0;
      if (opts.manual || saved?.check_from || Date.now() - checked > MISSING_CHECK_EVERY_MS) {
        const r = await markMissing(client, peer, userId, channelId, saved?.check_from, until);
        out.missing += r.missing;
        out.more ||= r.more;
      }
    }));
    if (!out.more) await User.updateOne({ _id: userId }, { $set: { tg_synced_at: out.synced_at } });
    if (out.added || out.missing) console.log(`[tg-sync] user=${userId} | added ${out.added} | missing ${out.missing}${out.more ? ' | more to read' : ''}`);
    return out;
  });
}

/** Cron: people who opened VoidBox in the last week get their channel read without having to come back. */
export async function syncActiveUsers(now = Date.now()): Promise<void> {
  const users = await User.find({
    telegram_session: { $ne: null }, channel_id: { $ne: null },
    tg_opened_at: { $gt: new Date(now - 7 * 24 * 60 * 60_000) },
    $or: [{ tg_synced_at: null }, { tg_synced_at: { $lt: new Date(now - 25 * 60_000) } }],
  } as any).select('_id').lean();
  for (const u of users) {
    if (rebuilding(String(u._id))) continue;
    await syncUser(String(u._id)).catch((err) => console.warn(`[tg-sync] cron | user=${u._id} | ${err?.errorMessage || err?.message}`));
  }
}

// ── Rebuild ───────────────────────────────────────────────────────────────────────────────────
interface Rebuild {
  state: 'running' | 'done' | 'failed'; scanned: number; restored: number; added: number;
  /** Labelled drops with parts missing in Telegram, and old uploads that carry no label: left alone. */
  incomplete: number; unlabelled: number; error?: string; code?: string; ended_at?: Date;
}
const rebuilds = new Map<string, Rebuild>();
const rebuilding = (userId: string) => rebuilds.get(userId)?.state === 'running';

interface Part { messageId: number; doc: string; size: number; sha256: string }
interface Labelled { slug: string; proof?: string; total: number; size: number; sha256: string; name: string; mimetype: string; date: Date; parts: Map<number, Part> }
const SHA256 = /^[0-9a-f]{64}$/;

/** Reads a stored message's file and hashes it, without keeping it. */
async function hashMessage(client: TelegramClient, peer: any, messageId: number, whole: crypto.Hash): Promise<string> {
  const [m] = await client.getMessages(peer, { ids: [messageId] }) as any[];
  const part = crypto.createHash('sha256');
  for await (const chunk of client.iterDownload({ file: m.media, requestSize: 512 * 1024 })) { part.update(chunk as Buffer); whole.update(chunk as Buffer); }
  return part.digest('hex');
}

/**
 * Compares a drop's stored parts with the hashes in its labels. 'unchecked' when the labels hold none
 * (imports) or this rebuild has read enough; such a drop comes back without a hash, so nothing relies on it.
 */
async function checkHashes(client: TelegramClient, peer: any, d: Labelled, parts: Part[], left: { bytes: number; until: number }): Promise<'same' | 'different' | 'unchecked'> {
  if (!SHA256.test(d.sha256) || parts.some((p) => !SHA256.test(p.sha256))) return 'unchecked';
  if (parts.length === 1 && parts[0].sha256 !== d.sha256) return 'different';
  if (d.size > left.bytes || Date.now() > left.until) return 'unchecked';
  left.bytes -= d.size;
  const whole = crypto.createHash('sha256');
  for (const p of parts) if (await hashMessage(client, peer, p.messageId, whole) !== p.sha256) return 'different';
  return whole.digest('hex') === d.sha256 ? 'same' : 'different';
}

async function rebuild(userId: string, job: Rebuild): Promise<void> {
  const { session, channels } = await linked(userId);
  const left = { bytes: TELEGRAM.rebuildCheck.bytes, until: Date.now() + TELEGRAM.rebuildCheck.ms };
  await withClient(session, (client) => eachChannel(client, channels, async (peer, channelId) => {
    const drops = new Map<string, Labelled>();
    let last = 0;
    for (;;) {
      const msgs = await pageAfter(client, peer, last);
      if (!msgs.length) break;
      job.added += await adopt(client, userId, channelId, msgs);
      const files = msgs.map((m) => ({ c: parseCaption(m.message), f: fileOf(m) })).filter((x): x is { c: ReturnType<typeof parseCaption>; f: TgFile } => !!x.f);
      const used = await usedMessages(channelId, files.map((x) => x.f.id));
      for (const { c, f } of files) {
        if (used.has(f.id)) continue;
        if (!c) { if (isUnlabelledUpload(f.name)) job.unlabelled++; continue; }
        // The caption is text anybody in the channel can edit: only well-formed ones count.
        if (!/^[\w-]{16}$/.test(c.slug) || !(c.total >= 1 && c.total <= 10_000) || !(c.index >= 0 && c.index < c.total) || c.partSize !== f.size) { job.unlabelled++; continue; }
        // Parts belong together only when their labels agree on the whole file.
        const key = [c.slug, c.total, c.fileSize, c.fileSha256].join('|');
        const d = drops.get(key) ?? { slug: c.slug, proof: c.proof, total: c.total, size: c.fileSize, sha256: c.fileSha256, name: cleanName(c.name ?? '') || f.name, mimetype: f.mimetype, date: f.date, parts: new Map() };
        d.parts.set(c.index, { messageId: f.id, doc: f.doc, size: f.size, sha256: c.partSha256 });
        drops.set(key, d);
      }
      last = Math.max(...msgs.map((m) => m.id));
      job.scanned += msgs.length;
    }
    // An edited note is in the channel once per version, all under its one address: the newest whole one comes back, the others find the address taken.
    const lastPart = (d: Labelled) => Math.max(...[...d.parts.values()].map((p) => p.messageId));
    const sizeOf = new Map<string, number>();
    for (const d of drops.values()) sizeOf.set(d.slug, Math.min(d.size, sizeOf.get(d.slug) ?? Infinity));
    for (const d of [...drops.values()].sort((a, b) => sizeOf.get(a.slug)! - sizeOf.get(b.slug)! || (a.slug === b.slug ? lastPart(b) - lastPart(a) : a.slug < b.slug ? -1 : 1))) {
      const found = Array.from({ length: d.total }, (_, i) => d.parts.get(i));
      if (found.some((p) => !p) || found.reduce((n, p) => n + p!.size, 0) !== d.size) { job.incomplete++; continue; }
      if (await File.exists({ slug: d.slug }) || await UserFile.exists({ slug: d.slug })) continue; // still being stored, or another account's
      const parts = found as Part[];
      const hashes = await checkHashes(client, peer, d, parts, left);
      if (hashes === 'different') { job.incomplete++; continue; }
      await createDrop({
        userId, channelId, name: d.name, size: d.size, created_at: d.date,
        // Its old address only when the label proves that it was this channel's; otherwise a new one.
        ...(provenHere(channelId, d.slug, d.proof) && { slug: d.slug }),
        ...(hashes === 'same' && { sha256: d.sha256 }),
        mimetype: d.mimetype === 'application/octet-stream' ? mimeByName(d.name) : d.mimetype,
        parts: parts.map((p) => ({ ...p, sha256: hashes === 'same' ? p.sha256 : undefined })),
      });
      job.restored++;
    }
    await saveProgress(userId, channelId, last);
  }));
}

// ── Import ────────────────────────────────────────────────────────────────────────────────────
/** 'me' = Saved Messages, c<id> = channel or supergroup, g<id> = small group. */
async function sourcePeer(client: TelegramClient, chat: string): Promise<{ peer: any; locked: boolean } | null> {
  if (chat === 'me') return { peer: new Api.InputPeerSelf(), locked: false };
  const m = /^([cg])(\d{1,15})$/.exec(chat);
  if (!m) return null;
  const peer = m[1] === 'c' ? await inputChannelPeer(client, Number(m[2])) : new Api.InputPeerChat({ chatId: bigInt(m[2]) });
  return { peer, locked: Boolean((await client.getEntity(peer) as any)?.noforwards) };
}
const sourceKey = (userId: string, chat: string, id: number) => `${userId}:${chat}:${id}`;

function sentMessage(updates: any, randomId: string): number | null {
  const list: any[] = updates?.updates ?? [];
  return list.find((u) => u?.className === 'UpdateMessageID' && String(u.randomId) === randomId)?.id
    ?? list.find((u) => u?.className === 'UpdateNewChannelMessage')?.message?.id ?? null;
}

interface ImportResult { id: number; ok: boolean; slug?: string; already?: boolean; error?: string }
async function importFiles(userId: string, chat: string, ids: number[], folder_id: string | null): Promise<{ results: ImportResult[]; retry_after?: number }> {
  let { session, channelId } = await linked(userId);
  const results: ImportResult[] = [];
  return withClient(session, async (client) => {
    const src = await sourcePeer(client, chat);
    if (!src) return { results: ids.map((id) => ({ id, ok: false, error: 'This chat can’t be opened.' })) };
    const msgs = (await client.getMessages(src.peer, { ids })) as any[];
    let recovered = false;
    for (const id of ids) {
      const had = await File.findOne({ tg_source: sourceKey(userId, chat, id) }).select('slug').lean();
      if (had) { results.push({ id, ok: true, slug: had.slug, already: true }); continue; }
      const m = msgs.find((x) => x?.id === id);
      const f = fileOf(m);
      if (!f) { results.push({ id, ok: false, error: 'This message no longer holds a file.' }); continue; }
      if (src.locked || m.noforwards) { results.push({ id, ok: false, error: 'This chat doesn’t allow copying its files.' }); continue; }
      const slug = crypto.randomBytes(12).toString('base64url');
      const media = m.media.photo
        ? new Api.InputMediaPhoto({ id: new Api.InputPhoto({ id: m.media.photo.id, accessHash: m.media.photo.accessHash, fileReference: m.media.photo.fileReference }) })
        : new Api.InputMediaDocument({ id: new Api.InputDocument({ id: m.media.document.id, accessHash: m.media.document.accessHash, fileReference: m.media.document.fileReference }) });
      // Labelled like an upload (no hashes: the bytes never pass through here), so Rebuild can bring it back.
      const send = async () => {
        const message = buildCaption({ slug, index: 0, total: 1, partSize: f.size, partSha256: '', fileSize: f.size, fileSha256: '', name: f.name, proof: proofFor(channelId, slug) });
        const randomId = bigInt((crypto.randomBytes(8).readBigUInt64BE() & 0x7fffffffffffffffn).toString());
        return sentMessage(await client.invoke(new Api.messages.SendMedia({ peer: await inputChannelPeer(client, channelId), media, message, randomId, silent: true })), String(randomId));
      };
      try {
        const messageId = await send().catch(async (err) => {
          if (classifyUploadError(err).kind !== 'channel_missing' || recovered) throw err;
          recovered = true;
          if (await recoverChannel(userId, channelId)) throw err;
          ({ channelId } = await linked(userId));
          return send();
        });
        if (!messageId) throw new Error('Telegram did not return the stored message.');
        await createDrop({
          userId, channelId, slug, name: f.name, size: f.size, mimetype: f.mimetype, created_at: new Date(), tags: f.tags, folder_id,
          thumbnail: await thumbOf(client, m, f.inline), tg_source: sourceKey(userId, chat, id), parts: [{ messageId, doc: f.doc, size: f.size }],
        });
        results.push({ id, ok: true, slug });
      } catch (err: any) {
        if (isLoginDead(err)) throw err;
        const wait = Number(err?.seconds) || 0;
        if (wait) return { results, retry_after: wait }; // the rest stays unanswered: the app sends it again
        console.warn(`[tg-import] user=${userId} | ${err?.errorMessage || err?.message}`);
        results.push({ id, ok: false, error: /FORWARDS_RESTRICTED/.test(String(err?.errorMessage)) ? 'This chat doesn’t allow copying its files.' : 'Telegram didn’t copy this file. Try again.' });
      }
    }
    return { results };
  });
}

// ── Routes ────────────────────────────────────────────────────────────────────────────────────
const router = Router();
const limiter = rateLimit('telegramSync.limiter', { windowMs: 60_000, max: LOCAL_DEV ? 5000 : 60, keyGenerator: callerKey, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests to Telegram. Wait a minute and try again.' } });
router.use('/telegram', limiter);

const RECONNECT = { error: 'Telegram signed VoidBox out. Reconnect Telegram to go on.', code: 'telegram_reconnect' };
const route = (fn: (userId: string, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  // Telegram can ask for up to a minute of patience inside one call.
  res.setTimeout(110_000, () => { if (!res.headersSent) res.status(504).json({ error: 'Telegram is taking too long. Try again in a minute.' }); });
  try {
    const out = await fn(auth.id, req, res);
    if (!res.headersSent) res.json(out);
  } catch (err: any) {
    if (res.headersSent) return;
    if (err instanceof NotLinked) return res.status(409).json({ error: 'Link Telegram first.', code: 'telegram_not_linked' });
    if (err instanceof Busy) return res.status(409).json({ error: 'VoidBox is still reading your channel. Try again when it’s done.', code: 'busy' });
    // 409, not 401: the VoidBox session is fine.
    if (isLoginDead(err)) return res.status(409).json(RECONNECT);
    if (classifyUploadError(err).kind === 'channel_missing') return res.status(404).json({ error: 'This chat can’t be opened any more.', code: 'chat_gone' });
    console.error('[telegram] request failed:', err?.errorMessage || err?.message || err);
    const wait = Number(err?.seconds) || 0;
    res.status(503).json({ error: wait ? `Telegram asks to wait ${wait > 90 ? `${Math.ceil(wait / 60)} minutes` : `${wait} seconds`}. Try again after that.` : 'Couldn’t reach Telegram. Try again in a moment.' });
  }
};

router.post('/telegram/sync', route(async (userId, req) => {
  const manual = req.body?.manual === true;
  if (!manual) {
    const u: any = await User.findOneAndUpdate({ _id: userId }, { $set: { tg_opened_at: new Date() } }).select('tg_synced_at').lean();
    if (u?.tg_synced_at && Date.now() - new Date(u.tg_synced_at).getTime() < OPEN_SYNC_EVERY_MS) return { added: 0, missing: 0, more: false, synced_at: u.tg_synced_at };
  }
  if (rebuilding(userId)) throw new Busy();
  return syncUser(userId, { manual });
}));

router.get('/telegram/status', route(async (userId) => {
  const u: any = await User.findById(userId).select('tg_synced_at telegram_session channel_id').lean();
  return { linked: Boolean(u?.telegram_session && u.channel_id), synced_at: u?.tg_synced_at ?? null, rebuild: rebuilds.get(userId) ?? null };
}));

router.post('/telegram/rebuild', route(async (userId) => {
  await linked(userId);
  if (!rebuilding(userId)) {
    const job: Rebuild = { state: 'running', scanned: 0, restored: 0, added: 0, incomplete: 0, unlabelled: 0 };
    rebuilds.set(userId, job);
    void inTurn(userId, () => rebuild(userId, job)).then(() => { job.state = 'done'; }, (err: any) => {
      job.state = 'failed';
      if (isLoginDead(err)) Object.assign(job, RECONNECT);
      else job.error = 'Couldn’t finish reading your channel. What was found so far is kept; run it again to go on.';
      console.error(`[tg-rebuild] user=${userId} |`, err?.errorMessage || err?.message);
    }).then(() => {
      job.ended_at = new Date();
      console.log(`[tg-rebuild] ${job.state} | user=${userId} | scanned ${job.scanned} | restored ${job.restored} | added ${job.added} | incomplete ${job.incomplete}`);
      setTimeout(() => { if (rebuilds.get(userId) === job) rebuilds.delete(userId); }, 60 * 60_000).unref();
    });
  }
  return { rebuild: rebuilds.get(userId) };
}));

router.get('/telegram/chats', route(async (userId) => {
  const { session, channels } = await linked(userId);
  return withClient(session, async (client) => {
    const own = new Set(channels);
    const chats = (await client.getDialogs({ limit: 300 })).map((d) => d.entity as any).flatMap((e) => {
      if (e?.className === 'Channel' && !e.left && !own.has(Number(e.id))) return [{ id: `c${e.id}`, title: String(e.title), kind: e.broadcast ? 'channel' : 'group', locked: Boolean(e.noforwards) }];
      if (e?.className === 'Chat' && !e.left && !e.deactivated && !e.migratedTo) return [{ id: `g${e.id}`, title: String(e.title), kind: 'group', locked: Boolean(e.noforwards) }];
      return [];
    });
    return { chats: [{ id: 'me', title: 'Saved Messages', kind: 'saved', locked: false }, ...chats] };
  });
}));

router.get('/telegram/files', route(async (userId, req, res) => {
  const chat = String(req.query.chat ?? '');
  let before = Math.max(0, parseInt(String(req.query.before ?? '0'), 10) || 0);
  const { session } = await linked(userId);
  return withClient(session, async (client) => {
    const src = await sourcePeer(client, chat);
    if (!src) return res.status(400).json({ error: 'Choose a chat to import from.' });
    const files: (TgFile & { locked: boolean })[] = [];
    let end = false;
    // Chats are mostly text: read a few pages, then let the app ask for more.
    for (let n = 0; n < 5 && files.length < 30 && !end; n++) {
      const msgs = ((await client.getMessages(src.peer, { limit: PAGE, offsetId: before })) as any[]).filter(Boolean);
      if (!msgs.length) { end = true; break; }
      for (const m of msgs) { const f = fileOf(m); if (f) files.push({ ...f, locked: src.locked || Boolean(m.noforwards) }); }
      before = Math.min(...msgs.map((m) => m.id));
      end = msgs.length < PAGE || before <= 1;
    }
    const have = new Set(await File.find({ tg_source: { $in: files.map((f) => sourceKey(userId, chat, f.id)) } }).distinct('tg_source'));
    return {
      files: files.map((f) => ({ id: f.id, name: f.name, size: f.size, mimetype: f.mimetype, date: f.date, thumb: f.inline, locked: f.locked, already: have.has(sourceKey(userId, chat, f.id)) })),
      next: end ? null : before,
    };
  });
}));

router.post('/telegram/import', route(async (userId, req, res) => {
  const { chat, ids } = req.body ?? {};
  if (typeof chat !== 'string' || !Array.isArray(ids) || !ids.length || ids.length > MAX_IMPORT || ids.some((i) => !Number.isInteger(i) || i < 1)) {
    return res.status(400).json({ error: `Choose 1 to ${MAX_IMPORT} files at a time.` });
  }
  const folder = await resolveFolderTarget(userId, { folder_id: req.body.folder_id ?? null });
  if (!folder.ok) return res.status(400).json({ error: 'The selected folder no longer exists.', code: 'folder_gone' });
  if (rebuilding(userId)) throw new Busy();
  if (folder.encrypted) return res.status(400).json(PLAIN_IN_VAULT);
  return inTurn(userId, () => importFiles(userId, chat, [...new Set<number>(ids)], folder.id));
}));

export default router;
