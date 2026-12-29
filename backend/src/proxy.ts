import { isIP } from 'node:net';
import type { Express, Request } from 'express';
import { isInternalRead } from './internalRead.js';

function proxyAddresses(value?: string): string[] {
  if (!value?.trim()) return [];
  const addresses = value.split(',').map(s => s.trim());
  for (const entry of addresses) {
    const [ip, prefix, extra] = entry.split('/');
    const family = isIP(ip);
    if (!family || ip.includes('%') || extra !== undefined ||
        (prefix !== undefined && (!/^[1-9]\d{0,2}$/.test(prefix) || Number(prefix) > (family === 4 ? 32 : 128)))) {
      throw new Error('TRUSTED_PROXY_IPS must contain comma-separated IP addresses or CIDRs with nonzero prefixes.');
    }
  }
  return addresses;
}

/** ZIP and media workers read downloads through the local HTTP server. They still need file access. */
function localDownload(req: Request, peer: string): boolean {
  return (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1') &&
    (req.method === 'GET' || req.method === 'HEAD') && /^\/api\/download\/[^/]+$/.test(req.path) && isInternalRead(req);
}

/**
 * An explicit list enables proxy-only ingress. Use Express's compiled matcher for both checks. Without one, a proxy
 * on this machine or its private network (Caddy next to the API) may name the visitor, one step back and no more:
 * otherwise everybody behind it would share one visitor's limits. 'none' believes no proxy at all.
 */
export function configureProxy(app: Express, value?: string): void {
  const none = value?.trim() === 'none', proxies = none ? [] : proxyAddresses(value);
  app.set('trust proxy', none ? false : proxies.length ? proxies : ['loopback', 'uniquelocal']);
  if (!none && !proxies.length) {
    const near: (ip: string, index: number) => boolean = app.get('trust proxy fn');
    app.set('trust proxy', (ip: string, index: number) => index === 0 && near(ip, index));
  }
  const trusted: (ip: string, index: number) => boolean = app.get('trust proxy fn');
  app.use((req, res, next) => {
    const peer = req.socket.remoteAddress ?? '';
    // Express uses X-Forwarded-For. Discard the independent Forwarded header in both modes.
    delete req.headers.forwarded;
    if (!trusted(peer, 0)) {
      if (proxies.length && !localDownload(req, peer)) {
        res.status(403).json({ error: 'A trusted proxy is required.' });
        return;
      }
      delete req.headers['x-forwarded-for'];
      delete req.headers['x-forwarded-host'];
      delete req.headers['x-forwarded-proto'];
    } else if (!isIP(req.ip ?? '')) {
      res.status(400).json({ error: 'Invalid forwarded client address.' });
      return;
    }
    next();
  });
}
