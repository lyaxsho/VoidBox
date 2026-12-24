/**
 * extract.ts — unpack a ZIP / TAR / TAR.GZ drop into the owner's folders, server-side.
 *
 * Method from TDrive (MIT): sanitize every path (no absolute paths, no `..`, no links or devices),
 * cap entries and real bytes written (decompression bombs), strip a redundant top folder named like
 * the archive, then feed the files through the normal upload path (here: handleUpload, so each entry
 * becomes an ordinary drop that is hashed, pushed and verified like any upload).
 *
 *   POST /mydrops/:slug/extract  { dest_folder_id: string|null, new_folder: boolean } → 202 { job }
 *   GET  /extract-jobs/:id       → { job }
 */
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import zlib from 'zlib';
import { pipeline } from 'stream/promises';
import { Transform, type Readable } from 'stream';
import { Router, type Request, type Response } from 'express';
import yauzl from 'yauzl';
import tarStream from 'tar-stream';
import jwt from 'jsonwebtoken';
import { User, UserFile } from './models.js';
import { extractAuth, buildJwtPayload, JWT_SECRET } from './jwtAuth.js';
import { Folder, cleanFolderName, nameKey, internalDownload } from './folders.js';
import { handleUpload } from './routes.js';
import { PLAIN_IN_VAULT } from './vault.js';
import { EXTRACT } from './limits.js';
import { FairQueue, QueueFull } from './fairQueue.js';
import { claimIsFile, claimSpace, moveClaim, NO_ROOM, NoSpace, releaseSpace, roomForFile, TEMP_DIR } from './diskSpace.js';

export const EXTRACT_MAX_ENTRIES = EXTRACT.maxEntries;
export const EXTRACT_MAX_BYTES = EXTRACT.maxBytes;
const SKIP_NAMES = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|\.git)(\/|$)/i;

type Kind = 'zip' | 'tar' | 'tgz';
export function archiveKind(name: string): Kind | null {
  const n = name.toLowerCase();
  if (n.endsWith('.zip')) return 'zip';
  if (n.endsWith('.tar.gz') || n.endsWith('.tgz')) return 'tgz';
  if (n.endsWith('.tar')) return 'tar';
  return null;
}
export function archiveBaseName(name: string): string {
  return name.replace(/\.(zip|tar\.gz|tgz|tar)$/i, '') || name;
}

/** Safe relative path inside the archive, or null to skip the entry (TDrive sanitizeArchivePath). */
export function sanitizeEntryPath(raw: string): string | null {
  const p = raw.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200));
  }
  return parts.length ? parts.join('/') : null;
}

export interface ExtractJob {
  id: string; user_id: string; slug: string; archive: string; kind: Kind;
  state: 'queued' | 'running' | 'done' | 'failed';
  folder_id: string | null; folder_name: string | null;
  total: number | null; done: number; bytes: number;
  skipped: { path: string; reason: string }[];
  /** Skipped entries counted (the list above keeps only the first MAX_SKIPPED_LISTED). */
  skipped_total: number;
  error?: string; limit_reached?: boolean;
  started_at: number; finished_at?: number;
}
const jobs = new Map<string, ExtractJob>();
const MAX_SKIPPED_LISTED = 200;
const publicJob = (j: ExtractJob) => ({ ...j, skipped: j.skipped.slice(0, 50), skipped_count: j.skipped_total });
/** Record a skipped entry without letting a hostile archive grow the list without bound. */
function skip(job: ExtractJob, p: string, reason: string) {
  job.skipped_total++;
  if (job.skipped.length < MAX_SKIPPED_LISTED) job.skipped.push({ path: p.slice(0, 300), reason });
}

