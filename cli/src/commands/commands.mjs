import { registry } from './index.mjs';

export const commands = {
  summary: 'Machine-readable manifest of commands and flags',
  usage: 'commands --json',
  options: {},
  async run() {
    const list = Object.entries(registry).map(([name, c]) => ({
      name, summary: c.summary, usage: c.usage, auth_required: !!c.auth,
      flags: [{ name: 'json', type: 'boolean', description: 'machine-readable output' },
        ...Object.entries(c.options).map(([f, o]) => ({ name: f, ...(o.short && { short: o.short }), type: o.type, description: o.description }))],
    }));
    return {
      data: { commands: list, exit_codes: { 0: 'ok', 1: 'other', 2: 'invalid usage', 3: 'auth needed/invalid token', 4: 'not found', 5: 'conflict/needs confirmation', 6: 'timeout/server unavailable' } },
      human: list.map((c) => `${c.usage.padEnd(70)} ${c.summary}`),
    };
  },
};
