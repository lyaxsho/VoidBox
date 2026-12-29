// Keeps secrets out of the logs. Imported once, first thing, by index.ts (and by the upload worker).
// Axios errors print their whole request (URL with the bot token, headers) when logged as objects,
// so they are reduced to one line, and every log line is scrubbed of token-shaped strings.
import util from 'node:util';

// JSON and util.inspect quote values differently. Consume a complete quoted string
// (including escaped quotes) before falling back to an unquoted field.
const quoted = String.raw`"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'|\x60(?:[^\x60\\\r\n]|\\.)*\x60`;
const privateHeaders = /(?:authorization|x-link-grant|x-admin-secret|x-vb-internal|cookie|set-cookie)/i;
const privateFields = /(?:grant|token|(?:access|download|thumb|password_reset|magic_link|email_verify)_token|tempToken|secret|password(?:_hash)?|passphrase|phoneCode(?:Hash)?|session(?:Str|_string)?|telegram_session)/i;

const SECRET_PATTERNS: [RegExp, string][] = [
  // Telegram Bot API token inside URLs: /bot<id>:<secret>/ and /file/bot<id>:<secret>/ (also URL-encoded ':')
  [/bot\d{6,}(?::|%3A)[A-Za-z0-9_-]{20,}/gi, 'bot<redacted>'],
  [/\b\d{6,}(?::|%3A)AA[A-Za-z0-9_-]{20,}/g, '<redacted-bot-token>'], // bare bot token
  // Cookie lists, Set-Cookie arrays, Node's alternating rawHeaders, or plain HTTP header lines.
  [new RegExp(String.raw`(\b${privateHeaders.source}(?:['"]?[ \t]*[:=]|['"],)\s*)(?:${quoted}|\[[^\]]*\]|[^\r\n]+)`, 'gi'), '$1<redacted>'],
  // Standalone share and reading cookies include part of the link or reading key in their names.
  [/\bvb_(sl|r)_[\w-]+=['"]?[^;\s'",}]+/gi, 'vb_$1_<redacted>'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1<redacted>'],
  [/\bvbp_[A-Za-z0-9_-]{20,}/g, '<redacted-api-token>'],
  // Share URLs carry the secret in the path. Keep the operation and other diagnostics.
  [/(\/s\/)[^/?#\s'",}]+/gi, '$1<redacted>'],
  [/(%2fs%2f)[a-f0-9]{32}/gi, '$1<redacted>'],
  [/((?:%3f|%26)(?:token|grant)%3d)[a-z0-9._~-]+/gi, '$1<redacted>'],
  // Tokens in query strings: download links (?token=<jwt>), API keys
  [/([?&](?:token|access_token|download_token|thumb_token|key|api_key|sig|signature|grant|password|passphrase)=)[^&\s'"]+/gi, '$1<redacted>'],
  // Any JWT, wherever it appears (download tokens, session tokens)
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '<redacted-jwt>'],
  // Request/response fields, retaining any following query parameters.
  [new RegExp(String.raw`(\b${privateFields.source}['"]?[ \t]*[:=]\s*)(?:${quoted}|[^&\s'",}]+)`, 'gi'), '$1<redacted>'],
];

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

type AxiosLike = {
  isAxiosError?: boolean; message?: string; code?: string;
  config?: { method?: string; url?: string; baseURL?: string }; response?: { status?: number; data?: any };
};

function axiosLine(e: AxiosLike): string {
  const url = e.config?.url ? `${e.config.baseURL && !/^https?:/.test(e.config.url) ? e.config.baseURL : ''}${e.config.url}` : '';
  const target = url ? ` ${String(e.config?.method || 'get').toUpperCase()} ${url.split('?')[0]}` : '';
  const desc = typeof e.response?.data?.description === 'string' ? ` (${e.response.data.description})` : '';
  return `AxiosError: ${e.message}${e.code ? ` (${e.code})` : ''}${e.response?.status ? ` status ${e.response.status}` : ''}${desc}${target}`;
}

/** Axios errors (also when wrapped as another error's cause) become one line without headers or bodies. */
export function brief(arg: unknown): unknown {
  const e = arg as AxiosLike & { cause?: unknown; stack?: string };
  if (!e || typeof e !== 'object') return arg;
  if (e.isAxiosError) return axiosLine(e);
  const cause = e.cause as AxiosLike | undefined;
  if (arg instanceof Error && cause && typeof cause === 'object' && cause.isAxiosError) {
    return `${e.stack || `${(arg as Error).name}: ${(arg as Error).message}`}\n  caused by ${axiosLine(cause)}`;
  }
  return arg;
}

/** One log line, built the way console builds it, with secrets removed. */
export function formatSafe(args: unknown[]): string {
  return redact(util.format(...args.map(brief)));
}

for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => original(formatSafe(args));
}