/** Create a drop from a temp file through the normal upload code (handleUpload) as `user`. */
async function storeAsDrop(user: any, tempPath: string, name: string, size: number, folderId: string | null): Promise<string> {
  const token = jwt.sign(buildJwtPayload(user), JWT_SECRET, { expiresIn: '1h' });
  const req: any = {
    headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': 'extract' },
    query: {}, socket: { remoteAddress: '127.0.0.1' },
    body: { folder_id: folderId ?? '', upload_id: crypto.randomUUID(), access: 'restricted' },
    files: { file: { name, size, mimetype: 'application/octet-stream', tempFilePath: tempPath, data: Buffer.alloc(0), encoding: '7bit', truncated: false, md5: '', mv: async () => {} } },
  };
  let status = 200; let body: any = null;
  const res: any = {
    headersSent: false,
    status(c: number) { status = c; return res; },
    json(b: any) { body = b; res.headersSent = true; return res; },
    setHeader() { return res; },
  };
  await handleUpload(req as Request, res as Response);
  if (status >= 300 || !body?.slug) throw new Error(body?.error || `upload refused (${status})`);
  return body.slug as string;
}

/** Folder for a relative directory inside the extraction root (created on demand, merged by name). */
async function ensureDir(userId: string, cache: Map<string, string | null>, rootId: string | null, rel: string): Promise<string | null> {
  if (!rel) return rootId;
  if (cache.has(rel)) return cache.get(rel)!;
  const slash = rel.lastIndexOf('/');
  const parent = await ensureDir(userId, cache, rootId, slash >= 0 ? rel.slice(0, slash) : '');
  const name = cleanFolderName(rel.slice(slash + 1)) || 'folder';
  if (parent && !(await Folder.exists({ _id: parent, user_id: userId }))) throw new Error('The destination folder was deleted.');
  const f = await Folder.findOneAndUpdate(
    { user_id: userId, parent_id: parent, name_key: nameKey(name) },
    { $setOnInsert: { _id: `fld_${crypto.randomUUID()}`, name, created_at: new Date() } },
    { upsert: true, new: true },
  ).lean();
  cache.set(rel, f!._id);
  return f!._id;
}

/** Copy `src` to a new temp file, stopping past `max` bytes (the entry lied about its size). */
async function spool(src: Readable, max: number, signal: AbortSignal): Promise<{ path: string; size: number }> {
  await fsp.mkdir(TEMP_DIR, { recursive: true });
  const out = path.join(TEMP_DIR, `extract-${crypto.randomBytes(8).toString('hex')}`);
  let n = 0;
  const cap = new Transform({ transform(c: Buffer, _e, cb) { n += c.length; if (n > max) return cb(new Error('ENTRY_TOO_LARGE')); cb(null, c); } });
  try {
    await pipeline(src, cap, fs.createWriteStream(out, { flags: 'wx' }), { signal });
  } catch (err) {
    await fsp.unlink(out).catch(() => {});
    throw err;
  }
  return { path: out, size: n };
}

const srcFile = (id: string) => path.join(TEMP_DIR, `extract-src-${id}`);
/** What a .tar.gz may unpack to while it is read: the files that are kept, plus headers and skipped ones. */
const READ_MAX = EXTRACT.maxBytes + 256 * 1024 ** 2;
function atMost(max: number): Transform {
  let n = 0;
  return new Transform({ transform(c: Buffer, _e, cb) { n += c.length; cb(n > max ? new Error('The archive unpacks to more than the limit.') : null, c); } });
}

