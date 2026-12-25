// Bringing drops back from the labels in a channel, and which stored parts an interrupted upload may reuse.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { post, reads, session } from './helpers/telegram.mjs';
import { account, api, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
import * as integrity from '../dist/uploadIntegrity.js';
const { buildCaption } = integrity;
const { proofFor } = await import('../dist/captionProof.js').catch(() => ({}));
after(stop);

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
/** Store `parts` as one labelled drop; `lie` changes a part's label. */
function store(channel, from, slug, parts, { name = 'a.bin', proof, lie = {} } = {}) {
  const whole = Buffer.concat(parts);
  parts.forEach((bytes, i) => post(channel, from + i, { bytes, caption: buildCaption({ slug, index: i, total: parts.length, partSize: bytes.length, partSha256: sha(bytes), fileSize: whole.length, fileSha256: sha(whole), name, proof, ...lie }) }));
}
async function rebuild(as) {
  await api('/telegram/rebuild', { as, method: 'POST' });
  for (let i = 0; i < 100; i++) {
    const { rebuild: r } = await (await api('/telegram/status', { as })).json();
    if (r.state !== 'running') return r;
    await new Promise((ok) => setTimeout(ok, 20));
  }
}
const dropsOf = (who) => raw('userfiles').filter((f) => f.user_id === who.id);
const slugOf = (c) => c.repeat(16);

test('a drop keeps its address only with the proof this server wrote for that channel', async () => {
  const me = await account({ telegram_session: session, channel_id: 60 });
  store(60, 1, slugOf('a'), [Buffer.from('one'), Buffer.from('two')], { name: 'mine.txt', proof: proofFor?.(60, slugOf('a')) });
  store(60, 5, slugOf('b'), [Buffer.from('old')], { name: 'old.txt' });
  store(60, 7, slugOf('c'), [Buffer.from('copied')], { name: 'copied.txt', proof: proofFor?.(61, slugOf('c')) });
  const r = await rebuild(me);
  assert.equal(r.state, 'done', r.error); assert.equal(r.restored, 3);
  const by = Object.fromEntries(dropsOf(me).map((d) => [d.name, d]));
  assert.equal(by['mine.txt'].slug, slugOf('a')); assert.equal(by['mine.txt'].sha256, sha('onetwo'));
  assert.equal(raw('filechunks').filter((c) => c.file_slug === slugOf('a')).length, 2);
  assert.notEqual(by['old.txt'].slug, slugOf('b')); assert.notEqual(by['copied.txt'].slug, slugOf('c'));
  assert.equal((await rebuild(me)).restored, 0); // nothing comes back twice
  assert.equal(dropsOf(me).length, 3);
});
test('parts that don\'t match the hash in their label don\'t come back', async () => {
  const me = await account({ telegram_session: session, channel_id: 70 });
  store(70, 1, slugOf('d'), [Buffer.from('changed')], { lie: { partSha256: sha('real'), fileSha256: sha('real') } });
  store(70, 3, slugOf('e'), [Buffer.from('changed')], { lie: { fileSha256: sha('real') } });
  store(70, 5, slugOf('f'), [Buffer.from('imported')], { name: 'import.txt', lie: { partSha256: '', fileSha256: '' } });
  const r = await rebuild(me);
  assert.equal(r.incomplete, 2);
  assert.deepEqual(dropsOf(me).map((d) => [d.name, d.sha256]), [['import.txt', undefined]]);
});
test('of an edited note only the newest version comes back, under its own address', async () => {
  const me = await account({ telegram_session: session, channel_id: 75 }), slug = slugOf('n'), proof = proofFor?.(75, slug);
  store(75, 1, slug, [Buffer.from('v1')], { name: 'n', proof });
  store(75, 2, slug, [Buffer.from('version two, the newest')], { name: 'n', proof });
  assert.equal((await rebuild(me)).restored, 1);
  assert.deepEqual(dropsOf(me).map((d) => [d.slug, d.size]), [[slug, 23]]);
  assert.equal((await rebuild(me)).restored, 0);
});
test('a large library is not all read again: what is not checked has no hash', async () => {
  const { TELEGRAM } = await import('../dist/limits.js');
  const me = await account({ telegram_session: session, channel_id: 80 });
  const was = TELEGRAM.rebuildCheck?.bytes;
  if (was) TELEGRAM.rebuildCheck.bytes = 5;
  store(80, 101, slugOf('g'), [Buffer.from('small')], { name: 'small' });
  store(80, 102, slugOf('h'), [Buffer.from('larger one')], { name: 'large' });
  await rebuild(me);
  if (was) TELEGRAM.rebuildCheck.bytes = was;
  const by = Object.fromEntries(dropsOf(me).map((d) => [d.name, d.sha256]));
  assert.deepEqual(by, { small: sha('small'), large: undefined });
  assert.deepEqual(reads.filter((id) => id > 100), [101]);
});
test('a sent part is used again only when its label names the same bytes', () => {
  const planned = [{ index: 0, size: 4, sha256: sha('good') }, { index: 1, size: 4, sha256: sha('next') }];
  const msg = (id, index, hash, more = {}) => ({ id, message: buildCaption({ slug: 'job', index, total: 2, partSize: 4, partSha256: hash, fileSize: 8, fileSha256: '', ...more }), media: { document: { id: 900 + id, size: 4 } } });
  const got = integrity.sentParts([msg(3, 0, sha('evil')), msg(2, 0, sha('good')), msg(1, 1, sha('next'), { total: 3 }), { ...msg(4, 1, sha('next')), media: { document: { id: 1, size: 5 } } }], 'job', 2, planned);
  assert.deepEqual([...got], [[0, { message_id: '2', file_id: '902', size: 4 }]]);
});
