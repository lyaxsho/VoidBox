import { CliError, EXIT, usageError, humanSize, relTime, table } from '../output.mjs';
import { DEFAULT_SITE } from '../config.mjs';

export const shareUrl = (slug) => `${(process.env.VOIDBOX_SITE || DEFAULT_SITE).replace(/\/+$/, '')}/file/${slug}`;
const slugArg = (p) => { if (!p[0]) throw usageError('slug required'); return p[0]; };
const posInt = (v, flag) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw usageError(`--${flag} must be a positive integer`);
  return n;
};

export const limits = {
  summary: 'Show upload limits',
  usage: 'limits',
  auth: true,
  options: {},
  async run({ api }) {
    const l = await api.json('/limits');
    return { data: l, human: [`max upload     ${humanSize(l.maxUploadBytes)}`, `telegram part  ${humanSize(l.telegramPartBytes)}`] };
  },
};

export const ls = {
  summary: 'List your files',
  usage: 'ls [--limit N] [--type file|note] [--search text]',
  auth: true,
  options: {
    limit: { type: 'string', description: 'max rows' },
    type: { type: 'string', description: 'file or note' },
    search: { type: 'string', description: 'name contains text (case-insensitive)' },
  },
  async run({ api, args }) {
    const limit = posInt(args.limit, 'limit');
    if (args.type && !['file', 'note'].includes(args.type)) throw usageError('--type must be file or note');
    let files = (await api.json('/mydrops?lite=1')).files || [];
    if (args.type) files = files.filter((f) => (f.type || 'file') === args.type);
    if (args.search) files = files.filter((f) => String(f.name).toLowerCase().includes(args.search.toLowerCase()));
    if (limit) files = files.slice(0, limit);
    const rows = files.map((f) => [f.slug, f.name, humanSize(f.size), f.storage_mode ?? '-', relTime(f.created_at), f.expiry_at ? relTime(f.expiry_at) : 'never']);
    return { data: { files }, human: files.length ? table(rows, ['SLUG', 'NAME', 'SIZE', 'MODE', 'CREATED', 'EXPIRY']) : 'No files.' };
  },
};

export const info = {
  summary: 'Show details of one file',
  usage: 'info <slug>',
  auth: true,
  options: {},
  async run({ api, positionals }) {
    const slug = slugArg(positionals);
    const f = await api.json(`/file/${encodeURIComponent(slug)}`);
    const data = { slug, url: shareUrl(slug), ...f };
    return {
      data,
      human: [`${f.name}`, `slug    ${slug}`, `url     ${data.url}`, `size    ${humanSize(f.size)}`, `mode    ${f.storage_mode}`, `access  ${f.access}`,
        `status  ${f.tg_upload_status}`, `sha256  ${f.sha256 ?? '-'}`, `created ${relTime(f.created_at)}`, `expiry  ${f.expiry_at ? relTime(f.expiry_at) : 'never'}`],
    };
  },
};

export const status = {
  summary: 'Show the storage push status of a file',
  usage: 'status <slug>',
  auth: true,
  options: {},
  async run({ api, positionals }) {
    const slug = slugArg(positionals);
    const f = await api.json(`/file/${encodeURIComponent(slug)}`);
    const data = { slug, status: f.tg_upload_status, sha256: f.sha256 ?? null, error_kind: f.upload_error_kind ?? null };
    return { data, human: `${slug}: ${data.status}${data.error_kind ? ` (${data.error_kind})` : ''}  sha256 ${data.sha256 ?? '-'}` };
  },
};

export const rm = {
  summary: 'Permanently delete files',
  usage: 'rm <slug...> --yes',
  auth: true,
  options: { yes: { type: 'boolean', description: 'confirm the permanent delete' } },
  async run({ api, args, positionals }) {
    if (!positionals.length) throw usageError('slug required');
    if (!args.yes) throw new CliError('confirmation_required', `Refusing to permanently delete ${positionals.join(', ')}`, { exit: EXIT.CONFLICT, hint: 'add --yes' });
    const removed = [];
    for (const slug of positionals) {
      try { await api.json(`/mydrops/${encodeURIComponent(slug)}`, { method: 'DELETE' }); removed.push(slug); }
      catch (e) { e.data = { removed }; throw e; }
    }
    return { data: { removed }, human: removed.map((s) => `deleted ${s}`) };
  },
};
