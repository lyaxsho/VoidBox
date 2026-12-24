import { CliError, EXIT, usageError, relTime, table } from '../output.mjs';
import { DEFAULT_SITE } from '../config.mjs';

export const linkUrl = (token) => `${(process.env.VOIDBOX_SITE || DEFAULT_SITE).replace(/\/+$/, '')}/s/${token}`;

/** "7d", "24h", "30m", "never" → body fields for the API. */
export function parseExpires(v) {
  if (v === undefined) return {};
  if (v === 'never' || v === '0') return { expires_in_days: 0 };
  const m = /^(\d+(?:\.\d+)?)([mhdw])$/.exec(v);
  if (!m) throw usageError('--expires must look like 30m, 24h, 7d, 2w or never');
  const days = Number(m[1]) * { m: 1 / 1440, h: 1 / 24, d: 1, w: 7 }[m[2]];
  if (!(days > 0) || days > 3650) throw usageError('--expires out of range');
  return { expires_in_days: days };
}

/** The link password: a hidden prompt on a terminal, else the first line of stdin. Never argv (shell history). */
async function readPassword() {
  if (!process.stdin.isTTY) {
    let s = ''; for await (const c of process.stdin) s += c;
    return s.split(/\r?\n/)[0];
  }
  process.stderr.write('Link password: ');
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
  return await new Promise((resolve, reject) => {
    let pw = '';
    const done = (fn) => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', on); process.stderr.write('\n'); fn(); };
    const on = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') return done(() => resolve(pw));
        if (c === '\u0003') return done(() => reject(usageError('cancelled')));
        if (c === '\u007f' || c === '\b') pw = pw.slice(0, -1); else pw += c;
      }
    };
    process.stdin.on('data', on);
  });
}

const row = (l) => [l.token, l.label || '-', l.has_password ? 'password' : 'open', l.expires_at ? relTime(l.expires_at) : 'never',
  l.max_downloads ? `${l.downloads}/${l.max_downloads}` : String(l.downloads), l.off ? 'off (restricted)' : l.state];
const HEAD = ['TOKEN', 'LABEL', 'ACCESS', 'EXPIRES', 'DOWNLOADS', 'STATE'];
const withUrl = (l) => ({ ...l, url: linkUrl(l.token) });

export const share = {
  summary: 'Make, list or revoke share links',
  usage: 'share <slug> [--expires 7d|never] [--password] [--max N] [--label text] | share ls [slug] | share revoke <token...>',
  auth: true,
  options: {
    expires: { type: 'string', description: '30m, 24h, 7d, 2w or never (default 7d, capped at the file expiry)' },
    password: { type: 'boolean', description: 'protect with a password (prompted; piped stdin also works)' },
    max: { type: 'string', description: 'max downloads' },
    label: { type: 'string', description: 'name shown in your link list' },
  },
  async run({ api, args, positionals }) {
    const [first, ...rest] = positionals;
    if (!first) throw usageError('slug required', 'voidbox share <slug>');

    if (first === 'ls') {
      const body = rest[0] ? await api.json(`/mydrops/${encodeURIComponent(rest[0])}/links`) : await api.json('/links');
      const links = body.links.map(withUrl);
      return { data: { links }, human: links.length ? table(links.map(row), HEAD) : 'No links.' };
    }

    if (first === 'revoke') {
      if (!rest.length) throw usageError('token required', 'voidbox share revoke <token>');
      const all = (await api.json('/links')).links;
      const revoked = [];
      for (const t of rest) {
        const l = all.find((x) => x.token === t || x.id === t);
        if (!l) throw new CliError('not_found', `No link ${t}`, { exit: EXIT.NOT_FOUND, data: { revoked } });
        await api.json(`/links/${encodeURIComponent(l.id)}`, { method: 'DELETE' });
        revoked.push(l.token);
      }
      return { data: { revoked }, human: revoked.map((t) => `revoked ${t}`) };
    }

    const body = { ...parseExpires(args.expires) };
    if (args.label !== undefined) body.label = args.label;
    if (args.max !== undefined) {
      const n = Number(args.max);
      if (!Number.isInteger(n) || n < 1) throw usageError('--max must be a positive integer');
      body.max_downloads = n;
    }
    if (args.password) {
      body.password = await readPassword();
      if (body.password.length < 8) throw usageError('password must be at least 8 characters');
    }
    const l = withUrl(await api.json(`/mydrops/${encodeURIComponent(first)}/links`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    return {
      data: l,
      human: [l.url, `expires  ${l.expires_at ? relTime(l.expires_at) : 'never'}`, `access   ${l.has_password ? 'password' : 'anyone with the link'}`,
        ...(l.was_restricted ? ['note     the file was restricted; the share links you made now open it'] : []),
        ...(l.max_downloads ? [`max      ${l.max_downloads} downloads`] : [])],
    };
  },
};
