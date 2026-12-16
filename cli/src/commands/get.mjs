import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import { basename } from 'node:path';
import { httpError } from '../api.mjs';
import { CliError, EXIT, usageError, humanSize, makeProgress } from '../output.mjs';

const exists = (p) => fsp.access(p).then(() => true, () => false);
const safeName = (n) => basename(String(n || 'download')).replace(/[\u0000-\u001f<>:"|?*\\/]/g, '_') || 'download';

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

    const res = await api.raw(`/download/${encodeURIComponent(slug)}`, { timeout: 0 });
    if (!res.ok) throw httpError(res.status, await res.json().catch(() => null));

    const part = dest && `${dest}.part`;
    const fh = part ? await fsp.open(part, 'w') : null;
    const hash = crypto.createHash('sha256');
    const progress = makeProgress(json);
    let bytes = 0;
    try {
      for await (const chunk of res.body) {
        hash.update(chunk);
        bytes += chunk.length;
        if (fh) await fh.write(chunk); else if (!process.stdout.write(chunk)) await new Promise((r) => process.stdout.once('drain', r));
        progress.update(`${slug}  ${humanSize(bytes)}${meta.size ? ` / ${humanSize(meta.size)}` : ''}`);
      }
    } catch (e) {
      if (fh) { await fh.close(); await fsp.rm(part, { force: true }); }
      throw new CliError('network', `Download interrupted: ${e.message}`, { exit: EXIT.UNAVAILABLE, retryable: true });
    } finally { progress.done(); }
    if (fh) await fh.close();

    const sha = hash.digest('hex');
    const bad = meta.sha256 ? meta.sha256 !== sha : (Number.isFinite(meta.size) && meta.size !== bytes);
    if (bad) {
      if (part) await fsp.rm(part, { force: true });
      throw new CliError('integrity', meta.sha256 ? 'Downloaded bytes do not match the stored sha256' : 'Downloaded size does not match', {
        hint: part ? 'output discarded; try again' : 'bytes were already written to stdout; discard them',
      });
    }
    if (dest) await fsp.rename(part, dest); // rename over an existing file is fine: --force was checked above
    const data = { slug, path: dest, size: bytes, sha256: sha, verified: meta.sha256 ? true : null };
    return { data, human: toStdout ? null : `saved ${dest} (${humanSize(bytes)})${data.verified ? ', sha256 verified' : ''}` };
  },
};
