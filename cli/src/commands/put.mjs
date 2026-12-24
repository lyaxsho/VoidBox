import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { basename } from 'node:path';
import { CliError, EXIT, usageError, humanSize, makeProgress } from '../output.mjs';
import { uploadResumable } from '../resumable.mjs';
import { shareUrl } from './files.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/** Poll until the Telegram push finishes, or for two hours: the server goes on by itself. Returns the last /file/:slug answer. */
async function waitForPush(api, slug, uploadId, progress) {
  const pollMs = Math.max(100, Number(process.env.VOIDBOX_POLL_MS) || 2000);
  const until = Date.now() + (Number(process.env.VOIDBOX_WAIT_MS) || 2 * 60 * 60_000);
  for (;;) {
    const f = await api.json(`/file/${encodeURIComponent(slug)}`);
    if (f.tg_upload_status === 'done' || f.tg_upload_status === 'failed' || Date.now() > until) return f;
    try {
      const p = await api.json(`/upload-progress/${encodeURIComponent(uploadId)}`);
      if (p.totalBytes) progress.update(`pushing to Telegram ${Math.floor((p.processedBytes / p.totalBytes) * 100)}%`);
      else progress.update('waiting for Telegram push');
    } catch { /* progress is cosmetic */ }
    await sleep(pollMs);
  }
}

export const put = {
  summary: 'Upload files (resumable, integrity-checked)',
  usage: 'put <file...> [--link] [--folder NAME] [--expiry-days N] [--notes TEXT] [--no-wait]',
  auth: true,
  files: true,
  options: {
    link: { type: 'boolean', description: 'anyone with the link can open it (default: restricted)' },
    folder: { type: 'string', description: 'folder name' },
    'expiry-days': { type: 'string', description: 'delete after N days' },
    notes: { type: 'string', description: 'note text stored with the file' },
    'no-wait': { type: 'boolean', description: 'return once the bytes are on the server' },
  },
  async run({ api, args, positionals, json }) {
    if (!positionals.length) throw usageError('at least one file required');
    const days = args['expiry-days'];
    if (days !== undefined && !(Number(days) > 0)) throw usageError('--expiry-days must be a positive number');
    const progress = makeProgress(json);
    const files = [];
    const human = [];
    try {
      for (const path of positionals) {
        let st;
        try { st = await fsp.stat(path); } catch { throw new CliError('not_found', `No such file: ${path}`, { exit: EXIT.NOT_FOUND }); }
        if (!st.isFile()) throw usageError(`${path} is not a file`);
        const uploadId = crypto.randomUUID();
        const localSha = sha256File(path);
        localSha.catch(() => {}); // surfaced below when awaited
        const fields = { upload_id: uploadId, access: args.link ? 'link' : 'restricted', folder: args.folder, expiry_days: days, notes: args.notes };
        try {
          const r = await uploadResumable(api, path, fields, {
            onProgress: (n, total) => progress.update(`${path}  ${humanSize(n)} / ${humanSize(total)}`),
            onResume: (n) => progress.update(`${path}  resuming at ${humanSize(n)}`),
          });
          let remote = r.file ?? {};
          let state = r.bg_upload ? 'pending' : 'done';
          let sha = null;
          if (!args['no-wait']) {
            const f = await waitForPush(api, r.slug, uploadId, progress);
            state = f.tg_upload_status;
            sha = f.sha256 ?? null;
            remote = { ...remote, ...f };
            if (state === 'failed') {
              throw new CliError('upload_failed', `Storage push failed for ${path}${f.upload_error_kind ? ` (${f.upload_error_kind})` : ''}`,
                { hint: 'run `voidbox put` again', data: { files, slug: r.slug, error_kind: f.upload_error_kind ?? null } });
            }
          }
          const local = await localSha;
          const entry = {
            path, slug: r.slug, url: shareUrl(r.slug), name: remote.name ?? basename(path), size: st.size, storage_mode: r.storage_mode,
            access: fields.access, status: state, sha256: local,
            verified: state !== 'done' ? null : sha !== null && sha === local,
          };
          files.push(entry);
          human.push(`${entry.slug}  ${entry.url}  ${humanSize(st.size)}  ${state}${entry.verified === null ? '' : entry.verified ? '  verified' : '  NOT VERIFIED'}`);
          progress.done();
        } catch (e) { progress.done(); if (e instanceof CliError && !e.data) e.data = { files }; throw e; }
      }
    } finally { progress.done(); }
    return { data: { files }, human };
  },
};
