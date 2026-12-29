// One API process: what is asked on every request stays in memory, and still holds at once.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
delete process.env.MULTI_WORKER;
const { account, api, drop, jwtAuth, models, stop } = await import('./helpers/app.mjs');
const { calls, raw } = await import('./helpers/memoryDb.mjs');
const { Budget, takeBudgets } = await import('../dist/budget.js');
const { forgetLogins } = await import('../dist/sessions.js');
after(stop);

/** The collections one request touches. */
const trips = async (path, init) => {
  calls.length = 0;
  const r = await api(path, init); await r.arrayBuffer();
  assert.ok(r.ok, `${path}: ${r.status}`);
  return calls.map((c) => c.collection ?? c.name ?? c[0]);
};
const shared = ['ratecounters', 'budgetwindows', 'readings', 'endedsessions', 'users'];
const count = (slug) => raw('files').find((f) => f.slug === slug).download_count;

test('seeking, looking again and lists ask nothing that only several processes need', async () => {
  const me = await account(), slug = await drop(me, { bytes: Buffer.alloc(5000), mimetype: 'video/mp4', name: 'a.mp4' });
  await trips(`/download/${slug}?preview=1`, { as: me });
  for (const [path, headers] of [[`/download/${slug}?preview=1`, { range: 'bytes=900-1900' }], [`/download/${slug}?preview=1`, {}], ['/folders', {}]]) {
    const asked = await trips(path, { as: me, headers });
    assert.ok(asked.every(Boolean)); assert.deepEqual(asked.filter((c) => shared.includes(c)), [], path);
  }
});
test('downloads count once, a preview and seeking do not', async () => {
  const me = await account(), slug = await drop(me, { bytes: Buffer.alloc(5000), file: { access: 'link' } });
  const get = async (q, range) => (await api(`/download/${slug}${q}`, { headers: range ? { range } : {} })).arrayBuffer();
  await get('?preview=1'); await get('?preview=1', 'bytes=10-20'); await get('', 'bytes=4000-4999');
  assert.equal(count(slug), 0);
  await get(''); assert.equal(count(slug), 1);
  await get('', 'bytes=2000-4999'); assert.equal(count(slug), 1, 'going on with it');
});
test('a link with a limit still keeps its count in the database', async () => {
  const me = await account(), slug = await drop(me, { bytes: Buffer.alloc(5000) });
  const { token } = await (await api(`/mydrops/${slug}/links`, { as: me, method: 'POST', json: { max_downloads: 1 } })).json();
  assert.ok((await trips(`/s/${token}/download`)).includes('readings'));
  assert.equal((await api(`/s/${token}/download`, { headers: { 'user-agent': 'somebody else' } })).status, 410);
});
test('a link that is turned off stops at once', async () => {
  const me = await account(), slug = await drop(me, { bytes: Buffer.alloc(5000) });
  const { id, token } = await (await api(`/mydrops/${slug}/links`, { as: me, method: 'POST', json: {} })).json();
  assert.equal((await api(`/s/${token}/download?preview=1`)).status, 200);
  assert.equal((await api(`/links/${id}`, { as: me, method: 'DELETE' })).status, 200);
  assert.equal((await api(`/s/${token}/download?preview=1`, { headers: { range: 'bytes=5-9' } })).status, 410);
});
test('signing out ends a login at once, although it is remembered', async () => {
  const me = await account(), { endSession } = await import('../dist/sessions.js');
  assert.equal((await api('/folders', { as: me })).status, 200);
  await endSession(jwtAuth.readToken({ headers: { authorization: `Bearer ${me.token}` }, query: {} }));
  assert.equal((await api('/folders', { as: me })).status, 401);
});
test('a new password ends the logins from before', async () => {
  const me = await account();
  assert.equal((await api('/folders', { as: me })).status, 200);
  await models.User.updateOne({ _id: me.id }, { $inc: { token_version: 1 } }); forgetLogins(me.id);
  assert.equal((await api('/folders', { as: me })).status, 401);
});
test('budgets hold under parallel requests, and a refused one gives its reservations back', async () => {
  const a = new Budget('a', 5, 1000), b = new Budget('b', 2, 1000), now = 5_000_000_000_000;
  assert.equal((await Promise.all(Array.from({ length: 30 }, () => a.take('k', now)))).filter((w) => w === 0).length, 5);
  assert.equal(await a.left('k', now), 0); assert.equal(await a.left('k', now + 1001), 5);
  const both = await Promise.all(Array.from({ length: 4 }, () => takeBudgets([[a, 'x'], [b, 'x']], now)));
  assert.equal(both.filter((w) => w === 0).length, 2); assert.equal(await a.left('x', now), 3);
  await a.take(['group', 'm'], now); await a.forgetGroup('group'); assert.equal(await a.left(['group', 'm'], now), 5);
});