async function runJob(job: ExtractJob, user: any, newFolder: boolean) {
  job.state = 'running';
  const srcPath = srcFile(job.id);
  const budget = `extract:${job.id}`;
  const clock = AbortSignal.timeout(EXTRACT.maxMs);
  /** The unpacked files share one claim, made before the first is written; each takes its part along. */
  const claimFor = async (bytes: number) => {
    const no = await claimSpace(budget, job.user_id, Math.min(bytes, EXTRACT.maxBytes));
    if (no) throw new NoSpace(no);
  };
  const dirCache = new Map<string, string | null>();
  let rootId = job.folder_id;
  try {
    // 1. The archive itself, from wherever it is stored (temp, Telegram, Secure channel).
    await fsp.mkdir(TEMP_DIR, { recursive: true });
    const dl = await internalDownload(job.user_id, user, job.slug);
    if (dl.statusCode !== 200) { dl.resume(); throw new Error(`Could not read the archive (HTTP ${dl.statusCode}).`); }
    await pipeline(dl, fs.createWriteStream(srcPath), { signal: clock });
    claimIsFile(srcPath, srcPath);

    // 2. Optional new folder named after the archive (numbered if taken).
    const base = cleanFolderName(archiveBaseName(job.archive)) || 'Extracted';
    if (newFolder) {
      const siblings = new Set((await Folder.find({ user_id: job.user_id, parent_id: rootId }).select('name_key').lean()).map((f) => f.name_key));
      let name = base; for (let n = 2; siblings.has(nameKey(name)); n++) name = `${base} (${n})`;
      const f = await Folder.create({ _id: `fld_${crypto.randomUUID()}`, user_id: job.user_id, parent_id: rootId, name, name_key: nameKey(name) });
      rootId = f._id; job.folder_id = f._id; job.folder_name = f.name;
    }

    // Strip a single top folder that just repeats the archive name ("x.zip" → "x/...").
    let strip = '';
    const decide = (paths: string[]) => {
      const tops = new Set(paths.map((p) => p.split('/')[0]));
      const only = [...tops][0];
      if (tops.size === 1 && paths.every((p) => p.includes('/')) && nameKey(only) === nameKey(base)) strip = only + '/';
    };
    const place = (p: string) => (strip && p.startsWith(strip) ? p.slice(strip.length) : p);

    const handleEntry = async (rel: string, stream: Readable, declared: number | null) => {
      if (job.done + job.skipped_total >= EXTRACT_MAX_ENTRIES) { job.limit_reached = true; stream.resume(); return; }
      if (rel.split('/').length > EXTRACT.maxDepth) { skip(job, rel, 'too many folders deep'); stream.resume(); return; }
      while (!(await roomForFile(job.user_id))) {
        if (clock.aborted) throw new Error('Unpacking took too long.');
        await new Promise((r) => setTimeout(r, 2000)); // earlier files are still on their way to Telegram
      }
      const room = EXTRACT_MAX_BYTES - job.bytes;
      if (room <= 0 || (declared !== null && declared > room)) { job.limit_reached = true; skip(job, rel, 'size limit'); stream.resume(); return; }
      let spooled: { path: string; size: number };
      try {
        spooled = await spool(stream, room, clock);
      } catch (err: any) {
        if (clock.aborted) throw new Error('Unpacking took too long.');
        // Bad entry (unsupported compression, wrong size, too large): skip it, keep going.
        if (err?.message === 'ENTRY_TOO_LARGE') job.limit_reached = true;
        skip(job, rel, err?.message === 'ENTRY_TOO_LARGE' ? 'size limit' : (err?.message || 'unreadable').slice(0, 80));
        return;
      }
      job.bytes += spooled.size;
      moveClaim(budget, spooled.path, spooled.size);
      const placed = place(rel);
      const slash = placed.lastIndexOf('/');
      const folderId = await ensureDir(job.user_id, dirCache, rootId, slash >= 0 ? placed.slice(0, slash) : '');
      try {
        await storeAsDrop(user, spooled.path, placed.slice(slash + 1), spooled.size, folderId);
        job.done++;
      } catch (err: any) {
        await fsp.unlink(spooled.path).catch(() => {});
        skip(job, rel, err?.message || 'could not store');
      }
    };

    if (job.kind === 'zip') {
      const zip = await new Promise<yauzl.ZipFile>((res, rej) => yauzl.open(srcPath, { lazyEntries: true, autoClose: false, decodeStrings: false, validateEntrySizes: true }, (e, z) => e ? rej(e) : res(z!)));
      try {
        // Names first (counts, the top-folder check), then the bytes.
        const entries: yauzl.Entry[] = [];
        await new Promise<void>((res, rej) => { zip.on('entry', (e) => { entries.push(e); if (entries.length > EXTRACT_MAX_ENTRIES + 1000) return rej(new Error('Too many entries.')); zip.readEntry(); }); zip.on('end', () => res()); zip.on('error', rej); zip.readEntry(); });
        // Raw names (decodeStrings off): yauzl would reject the whole archive on one "../" entry;
        // we skip that entry instead. Bit 11 = UTF-8, otherwise CP437 (latin1 is close enough here).
        const nameOf = (e: yauzl.Entry) => Buffer.from(e.fileName as unknown as Buffer).toString(e.generalPurposeBitFlag & 0x800 ? 'utf8' : 'latin1');
        const files = entries.filter((e) => !nameOf(e).endsWith('/'));
        const good: { e: yauzl.Entry; rel: string }[] = [];
        for (const e of files) {
          const raw = nameOf(e);
          const rel = sanitizeEntryPath(raw);
          const mode = (e.externalFileAttributes >>> 16) & 0o170000;
          if (!rel) skip(job, raw, 'unsafe path');
          else if (SKIP_NAMES.test(rel)) continue;
          else if (mode === 0o120000) skip(job, rel, 'link');
          else if (e.generalPurposeBitFlag & 0x1) skip(job, rel, 'encrypted');
          else good.push({ e, rel });
        }
        job.total = Math.min(good.length, EXTRACT_MAX_ENTRIES);
        decide(good.map((g) => g.rel));
        await claimFor(good.reduce((n, g) => n + g.e.uncompressedSize, 0));
        for (const { e, rel } of good) {
          if (job.limit_reached) { skip(job, rel, 'limit'); continue; }
          let stream: Readable;
          try {
            stream = await new Promise<Readable>((res, rej) => zip.openReadStream(e, (err, s) => err ? rej(err) : res(s!)));
          } catch (err: any) { skip(job, rel, (err?.message || 'unreadable').slice(0, 80)); continue; } // e.g. Deflate64 / LZMA
          await handleEntry(rel, stream, e.uncompressedSize);
        }
      } finally { zip.close(); }
    } else {
      await claimFor(job.kind === 'tgz' ? EXTRACT.maxBytes : (await fsp.stat(srcPath)).size);
      let headers = 0;
      const extract = tarStream.extract();
      const collect = new Promise<void>((resolve, reject) => {
        extract.on('entry', (header, stream, next) => {
          const rel = header.type === 'file' || header.type === 'contiguous-file' ? sanitizeEntryPath(header.name) : null;
          const run = async () => {
            if (++headers > EXTRACT_MAX_ENTRIES + 1000) throw new Error('Too many entries.');
            if (header.type !== 'file' && header.type !== 'contiguous-file') {
              if (header.type !== 'directory' && !/pax|gnu/i.test(header.type)) skip(job, header.name, header.type);
              stream.resume(); return;
            }
            if (!rel) { skip(job, header.name, 'unsafe path'); stream.resume(); return; }
            if (SKIP_NAMES.test(rel)) { stream.resume(); return; }
            // TAR is read once, start to end: paths are kept as they are (no top-folder strip).
            await handleEntry(rel, stream as unknown as Readable, header.size ?? null);
          };
          run().then(() => next(), (err) => { stream.resume(); reject(err); });
        });
        extract.on('finish', resolve);
        extract.on('error', reject);
      });
      const src = fs.createReadStream(srcPath);
      try {
        await Promise.all([
          job.kind === 'tgz' ? pipeline(src, zlib.createGunzip(), atMost(READ_MAX), extract, { signal: clock }) : pipeline(src, extract, { signal: clock }),
          collect,
        ]);
      } catch (err) {
        src.destroy(); extract.destroy();
        throw err;
      }
      job.total = job.done + job.skipped_total;
    }
    job.state = 'done';
  } catch (err: any) {
    job.state = 'failed';
    job.error = clock.aborted ? 'Unpacking took too long.' : String(err?.message || err).slice(0, 300);
    console.error(`[extract] job ${job.id} failed:`, job.error);
  } finally {
    job.finished_at = Date.now();
    releaseSpace(budget); releaseSpace(srcPath);
    await fsp.unlink(srcPath).catch(() => {});
    setTimeout(() => jobs.delete(job.id), 6 * 3600_000).unref?.();
    console.log(`[extract] ${job.archive} → ${job.done} file(s), ${job.skipped_total} skipped | state=${job.state}`);
  }
}

