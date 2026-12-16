#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { registry } from '../src/commands/index.mjs';
import { Api } from '../src/api.mjs';
import { resolveConfig } from '../src/config.mjs';
import { CliError, EXIT, usageError, printOk, printError } from '../src/output.mjs';

const argv = process.argv.slice(2);
// --json, or stdout piped/redirected (agents, scripts); --plain forces the table.
const json = argv.includes('--json') || (!process.stdout.isTTY && !argv.includes('--plain'));
const name = argv.find((a) => !a.startsWith('-'));

function help() {
  const lines = ['voidbox <command> [options]  (JSON when piped or with --json; --plain for tables)', ''];
  for (const [n, c] of Object.entries(registry)) lines.push(`  ${c.usage.padEnd(66)} ${c.summary}`);
  return lines.join('\n');
}

async function main() {
  if (!name || name === 'help' || argv.includes('--help') || argv.includes('-h')) {
    const cmd = registry[name];
    process.stdout.write((cmd ? `${cmd.usage}\n${cmd.summary}\n` : help() + '\n'));
    return EXIT.OK;
  }
  const cmd = registry[name];
  if (!cmd) throw usageError(`unknown command: ${name}`, 'run `voidbox help`');

  let parsed;
  try {
    parsed = parseArgs({ args: argv.filter((a, i) => !(a === name && i === argv.indexOf(name))), allowPositionals: true,
      options: { json: { type: 'boolean' }, plain: { type: 'boolean' }, ...cmd.options } });
  } catch (e) { throw usageError(e.message, `usage: voidbox ${cmd.usage}`); }

  const cfg = resolveConfig();
  if (cmd.auth && !cfg.token) throw new CliError('auth', 'Not logged in', { exit: EXIT.AUTH, hint: 'run `voidbox login --token <vbp_...>` or set VOIDBOX_TOKEN' });
  const out = await cmd.run({ args: parsed.values, positionals: parsed.positionals, json, api: new Api(cfg) });
  printOk(name, out.data, out.human, json);
  return EXIT.OK;
}

main().then((code) => { process.exitCode = code; }, (err) => { process.exitCode = printError(name, err, json); });
