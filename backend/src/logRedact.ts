// Keeps secrets out of the logs. Imported once, first thing, by index.ts.
// Axios errors print their whole request (URL with the bot token, headers) when logged as objects,
// so they are reduced to one line, and every log line is scrubbed of token-shaped strings.
import util from 'node:util';

const SECRET_PATTERNS: [RegExp, string][] = [
  [/bot\d{6,}:[A-Za-z0-9_-]{30,}/g, 'bot<redacted>'], // Telegram Bot API token inside URLs
  [/\b\d{6,}:AA[A-Za-z0-9_-]{30,}\b/g, '<redacted-bot-token>'], // bare bot token
  [/(Bearer\s+)[A-Za-z0-9._-]{20,}/gi, '$1<redacted>'],
  [/([?&](?:token|access_token|key)=)[^&\s'"]+/gi, '$1<redacted>'],
];

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

function brief(arg: unknown): unknown {
  const e = arg as { isAxiosError?: boolean; message?: string; code?: string; config?: { method?: string; url?: string }; response?: { status?: number } };
  if (e && typeof e === 'object' && e.isAxiosError) {
    const target = e.config?.url ? ` ${String(e.config.method || 'get').toUpperCase()} ${e.config.url}` : '';
    return `AxiosError: ${e.message}${e.code ? ` (${e.code})` : ''}${e.response?.status ? ` status ${e.response.status}` : ''}${target}`;
  }
  return arg;
}

for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => original(redact(util.format(...args.map(brief))));
}