/** One extraction at a time per server (it is disk- and CPU-heavy on a small VM); others queue. */
const queue = new FairQueue({ running: 1, waitingPerUser: EXTRACT.waitingPerUser, waiting: EXTRACT.waiting });

const router = Router();

router.post('/mydrops/:slug/extract', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  const uf: any = await UserFile.findOne({ slug: req.params.slug, user_id: auth.id, trashed_at: null }).lean();
  if (!uf) return res.status(404).json({ error: 'File not found' });
  const kind = archiveKind(uf.name);
  if (!kind) return res.status(400).json({ error: 'Only .zip, .tar, .tar.gz and .tgz can be extracted.', code: 'unsupported' });
  if (uf.size > EXTRACT_MAX_BYTES) return res.status(413).json({ error: 'This archive is too large to extract here.', code: 'too_large' });
  const destId = req.body?.dest_folder_id ? String(req.body.dest_folder_id) : (req.body?.dest_folder_id === undefined ? (uf.folder_id ?? null) : null);
  if (destId && !(await Folder.exists({ _id: destId, user_id: auth.id }))) return res.status(404).json({ error: 'Destination folder not found' });
  if (destId && await Folder.exists({ _id: destId, user_id: auth.id, encrypted: true })) return res.status(400).json(PLAIN_IN_VAULT);
  const user = await User.findById(auth.id);
  if (!user) return res.status(401).json({ error: 'Authentication required' });
  const running = [...jobs.values()].filter((j) => j.user_id === auth.id && (j.state === 'running' || j.state === 'queued')).length;
  if (running >= EXTRACT.waitingPerUser) return res.status(429).json({ error: 'Three extractions are already running. Try again when one finishes.' });
  const job: ExtractJob = {
    id: `ext_${crypto.randomUUID()}`, user_id: auth.id, slug: uf.slug, archive: uf.name, kind, state: 'queued',
    folder_id: destId, folder_name: null, total: null, done: 0, bytes: 0, skipped: [], skipped_total: 0, started_at: Date.now(),
  };
  jobs.set(job.id, job);
  // The archive and the unpacked files sit on the server's disk until they reach Telegram. Room for the
  // archive is claimed now, for its files once it is known how large they are.
  await fsp.mkdir(TEMP_DIR, { recursive: true });
  await fsp.writeFile(srcFile(job.id), '');
  const drop = async () => { jobs.delete(job.id); releaseSpace(srcFile(job.id)); await fsp.unlink(srcFile(job.id)).catch(() => {}); };
  const no = await claimSpace(srcFile(job.id), auth.id, uf.size, { file: srcFile(job.id) });
  if (no) {
    await drop();
    return no === 'user' ? res.status(NO_ROOM.user.status).json(NO_ROOM.user.body)
      : res.status(507).json({ error: 'Not enough space on the server to extract this right now.', code: 'disk_full' });
  }
  const started = queue.run(auth.id, () => runJob(job, user, req.body?.new_folder !== false));
  // Refused at once when too many are waiting already.
  const full = await Promise.race([started.then(() => false, (err) => err instanceof QueueFull), new Promise<boolean>((r) => setImmediate(() => r(false)))]);
  if (full) { await drop(); return res.status(503).json({ error: 'Many archives are waiting to be unpacked. Try again in a few minutes.', code: 'busy' }); }
  started.catch(() => {});
  res.status(202).json({ job: publicJob(job) });
});

router.get('/extract-jobs/:id', (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  const job = jobs.get(req.params.id);
  if (!job || job.user_id !== auth.id) return res.status(404).json({ error: 'Job not found' });
  res.json({ job: publicJob(job) });
});

export default router;
