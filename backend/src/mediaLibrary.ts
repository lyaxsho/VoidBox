// Phase 4 (docs/media-mockups): playback positions (resume + Continue watching + watch bars),
// video metadata badges (one ffprobe per video, stored on UserFile.media) and the Media gallery
// (photos + videos by upload date, keyset paging, month counts).
import { Router } from 'express';
import mongoose, { Schema } from 'mongoose';
import { spawn } from 'node:child_process';
import { extractAuth, signDownloadToken } from './jwtAuth.js';
import { File, UserFile } from './models.js';
import { sourceUrl } from './media.js';

// ── Playback positions ──
export interface IPlayback {
  user_id: string;
  slug: string;
  position: number;
  duration: number;
  finished: boolean;
  hidden: boolean;
  updated_at: Date;
}
const playbackSchema = new Schema<IPlayback>({
  user_id: { type: String, required: true },
  slug: { type: String, required: true },
  position: { type: Number, default: 0 },
  duration: { type: Number, default: 0 },
  finished: { type: Boolean, default: false },
  hidden: { type: Boolean, default: false },
  updated_at: { type: Date, default: Date.now },
});
playbackSchema.index({ user_id: 1, slug: 1 }, { unique: true });
playbackSchema.index({ user_id: 1, updated_at: -1 });
export const PlaybackPosition = (mongoose.models.PlaybackPosition as mongoose.Model<IPlayback>)
  ?? mongoose.model<IPlayback>('PlaybackPosition', playbackSchema);

/** Done at 95 %: the position is cleared and the drop shows "✓ Watched". */
export const FINISHED_AT = 0.95;
/** Positions under this many seconds are the player starting up, not progress worth keeping. */
export const MIN_POSITION = 5;

/** Pure rule for a position report, exported for tests. null = ignore the report. */
export function nextPlayback(position: number, duration: number): { position: number; duration: number; finished: boolean } | null {
  if (!Number.isFinite(position) || position < 0 || !Number.isFinite(duration) || duration < 0) return null;
  if (duration > 0 && position / duration >= FINISHED_AT) return { position: 0, duration, finished: true };
  if (position < MIN_POSITION) return null;
  return { position: Math.min(position, duration || position), duration, finished: false };
}

// ── Video metadata (stored once per drop) ──
export interface MediaMeta {
  w?: number; h?: number; dur?: number; vc?: string; ac?: string; ch?: number; hdr?: boolean; fps?: number; br?: number; err?: boolean;
}

