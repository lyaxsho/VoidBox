import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  hashUploadPlan, hashRange, stableRandomId, buildCaption, parseCaption, classifyUploadError, isLoginDead,
  IntegrityError, CAPTION_MAX,
} from '../dist/uploadIntegrity.js';
import { splitParts } from '../dist/secureUpload.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function tmpFile(bytes) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-int-'));
  const p = path.join(dir, 'f.bin');
  await fs.writeFile(p, bytes);
  return p;
}

test('hashUploadPlan: whole + per-part hashes match, parts straddle read buffers', async () => {
  const data = crypto.randomBytes(3 * 1024 * 1024 + 12345);
  const p = await tmpFile(data);
  const ranges = splitParts(data.length, 1024 * 1024 + 7); // odd part size crosses 1 MiB read chunks
  const got = await hashUploadPlan(p, data.length, ranges);
  assert.equal(got.sha256, sha(data));
  assert.equal(got.parts.length, ranges.length);
  for (const part of got.parts) {
    assert.equal(part.sha256, sha(data.subarray(part.offset, part.offset + part.size)));
    assert.equal(await hashRange(p, part.offset, part.size), part.sha256);
  }
});

test('hashUploadPlan: empty file is one empty part', async () => {
  const p = await tmpFile(Buffer.alloc(0));
  const got = await hashUploadPlan(p, 0, splitParts(0, 100));
  assert.equal(got.sha256, sha(Buffer.alloc(0)));
  assert.equal(got.parts.length, 1);
  assert.equal(got.parts[0].sha256, sha(Buffer.alloc(0)));
});

test('hashUploadPlan: truncated or grown file is an IntegrityError', async () => {
  const data = crypto.randomBytes(5000);
  const p = await tmpFile(data);
  await assert.rejects(hashUploadPlan(p, 6000, splitParts(6000, 2000)), IntegrityError);
  await assert.rejects(hashUploadPlan(p, 4000, splitParts(4000, 2000)), IntegrityError);
});

test('stableRandomId: deterministic, positive 63-bit, differs per step and job', () => {
  const a = stableRandomId('slugA', 'part:0');
  assert.equal(a, stableRandomId('slugA', 'part:0'));
  assert.notEqual(a, stableRandomId('slugA', 'part:1'));
  assert.notEqual(a, stableRandomId('slugB', 'part:0'));
  assert.ok(a > 0n && a <= 0x7fffffffffffffffn);
});

test('caption round-trips; name only when given; always ≤ 1024 chars', () => {
  const base = { slug: 'AbC_123-xyz', index: 2, total: 5, partSize: 2097152000, partSha256: 'a'.repeat(64), fileSize: 9e9, fileSha256: 'b'.repeat(64) };
  const plain = buildCaption(base);
  assert.ok(!plain.includes('|n='));
  assert.deepEqual(parseCaption(plain), { ...base, name: undefined });

  const named = buildCaption({ ...base, name: 'Holiday 🎉 | photos=2026.zip' });
  assert.equal(parseCaption(named).name, 'Holiday 🎉 | photos=2026.zip');

  const long = buildCaption({ ...base, name: '名'.repeat(2000) });
  assert.ok(long.length <= CAPTION_MAX, `caption ${long.length} chars`);
  assert.ok(parseCaption(long).name.startsWith('名'));
});

test('parseCaption ignores foreign captions', () => {
  assert.equal(parseCaption(''), null);
  assert.equal(parseCaption(null), null);
  assert.equal(parseCaption('my holiday video'), null);
  assert.equal(parseCaption('vb1|p=1/2'), null); // no slug
});

test('isLoginDead: an ended login, not missing rights or a missing channel', () => {
  for (const m of ['AUTH_KEY_UNREGISTERED', 'SESSION_REVOKED', 'SESSION_EXPIRED', 'USER_DEACTIVATED_BAN']) assert.equal(isLoginDead(new Error(m)), true, m);
  for (const m of ['CHAT_WRITE_FORBIDDEN', 'CHAT_ADMIN_REQUIRED', 'CHANNEL_INVALID', 'TIMEOUT']) assert.equal(isLoginDead(new Error(m)), false, m);
});

test('classifyUploadError buckets', () => {
  const k = (e) => classifyUploadError(e).kind;
  assert.equal(k(new IntegrityError('x')), 'integrity');
  assert.equal(k(Object.assign(new Error('no space'), { code: 'ENOSPC' })), 'storage_full');
  assert.equal(k(Object.assign(new Error('gone'), { code: 'ENOENT' })), 'source_gone');
  assert.equal(k({ errorMessage: 'FLOOD_WAIT_30', message: 'A wait of 30 seconds is required' }), 'rate_limit');
  assert.equal(k({ response: { status: 429 }, message: 'Request failed with status code 429' }), 'rate_limit');
  assert.equal(k(new Error('AUTH_KEY_UNREGISTERED')), 'auth');
  assert.equal(k(new Error('CHAT_WRITE_FORBIDDEN')), 'auth');
  assert.equal(k(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })), 'network');
  assert.equal(k(new Error('TIMEOUT')), 'network');
  assert.equal(k({ response: { status: 502 }, message: 'Bad Gateway' }), 'network');
  assert.equal(k(new Error('FILE_PARTS_INVALID')), 'telegram_rejected');
  assert.equal(k(new Error('something odd')), 'unknown');
  assert.equal(classifyUploadError(new Error('TIMEOUT')).retryable, true);
  assert.equal(classifyUploadError(new IntegrityError('x')).retryable, false);
});
