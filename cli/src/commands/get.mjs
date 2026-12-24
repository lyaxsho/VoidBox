import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { basename } from 'node:path';
import { httpError, readJsonBody } from '../api.mjs';
import { CliError, EXIT, usageError, humanSize, makeProgress } from '../output.mjs';

const exists = (p) => fsp.lstat(p).then(() => true, () => false);
/** The file's own name, as a plain visible file: never a path, a hidden (settings) file or a Windows device. */
export const safeName = (n) => (basename(String(n || 'download')).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>:"|?*\\/]/g, '_') || 'download')
  .replace(/^\./, '_.').replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$1').replace(/[. ]+$/, '_');
const STALL_MS = () => Number(process.env.VOIDBOX_STALL_MS) || 120_000;
/** For a file whose size the server doesn't say. */
const UNKNOWN_MAX = 16 * 1024 ** 3;

/** Put the finished file in place. Without --force nothing that appeared there meanwhile is replaced. */
async function place(part, dest, force) {
  if (force) return fsp.rename(part, dest);
  try { await fsp.link(part, dest); await fsp.unlink(part); }
  catch (e) {
    if (e.code !== 'EEXIST' && !await exists(dest)) return fsp.rename(part, dest); // no hard links on this disk
    throw new CliError('exists', `${dest} already exists`, { exit: EXIT.CONFLICT, hint: 'use --force to overwrite' });
  }
}

export const get = {
  summary: 'Download a file (sha256-verified)',
  usage: 'get <slug> [-o PATH|-] [--force]',
  auth: true,
  options: {
    output: { type: 'string', short: 'o', description: 'output path, or - for stdout' },
    force: { type: 'boolean', description: 'overwrite an existing file' },
  },
  async run({ api, args, positionals, json }) {
    const slug = positionals[0];
    if (!slug) throw usageError('slug required');
    const toStdout = args.output === '-';
    if (toStdout && json) throw usageError('-o - cannot be combined with --json');

    const meta = await api.json(`/file/${encodeURIComponent(slug)}`);
    if (meta.tg_upload_status && meta.tg_upload_status !== 'done') {
      throw new CliError('not_ready', `File is still ${meta.tg_upload_status}`, { exit: EXIT.CONFLICT, retryable: meta.tg_upload_status !== 'failed', hint: `check \`voidbox status ${slug}\`` });
    }
    const dest = toStdout ? null : args.output || safeName(meta.name);
    if (dest && !args.force && await exists(dest)) {
      throw new CliError('exists', `${dest} already exists`, { exit: EXIT.CONFLICT, hint: 'use --force to overwrite' });
    }

    const stalled = new AbortController();
    let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stalled.abort(new Error('nothing arrived for a while')), STALL_MS()); };
    alive();
    const res = await api.raw(`/download/${encodeURIComponent(slug)}`, { signal: stalled.signal }).catch((e) => { clearTimeout(timer); throw e; });
    if (!res.ok) { clearTimeout(timer); throw httpError(res.status, await readJsonBody(res).catch(() => null)); }

    const max = Number.isFinite(meta.size) ? meta.size : UNKNOWN_MAX;
    const part = dest && `${dest}.${crypto.randomBytes(6).toString('hex')}.part`;
    const fh = part ? await fsp.open(part, 'wx').catch((e) => { clearTimeout(timer); stalled.abort(); throw e; }) : null;
    const interrupted = () => { try { if (part) fs.rmSync(part, { force: true }); } catch { /* gone */ } process.exit(130); };
    process.once('SIGINT', interrupted);
    const hash = crypto.createHash('sha256');
    const progress = makeProgress(json);
    let bytes = 0;
    try {
      for await (const chunk of res.body) {
        clearTimeout(timer); // writing may take as long as it needs
        bytes += chunk.length;
        if (bytes > max) throw new CliError('integrity', 'The server sent more than the file\'s size', { hint: part ? 'output discarded' : 'bytes were already written to stdout; discard them' });
        hash.update(chunk);
        if (fh) await fh.write(chunk); else if (!process.stdout.write(chunk)) await new Promise((r) => process.stdout.once('drain', r));
        progress.update(`${slug}  ${humanSize(bytes)}${meta.size ? ` / ${humanSize(meta.size)}` : ''}`);
        alive();
      }
    } catch (e) {
      if (fh) { await fh.close(); await fsp.rm(part, { force: true }); }
      stalled.abort();
      throw e instanceof CliError ? e : new CliError('network', `Download interrupted: ${e.message}`, { exit: EXIT.UNAVAILABLE, retryable: true });
    } finally { progress.done(); clearTimeout(timer); process.off('SIGINT', interrupted); }
    if (fh) await fh.close();

    const sha = hash.digest('hex');
    const bad = meta.sha256 ? meta.sha256 !== sha : (Number.isFinite(meta.size) && meta.size !== bytes);
    if (bad) {
      if (part) await fsp.rm(part, { force: true });
      throw new CliError('integrity', meta.sha256 ? 'Downloaded bytes do not match the stored sha256' : 'Downloaded size does not match', {
        hint: part ? 'output discarded; try again' : 'bytes were already written to stdout; discard them',
      });
    }
    if (dest) await place(part, dest, args.force).catch(async (e) => { await fsp.rm(part, { force: true }); throw e; });
    const data = { slug, path: dest, size: bytes, sha256: sha, verified: meta.sha256 ? true : null };
    return { data, human: toStdout ? null : `saved ${dest} (${humanSize(bytes)})${data.verified ? ', sha256 verified' : ''}` };
  },
};