/** Turn ffprobe JSON into the stored shape. Exported for tests. */
export function parseProbe(data: any): MediaMeta {
  const streams: any[] = data?.streams || [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = streams.find((s) => s.codec_type === 'audio');
  const meta: MediaMeta = {};
  const dur = parseFloat(data?.format?.duration);
  if (dur > 0) meta.dur = Math.round(dur * 10) / 10;
  const br = parseInt(data?.format?.bit_rate, 10);
  if (br > 0) meta.br = br;
  if (v) {
    if (v.width) meta.w = v.width;
    if (v.height) meta.h = v.height;
    if (v.codec_name) meta.vc = v.codec_name;
    meta.hdr = ['smpte2084', 'arib-std-b67'].includes(v.color_transfer) || v.codec_tag_string === 'dvh1' || v.codec_tag_string === 'dvhe';
    const [n, d] = String(v.avg_frame_rate || v.r_frame_rate || '').split('/').map(Number);
    if (n > 0 && d > 0) meta.fps = Math.round((n / d) * 100) / 100;
  }
  if (a) {
    if (a.codec_name) meta.ac = a.codec_name;
    if (a.channels) meta.ch = a.channels;
  }
  return meta;
}

const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const probing = new Set<string>();
const probeQueue: { slug: string; userId: string }[] = [];
let probeRunning = false;

function probe(slug: string, userId: string): Promise<MediaMeta> {
  return new Promise((resolve) => {
    const p = spawn(FFPROBE, ['-v', 'error', '-show_entries',
      'format=duration,bit_rate:stream=codec_type,codec_name,codec_tag_string,width,height,color_transfer,channels,avg_frame_rate,r_frame_rate:stream_disposition=attached_pic',
      '-of', 'json', sourceUrl(slug, signDownloadToken(userId))], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 60_000);
    p.stdout.on('data', (c: Buffer) => { out += c.toString(); });
    p.on('error', () => { clearTimeout(timer); resolve({ err: true }); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return resolve({ err: true });
      try { resolve(parseProbe(JSON.parse(out))); } catch { resolve({ err: true }); }
    });
  });
}

async function drainProbes() {
  if (probeRunning) return;
  probeRunning = true;
  try {
    while (probeQueue.length) {
      const job = probeQueue.shift()!;
      const meta = await probe(job.slug, job.userId);
      await UserFile.updateOne({ slug: job.slug }, { $set: { media: meta } }).catch(() => {});
      probing.delete(job.slug);
    }
  } finally {
    probeRunning = false;
  }
}

/** Queue a metadata probe for videos that have none yet (one at a time; header reads only). */
export function queueProbes(rows: { slug: string; user_id: string; mimetype?: string; media?: unknown }[]) {
  for (const r of rows) {
    if (r.media || !r.mimetype?.startsWith('video/') || probing.has(r.slug) || probeQueue.length > 500) continue;
    probing.add(r.slug);
    probeQueue.push({ slug: r.slug, userId: String(r.user_id) });
  }
  void drainProbes();
}

// ── Routes ──
export const mediaLibraryRouter = Router();

const auth401 = (req: any, res: any) => {
  const a = extractAuth(req);
  if (!a) res.status(401).json({ error: 'Authentication required' });
  return a;
};

/** Live (not trashed, not expired) drops of this user among these slugs, with list fields. */
async function liveRows(userId: string, slugs: string[]) {
  const rows = await UserFile.aggregate([
    { $match: { user_id: userId, slug: { $in: slugs }, trashed_at: null } },
    { $lookup: { from: File.collection.name, localField: 'slug', foreignField: 'slug', as: 'f', pipeline: [{ $project: { expiry_at: 1 } }] } },
    { $set: { expiry_at: { $ifNull: [{ $arrayElemAt: ['$f.expiry_at', 0] }, '$expiry_at'] },
      has_thumbnail: { $gt: [{ $strLenBytes: { $ifNull: ['$thumbnail', ''] } }, 0] } } },
    { $match: { $or: [{ expiry_at: null }, { expiry_at: { $gt: new Date() } }] } },
    { $project: { f: 0, thumbnail: 0 } },
  ]);
  return rows;
}

// GET /playback -> { continue: [8 newest unfinished, with drop fields], positions: { slug: {p,d,f} } }
mediaLibraryRouter.get('/playback', async (req, res) => {
  const a = auth401(req, res);
  if (!a) return;
  try {
    const all = await PlaybackPosition.find({ user_id: a.id }).sort({ updated_at: -1 }).limit(2000).lean();
    const positions: Record<string, { p: number; d: number; f: boolean }> = {};
    for (const r of all) positions[r.slug] = { p: r.position, d: r.duration, f: r.finished };
    const candidates = all.filter((r) => !r.finished && !r.hidden && r.position > 0).slice(0, 24);
    const rows = await liveRows(a.id, candidates.map((c) => c.slug));
    const bySlug = new Map(rows.map((r: any) => [r.slug, r]));
    const cont = candidates.filter((c) => bySlug.has(c.slug)).slice(0, 8).map((c) => ({
      ...bySlug.get(c.slug), position: c.position, duration: c.duration, watched_at: c.updated_at,
    }));
    res.json({ continue: cont, positions });
  } catch (err) {
    console.error('[playback] list error:', err);
    res.status(500).json({ error: 'Could not load playback positions.' });
  }
});

mediaLibraryRouter.get('/playback/:slug', async (req, res) => {
  const a = auth401(req, res);
  if (!a) return;
  const r = await PlaybackPosition.findOne({ user_id: a.id, slug: req.params.slug }).lean().catch(() => null);
  res.json(r ? { position: r.position, duration: r.duration, finished: r.finished } : { position: 0, duration: 0, finished: false });
});

// PUT /playback/:slug { position, duration } — sent every 5 s while playing and on pagehide.
mediaLibraryRouter.put('/playback/:slug', async (req, res) => {
  const a = auth401(req, res);
  if (!a) return;
  try {
    const next = nextPlayback(Number(req.body?.position), Number(req.body?.duration) || 0);
    if (!next) return res.status(204).end();
    if (!await UserFile.exists({ slug: req.params.slug, user_id: a.id })) return res.status(404).json({ error: 'File not found' });
    await PlaybackPosition.updateOne(
      { user_id: a.id, slug: req.params.slug },
      { $set: { ...next, hidden: false, updated_at: new Date() } },
      { upsert: true },
    );
    res.json(next);
  } catch (err) {
    console.error('[playback] save error:', err);
    res.status(500).json({ error: 'Could not save position.' });
  }
});

// DELETE /playback/:slug — remove from Continue watching (Undo = PUT the old position again).
mediaLibraryRouter.delete('/playback/:slug', async (req, res) => {
  const a = auth401(req, res);
  if (!a) return;
  await PlaybackPosition.updateOne({ user_id: a.id, slug: req.params.slug }, { $set: { hidden: true } }).catch(() => {});
  res.status(204).end();
});

const MEDIA_MIME = /^(image|video)\//;

// GET /gallery?kind=all|photos|videos&cursor=<iso>|<slug>&limit=128&tz=+05:30
// -> { items, next_cursor, months?: [{ month: 'YYYY-MM', count }] (first page only), total? }
mediaLibraryRouter.get('/gallery', async (req, res) => {
  const a = auth401(req, res);
  if (!a) return;
  try {
    const kind = String(req.query.kind || 'all');
    const mime = kind === 'photos' ? /^image\// : kind === 'videos' ? /^video\// : MEDIA_MIME;
    const limit = Math.min(256, Math.max(1, parseInt(String(req.query.limit || '128'), 10) || 128));
    const tz = /^[+-]\d{2}:\d{2}$/.test(String(req.query.tz || '')) ? String(req.query.tz) : '+00:00';
    const base: any = { user_id: a.id, trashed_at: null, mimetype: mime };
    const match: any = { ...base };
    const cursor = String(req.query.cursor || '');
    if (cursor) {
      const [iso, slug] = cursor.split('|');
      const at = new Date(iso);
      if (Number.isNaN(at.getTime()) || !slug) return res.status(400).json({ error: 'Bad cursor.' });
      match.$or = [{ created_at: { $lt: at } }, { created_at: at, slug: { $lt: slug } }];
    }
    const page = await UserFile.find(match, { slug: 1 }).sort({ created_at: -1, slug: -1 }).limit(limit + 1).lean();
    const more = page.length > limit;
    const slugs = page.slice(0, limit).map((r) => r.slug);
    const rows = (await liveRows(a.id, slugs))
      .sort((x: any, y: any) => (+y.created_at - +x.created_at) || (y.slug < x.slug ? -1 : 1));
    const last: any = page[Math.min(limit, page.length) - 1];
    let next_cursor: string | null = null;
    if (more && last) {
      const full = await UserFile.findOne({ slug: last.slug }, { created_at: 1 }).lean();
      next_cursor = `${new Date(full!.created_at).toISOString()}|${last.slug}`;
    }
    queueProbes(rows as any);
    let months: { month: string; count: number }[] | undefined;
    if (!cursor) {
      const g = await UserFile.aggregate([
        { $match: base },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$created_at', timezone: tz } }, count: { $sum: 1 } } },
        { $sort: { _id: -1 } },
      ]);
      months = g.map((x) => ({ month: x._id, count: x.count }));
    }
    res.json({ items: rows, next_cursor, ...(months ? { months } : {}) });
  } catch (err) {
    console.error('[gallery] error:', err);
    res.status(500).json({ error: 'Could not load media.' });
  }
});
