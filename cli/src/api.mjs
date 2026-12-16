import { CliError, EXIT } from './output.mjs';

const TIMEOUT_MS = 30_000;

export function httpError(status, body, fallback = `HTTP ${status}`) {
  const message = body?.error || fallback;
  const init = { status, body };
  if (status === 401 || status === 403) return new CliError('auth', message, { ...init, exit: EXIT.AUTH, hint: 'run `voidbox login --token <vbp_...>`' });
  if (status === 404 || status === 410) return new CliError('not_found', message, { ...init, exit: EXIT.NOT_FOUND });
  if (status === 409) return new CliError('conflict', message, { ...init, exit: EXIT.CONFLICT });
  if (status === 408 || status === 429 || status >= 500) return new CliError('unavailable', message, { ...init, exit: EXIT.UNAVAILABLE, retryable: true, hint: 'try again shortly' });
  return new CliError(body?.code || 'http_error', message, init);
}

export class Api {
  constructor({ api, token }) { this.base = api; this.token = token; }

  headers(extra) {
    return { ...(this.token && { Authorization: `Bearer ${this.token}` }), ...extra };
  }

  /** fetch that turns network failures into CliError. Does not check the status. */
  async raw(path, { timeout = TIMEOUT_MS, headers, ...init } = {}) {
    try {
      return await fetch(this.base + path, { ...init, headers: this.headers(headers), signal: timeout ? AbortSignal.timeout(timeout) : undefined });
    } catch (e) {
      const timedOut = e?.name === 'TimeoutError';
      const err = new CliError(timedOut ? 'timeout' : 'network', timedOut ? 'Request timed out' : `Cannot reach ${this.base} (${e?.cause?.code || e.message})`,
        { exit: EXIT.UNAVAILABLE, retryable: true, hint: 'check your connection or VOIDBOX_API' });
      err.network = true;
      throw err;
    }
  }

  /** JSON request; throws a mapped CliError for any non-2xx. */
  async json(path, init) {
    const res = await this.raw(path, init);
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw httpError(res.status, body);
    return body;
  }
}
