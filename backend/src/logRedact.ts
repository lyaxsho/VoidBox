// Keeps secrets out of the logs. Imported once, first thing, by index.ts (and by the upload worker).
// Axios errors print their whole request (URL with the bot token, headers) when logged as objects,
// so they are reduced to one line, and every log line is scrubbed of token-shaped strings.
import util from 'node:util';

const SECRET_PATTERNS: [RegExp, string][] = [
  // Telegram Bot API token inside URLs: /bot<id>:<secret>/ and /file/bot<id>:<secret>/ (also URL-encoded ':')
  [/bot\d{6,}(?::|%3A)[A-Za-z0-9_-]{20,}/gi, 'bot<redacted>'],
  [/\b\d{6,}(?::|%3A)AA[A-Za-z0-9_-]{20,}/g, '<redacted-bot-token>'], // bare bot token
  // Authorization headers, however they are printed: "Authorization: Bearer x", authorization: 'x', "Authorization":"x"
  [/(authorization['"]?\s*[:=]\s*['"]?)(?:(?:Bearer|Basic|Bot|Token)\s+)?[^\s'",}]+/gi, '$1<redacted>'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1<redacted>'],
  // Tokens in query strings: download links (?token=<jwt>), API keys
  [/([?&](?:token|access_token|download_token|key|api_key|sig|signature|grant)=)[^&\s'"]+/gi, '$1<redacted>'],
  // Any JWT, wherever it appears (download tokens, session tokens)
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '<redacted-jwt>'],
  // GramJS session strings passed around as sessionStr / session
  [/((?:sessionStr|session_string|telegram_session)['"]?\s*[:=]\s*['"]?)[^\s'",}]{20,}/gi, '$1<redacted>'],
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
