// Output contract: --json prints one envelope on stdout (ok) or stderr (error); nothing else on stdout.
export const EXIT = { OK: 0, OTHER: 1, USAGE: 2, AUTH: 3, NOT_FOUND: 4, CONFLICT: 5, UNAVAILABLE: 6 };

export class CliError extends Error {
  constructor(code, message, { exit = EXIT.OTHER, retryable = false, hint = null, status, body, data } = {}) {
    super(message);
    Object.assign(this, { code, exit, retryable, hint, status, body, data });
  }
}
export const usageError = (message, hint) => new CliError('usage', message, { exit: EXIT.USAGE, hint });

/** Names, labels and messages come from the server or other people: no control characters reach the terminal. */
export const clean = (v) => String(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '\ufffd');
const oneLine = (v) => JSON.stringify(v).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function printOk(command, data, human, json) {
  if (json) process.stdout.write(oneLine({ schema_version: 1, ok: true, command, data }) + '\n');
  else if (human != null) process.stdout.write([human].flat().map(clean).join('\n') + '\n');
}

export function printError(command, err, json) {
  const e = err instanceof CliError ? err : new CliError('error', err?.message || String(err));
  if (json) {
    const error = { code: e.code, message: e.message, retryable: e.retryable, hint: e.hint };
    const env = { schema_version: 1, ok: false, command, error, ...(e.data && { data: e.data }) };
    process.stderr.write(oneLine(env) + '\n');
  } else {
    process.stderr.write(`error: ${clean(e.message)}${e.hint ? ` (${clean(e.hint)})` : ''}\n`);
  }
  return e.exit;
}

export function humanSize(n) {
  if (!Number.isFinite(n)) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${i ? n.toFixed(n < 10 ? 1 : 0) : n} ${u[i]}`;
}

export function relTime(date, now = Date.now()) {
  if (!date) return '-';
  const s = Math.round((now - new Date(date).getTime()) / 1000);
  const abs = Math.abs(s);
  const [n, unit] = abs < 60 ? [abs, 's'] : abs < 3600 ? [abs / 60, 'm'] : abs < 86400 ? [abs / 3600, 'h'] : [abs / 86400, 'd'];
  const t = `${Math.floor(n)}${unit}`;
  return s >= 0 ? `${t} ago` : `in ${t}`;
}

export function table(rows, headers) {
  const all = [headers, ...rows].map((r) => r.map(clean));
  const w = headers.map((_, i) => Math.max(...all.map((r) => String(r[i]).length)));
  return all.map((r) => r.map((c, i) => String(c).padEnd(w[i])).join('  ').trimEnd());
}

/** Single-line progress on stderr, only for an interactive terminal and never with --json. */
export function makeProgress(json) {
  const on = !json && process.stderr.isTTY;
  return {
    update(text) { if (on) process.stderr.write(`\r\x1b[K${clean(text)}`); },
    done() { if (on) process.stderr.write('\r\x1b[K'); },
  };
}
