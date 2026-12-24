import { Api } from '../api.mjs';
import { saveLogin, clearLogin, resolveConfig, maskToken, checkApi, DEFAULT_API } from '../config.mjs';
import { readSecret } from '../secret.mjs';
import { usageError } from '../output.mjs';

const describe = (me) => ({
  user: me.user,
  token: { ...me.token, prefix: me.token?.prefix ?? undefined },
});

export const login = {
  summary: 'Validate a personal access token and save it',
  usage: 'login [--api <url>]  (asks for the token; piped stdin also works)',
  options: { token: { type: 'string', description: 'personal access token; other programs on this computer can see it here, so prefer the prompt or stdin' }, api: { type: 'string', description: 'API base URL' } },
  async run({ args, json }) {
    const api = checkApi(args.api || process.env.VOIDBOX_API || DEFAULT_API);
    if (!json) {
      if (args.token) process.stderr.write('note: a token in the command stays in your shell history; run `voidbox login` and paste it instead\n');
      if (api !== DEFAULT_API) process.stderr.write(`note: the token goes to ${api}\n`);
    }
    const token = args.token ?? (await readSecret('Token (vbp_...)')).trim();
    if (!token.startsWith('vbp_')) throw usageError('that is not a VoidBox token (vbp_...)', 'create one in VoidBox settings');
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