/** A limited link to a new file of `size` bytes, and a way to read it as one browser. */
const limited = async (size, max_downloads) => {
  const me = await account(), slug = await drop(me, { bytes: Buffer.alloc(size), mimetype: 'video/mp4', name: 'a.mp4' });
  const { id, token } = await (await api(`/mydrops/${slug}/links`, { as: me, method: 'POST', json: { max_downloads } })).json();
  const get = async (q, range, more = {}) => { const r = await api(`/s/${token}/download${q}`, { headers: { ...(range && { range }), ...more } }); await r.arrayBuffer(); return r; };
  return { me, id, get, used: () => raw('sharelinks').find((l) => l.token === token).downloads, reading: () => raw('readings').at(-1) };
};
const saved = () => new Promise((ok) => setTimeout(ok, 30));

test('seeking through a link with a limit waits for no reading, and is still written down', async () => {
  const { get, used, reading } = await limited(5000, 1);
  await get('?preview=1'); await saved();
  const before = reading().left;
  calls.length = 0;
  assert.equal((await get('?preview=1', 'bytes=1000-1999')).status, 206);
  assert.ok(!calls.some((c) => c.collection === 'readings' && c.op.startsWith('find')), 'nothing is asked');
  await saved();
  assert.equal(reading().left, before - 1000); assert.equal(used(), 1);
});
test('the allowance of a limited link holds in memory, also for pieces asked at once', async () => {
  const { get, used } = await limited(5000, 1);
  await get('?preview=1'); // covers 2 x 5000 + 5000 bytes, the first 5000 of them spent
  const all = await Promise.all(Array.from({ length: 14 }, () => get('?preview=1', 'bytes=1-1000')));
  assert.equal(all.filter((r) => r.status === 206).length, 10); assert.equal(all.filter((r) => r.status === 410).length, 4);
  assert.equal(used(), 1);
});
test('what was read from memory still counts when the next count is taken', async () => {
  const { get, used, reading } = await limited(5000, 2);
  await get('?preview=1');
  await Promise.all(Array.from({ length: 10 }, () => get('?preview=1', 'bytes=1-1000')));
  await get('?preview=1', 'bytes=1-1000'); await saved();
  assert.equal(used(), 2); assert.equal(reading().left, 14_000);
});
test('a cookie carries a limited reading to another address, and a revoked link ends it', async () => {
  const { me, id, get, used } = await limited(5000, 1);
  const cookie = (await get('?preview=1')).headers.get('set-cookie').split(';')[0];
  const moved = { cookie, 'user-agent': 'the same browser after an update' };
  assert.equal((await get('?preview=1', 'bytes=1-1000', moved)).status, 206);
  assert.equal((await get('?preview=1', 'bytes=1-1000', { 'user-agent': 'a stranger' })).status, 410);
  await api(`/links/${id}`, { as: me, method: 'DELETE' });
  assert.equal((await get('?preview=1', 'bytes=1-1000', moved)).status, 410); assert.equal(used(), 1);
});
