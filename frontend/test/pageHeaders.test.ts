// What the site tells browsers and search engines about each page (vercel.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nextWait } from '../src/lib/telegramPace.ts';

const config = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
const headersFor = (path: string) => Object.fromEntries(config.headers
  .filter((h) => new RegExp(`^${h.source.replace(/:path\*/g, '.*')}$`).test(path))
  .flatMap((h) => h.headers.map((x) => [x.key, x.value])));

test('only the public pages are offered to search engines', () => {
  for (const p of ['/', '/policies', '/docs']) assert.equal(headersFor(p)['X-Robots-Tag'], undefined, p);
  for (const p of ['/s/abc', '/file/abc', '/media', '/links', '/shared', '/settings/developer', '/library', '/verify-email', '/magic-link', '/change-password', '/admin', '/policies/x', '/docs/x'])
    assert.equal(headersFor(p)['X-Robots-Tag'], 'noindex, nofollow', p);
});
test('no other site can put a page of this one in a frame', () => {
  for (const p of ['/', '/s/abc', '/settings/developer']) {
    assert.equal(headersFor(p)['X-Frame-Options'], 'DENY', p);
    assert.match(headersFor(p)['Content-Security-Policy'], /frame-ancestors 'none'/, p);
  }
});
test('waits asked for by the other side are kept within reason', () => {
  assert.deepEqual([nextWait(undefined, 3), nextWait(undefined, 0), nextWait(30, 3), nextWait(1e12, 0), nextWait(-5, 0), nextWait('x', 0), nextWait(0.0001, 1), nextWait(NaN, 0)], [0, 5, 30, 3600, 5, 5, 1, 5]);
});
