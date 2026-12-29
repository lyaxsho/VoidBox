import './helpers/memoryDb.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { linkState, reserveTry, triesLeft, resetTries, makeGrant, checkGrant, newToken, TOKEN_RE, MAX_TRIES, TRY_WINDOW_MS, GRANT_MS } from '../dist/shareLinks.js';
import { fingerprint } from '../dist/idempotency.js';
import { buildSpec } from '../dist/openapi.js';

test('link states', () => {
  const now = Date.now();
  assert.equal(linkState({ downloads: 0 }, now), 'active');
  assert.equal(linkState({ downloads: 0, revoked_at: new Date() }, now), 'revoked');
  assert.equal(linkState({ downloads: 0, expires_at: new Date(now - 1) }, now), 'expired');
  assert.equal(linkState({ downloads: 3, max_downloads: 3 }, now), 'limit');
  assert.equal(linkState({ downloads: 2, max_downloads: 3, expires_at: new Date(now + 1000) }, now), 'active');
});
test('token is 16 bytes hex', () => { assert.match(newToken(), TOKEN_RE); assert.notEqual(newToken(), newToken()); });
test('5 tries per 5 minutes, reserved up front', async () => {
  const t = 'a'.repeat(32), now = 1_000_000;
  for (let i = 0; i < MAX_TRIES; i++) assert.equal(await reserveTry(t, now + i), null);
  assert.equal(await triesLeft(t, now + 10), 0);
  const wait = await reserveTry(t, now + 10);
  assert.ok(wait > 0 && wait <= TRY_WINDOW_MS);
  assert.equal(await reserveTry(t, now + TRY_WINDOW_MS + 1), null, 'window slides');
  await resetTries(t); assert.equal(await triesLeft(t, now), MAX_TRIES);
});
test('grant: valid, expires, dies on password change, rejects tampering', () => {
  const tok = 'b'.repeat(32), now = Date.now();
  const { grant, exp } = makeGrant(tok, 'hash1', now);
  assert.equal(exp - now, GRANT_MS);
  assert.ok(checkGrant(grant, tok, 'hash1', now + 1000));
  assert.ok(!checkGrant(grant, tok, 'hash1', exp + 1), 'expired');
  assert.ok(!checkGrant(grant, tok, 'hash2', now), 'password changed');
  assert.ok(!checkGrant(grant, 'c'.repeat(32), 'hash1', now), 'other link');
  assert.ok(!checkGrant(grant.slice(0, -2) + 'xx', tok, 'hash1', now));
  assert.ok(!checkGrant(undefined, tok, 'hash1', now));
});
test('idempotency fingerprint follows body + path', () => {
  const a = fingerprint({ method: 'POST', originalUrl: '/api/links', body: { a: 1 } });
  assert.equal(a, fingerprint({ method: 'POST', originalUrl: '/api/links', body: { a: 1 } }));
  assert.notEqual(a, fingerprint({ method: 'POST', originalUrl: '/api/links', body: { a: 2 } }));
  assert.notEqual(a, fingerprint({ method: 'PATCH', originalUrl: '/api/links', body: { a: 1 } }));
});
test('openapi spec lists link routes, public ones without security', () => {
  const s = buildSpec();
  assert.equal(s.openapi, '3.1.0');
  assert.ok(s.paths['/mydrops/{slug}/links'].post.parameters.some((p) => p.name === 'Idempotency-Key'));
  assert.deepEqual(s.paths['/s/{token}'].get.security, []);
});
