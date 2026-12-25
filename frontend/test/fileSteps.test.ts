// The list a file was opened from, and the tags that are offered.
import test from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>();
const box = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); }, get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null };
Object.assign(globalThis, { localStorage: box, sessionStorage: box });
kept.set('voidbox_user', '{"id":"u1"}');
const { placeOf, startTrail, trailFor } = await import('../src/lib/trail.ts');
const { setAccount } = await import('../src/lib/account.ts');

test('a page knows its list only when its own history entry names it', () => {
  const state = startTrail('b', ['a', 'b', 'c'], { from: 'Media', path: '/media' });
  assert.deepEqual(trailFor(state, 'b')?.slugs, ['a', 'b', 'c']);
  assert.equal(trailFor(null, 'b'), null);              // opened by a link
  assert.equal(trailFor(state, 'z'), null);             // not from that list
  const next = startTrail('x', ['x'], { from: 'My Drops', path: '/library?folder=1' });
  assert.equal(trailFor(state, 'b'), null);             // an older page of this tab
  assert.equal(trailFor(next, 'x')?.path, '/library?folder=1');
});
test('a very long list is kept around the file, and a file outside its list stands alone', () => {
  const all = Array.from({ length: 9000 }, (_, i) => `s${i}`), t = trailFor(startTrail('s7000', all, { from: 'My Drops', path: '/library' }), 's7000')!;
  assert.equal(t.slugs.length, 3000); assert.ok(t.slugs.includes('s6999') && t.slugs.includes('s7001'));
  assert.deepEqual(trailFor(startTrail('q', all, { from: 'My Drops', path: '/library' }), 'q')?.slugs, ['q']);
});
test('signing out forgets the list', () => {
  const state = startTrail('a', ['a', 'b'], { from: 'Dashboard', path: '/dashboard' });
  setAccount(null);
  assert.equal(trailFor(state, 'a'), null); assert.equal(kept.has('vb-trail'), false);
});
test('places', () => assert.deepEqual(['/media', '/library', '/dashboard'].map(placeOf), ['Media', 'My Drops', 'Dashboard']));
