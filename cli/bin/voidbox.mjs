#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { registry } from '../src/commands/index.mjs';
import { Api } from '../src/api.mjs';
import { checkApi, resolveConfig } from '../src/config.mjs';
import { CliError, EXIT, usageError, printOk, printError } from '../src/output.mjs';

const argv = process.argv.slice(2);
// After "--" everything is a file name or slug, whatever it looks like.
const end = argv.indexOf('--');
const flags = end < 0 ? argv : argv.slice(0, end);
// --json, or stdout piped/redirected (agents, scripts); --plain forces the table.
const json = flags.includes('--json') || (!process.stdout.isTTY && !flags.includes('--plain'));
const name = flags.find((a) => !a.startsWith('-'));

function help() {
  const lines = ['voidbox <command> [options]  (JSON when piped or with --json; --plain for tables)', ''];
  for (const [n, c] of Object.entries(registry)) lines.push(`  ${c.usage.padEnd(66)} ${c.summary}`);
  return lines.join('\n');
}

async function main() {
  if (!name || name === 'help' || flags.includes('--help') || flags.includes('-h')) {
    const cmd = registry[name];
    process.stdout.write((cmd ? `${cmd.usage}\n${cmd.summary}\n` : help() + '\n'));
    return EXIT.OK;
  }
  const cmd = registry[name];
  if (!cmd) throw usageError(`unknown command: ${name}`, 'run `voidbox help`');

  // `put *` in a folder with a file called "--link" must not change how the others are shared.
  const twin = cmd.files && flags.find((a) => a.startsWith('-') && fs.existsSync(a));
  if (twin) throw usageError(`"${twin}" is an option and also a file here`, `write the options first, then -- and the files: voidbox ${name} -- ./*`);

  let parsed;
  try {
    parsed = parseArgs({ args: argv.filter((a, i) => !(a === name && i === argv.indexOf(name))), allowPositionals: true,
      options: { json: { type: 'boolean' }, plain: { type: 'boolean' }, ...cmd.options } });
  } catch (e) { throw usageError(e.message, `usage: voidbox ${cmd.usage}`); }

  const cfg = resolveConfig();
  if (cmd.auth) cfg.api = checkApi(cfg.api);
  if (cmd.auth && !cfg.token) throw new CliError('auth', 'Not logged in', { exit: EXIT.AUTH, hint: 'run `voidbox login` or set VOIDBOX_TOKEN' });
  const out = await cmd.run({ args: parsed.values, positionals: parsed.positionals, json, api: new Api(cfg) });
  printOk(name, out.data, out.human, json);
  return EXIT.OK;
}

main().then((code) => { process.exitCode = code; }, (err) => { process.exitCode = printError(name, err, json); });
