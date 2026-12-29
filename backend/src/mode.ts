/**
 * Local development is asked for by name: VOIDBOX_LOCAL_DEV=1, and never together with
 * NODE_ENV=production. Only then are request limits relaxed, a built-in JWT secret used, email
 * verification optional and codes printed to the log. Any other start gets the strict rules, so a
 * missing or copied setting can't turn a public server into a development one.
 */
import './env.js';

const on = (v: string | undefined) => v === '1' || v === 'true';
export const LOCAL_DEV = on(process.env.VOIDBOX_LOCAL_DEV) && process.env.NODE_ENV !== 'production';

const LOCAL_SECRET = 'voidbox-dev-secret-not-for-production';
const EXAMPLE_SECRETS = new Set([LOCAL_SECRET, 'change-me-in-production', 'change-me', 'changeme', 'secret']);

/** The secret sessions are signed with. Throws when it is missing or one anybody can read in this repo. */
export function jwtSecret(value = process.env.JWT_SECRET, localDev = LOCAL_DEV): string {
  const secret = value?.trim() ?? '';
  if (secret && !EXAMPLE_SECRETS.has(secret.toLowerCase())) {
    if (!localDev && secret.length < 32) {
      throw new Error('JWT_SECRET is too short. Use at least 32 random characters (openssl rand -hex 64).');
    }
    return value!;
  }
  if (localDev) return value || LOCAL_SECRET;
  throw new Error(`JWT_SECRET is ${secret ? 'an example value' : 'not set'}. Set it to a long random value (openssl rand -hex 64), or set VOIDBOX_LOCAL_DEV=1 for local development.`);
}

/** The optional admin secret ('' = none). One short enough to guess opens every account's data, so it is switched off. */
export function adminSecret(value = process.env.ADMIN_SECRET, localDev = LOCAL_DEV): string {
  const secret = value ?? '';
  if (secret && !localDev && secret.trim().length < 16) {
    console.error('[admin] ADMIN_SECRET is too short, so it is switched off. Use at least 16 random characters (openssl rand -hex 32). Admin accounts still work.');
    return '';
  }
  return secret;
}

/**
 * Several API processes share one database (MULTI_WORKER=1). Request limits, sign-in checks and readings then live
 * in MongoDB. One process keeps them in memory: each trip to the database can take longer than the rest of a request.
 */
export const MULTI_WORKER = on(process.env.MULTI_WORKER);
