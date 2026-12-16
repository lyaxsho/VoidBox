import { Api } from '../api.mjs';
import { saveLogin, clearLogin, resolveConfig, maskToken, DEFAULT_API } from '../config.mjs';
import { CliError, EXIT, usageError } from '../output.mjs';

const describe = (me) => ({
  user: me.user,
  token: { ...me.token, prefix: me.token?.prefix ?? undefined },
});

export const login = {
  summary: 'Validate a personal access token and save it',
  usage: 'login --token <vbp_...> [--api <url>]',
  options: { token: { type: 'string', description: 'personal access token (vbp_...)' }, api: { type: 'string', description: 'API base URL' } },
  async run({ args }) {
    const token = args.token;
    if (!token || !token.startsWith('vbp_')) throw usageError('--token <vbp_...> is required', 'create one in VoidBox settings');
    const api = (args.api || process.env.VOIDBOX_API || DEFAULT_API).replace(/\/+$/, '');
    const me = await new Api({ api, token }).json('/tokens/me');
    saveLogin({ api, token });
    return {
      data: { api, token_prefix: maskToken(token), ...describe(me) },
      human: `Logged in as ${me.user?.email} (token ${maskToken(token)}) on ${api}`,
    };
  },
};

export const logout = {
  summary: 'Remove the saved token',
  usage: 'logout',
  options: {},
  async run() {
    const removed = clearLogin();
    return { data: { removed }, human: removed ? 'Logged out.' : 'Not logged in.' };
  },
};

export const whoami = {
  summary: 'Show the account and token in use',
  usage: 'whoami',
  auth: true,
  options: {},
  async run({ api }) {
    const me = await api.json('/tokens/me');
    const { token } = resolveConfig();
    const t = me.token || {};
    return {
      data: { api: api.base, ...describe(me) },
      human: [
        `${me.user?.first_name ?? ''} <${me.user?.email}>`.trim(),
        `token   ${t.name ?? ''} (${t.prefix ?? maskToken(token)})`,
        `scopes  ${(t.scopes || []).join(', ') || '-'}`,
        `expires ${t.expires_at ?? 'never'}`,
        `api     ${api.base}`,
      ],
    };
  },
};
