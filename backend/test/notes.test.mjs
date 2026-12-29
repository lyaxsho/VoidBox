// Editing notes: nothing is overwritten, lost or shown to anybody it isn't for.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { channels, post, session } from './helpers/telegram.mjs';

// A made-up Bot API: files are kept by number. `broken` makes the next sends fail, `stuck` the deletes.
const bot = new Map(); let nextId = 100, broken = false, stuck = false, onSend = null;
const fake = http.createServer((req, res) => {
  const parts = []; req.on('data', (d) => parts.push(d)); req.on('end', async () => {
    const body = Buffer.concat(parts), json = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.endsWith('/sendDocument')) {
      if (broken) return json({ ok: false, description: 'broken' }, 400);
      const at = body.indexOf('filename='), from = body.indexOf('\r\n\r\n', at) + 4, id = nextId++;
      bot.set(id, body.subarray(from, body.lastIndexOf('\r\n--')));
      await onSend?.();
      return json({ ok: true, result: { message_id: id, document: { file_id: `f${id}`, file_unique_id: `u${id}` } } });
    }
    if (req.url.includes('/getFile')) return json({ ok: true, result: { file_path: /file_id=f(\d+)/.exec(req.url + body)?.[1] ?? JSON.parse(body).file_id.slice(1) } });
    if (req.url.endsWith('/deleteMessage')) { if (stuck) return json({ ok: false, description: 'no' }, 400); bot.delete(Number(JSON.parse(body).message_id)); return json({ ok: true }); }
    res.end(bot.get(Number(req.url.split('/').pop())));
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
process.env.TELEGRAM_BOT_TOKEN = '1:made-up'; process.env.TELEGRAM_CHANNEL_ID = '-1';
process.env.TELEGRAM_BOT_API_BASE = `http://127.0.0.1:${fake.address().port}`;

const { account, api, drop, halfUpload, models, multipart, stop } = await import('./helpers/app.mjs');
const { raw } = await import('./helpers/memoryDb.mjs');
const { send } = await import('../dist/notes.js');
const store = await import('../dist/noteStore.js');
const { formatNote, matchIn, parseNote, snippetOf, wordCount } = await import('../dist/noteText.js');
const { deleteUserDrop } = await import('../dist/routes.js');
const { cleanupExpiredFiles } = await import('../dist/cron.js');
const { sweepTrash } = await import('../dist/trash.js');
const { ENC_MIME } = await import('../dist/vault.js');
after(() => { stop(); fake.close(); fake.closeAllConnections(); });
beforeEach(() => { broken = stuck = false; onSend = null; });

const save = (as, slug, text, base, more = {}) => api(`/notes/${slug}`, { as, method: 'POST', body: multipart({ base: String(base), ...more }, { bytes: text }) });
const text = async (as, slug, q = '') => (await api(`/note-content/${slug}${q}`, { as })).text();
const list = async (as) => (await (await api('/mydrops?lite=1', { as })).json()).files;
const newNote = async (as, title, body, more = {}) => (await (await api('/upload', { as, method: 'POST', body: multipart({ is_note: 'true', ...more }, { bytes: formatNote(title, body), name: `${title}.txt` }) })).json()).slug;
/** A note whose bytes are in the bot's channel. */
async function botNote(as, body, { file = {}, row = {} } = {}) {
  const id = nextId++; bot.set(id, Buffer.from(body));
  return [await drop(as, { name: 'Goa trip plan.txt', bytes: Buffer.from(body), file: { temp_file_path: undefined, telegram_file_id: `f${id}`, telegram_message_id: String(id), ...file }, row: { type: 'note', ...row } }), id];
}

test('an edit changes the text and nothing else', async () => {
  const me = await account(), expiry_at = new Date(Date.now() + 86_400_000);
  const slug = await newNote(me, 'Goa trip plan', 'Trains', { access: 'link', expiry_at: expiry_at.toISOString() });
  await models.UserFile.updateOne({ slug }, { $set: { tags: ['goa'], starred: true, folder_id: 'f1' } });
  await models.File.updateOne({ slug }, { $set: { shared_with: ['friend@example.com'], download_count: 3 } });
  const before = raw('files').find((f) => f.slug === slug);
  const r = await save(me, slug, formatNote('Goa trip', 'Trains and scooters'), 0, { name: 'Goa trip' });
  assert.equal(r.status, 200);
  const said = await r.json();
  assert.deepEqual([said.rev, said.name, said.title, said.words], [1, 'Goa trip.txt', 'Goa trip', 3]);
  assert.equal(await text(me, slug), formatNote('Goa trip', 'Trains and scooters'));
  const f = raw('files').find((x) => x.slug === slug), u = raw('userfiles').find((x) => x.slug === slug);
  for (const k of ['access', 'shared_with', 'download_count', 'storage_mode', 'mimetype']) assert.deepEqual(f[k], before[k], k);
  assert.equal(+new Date(f.expiry_at), +expiry_at);
  assert.deepEqual([u.tags, u.starred, u.folder_id, u.type], [['goa'], true, 'f1', 'note']);
  assert.deepEqual([f.name, u.name, f.size, u.size, u.note_rev], ['Goa trip.txt', 'Goa trip.txt', said.size, said.size, 1]);
  assert.equal(f.saving, undefined);
});
test('a note changed in another tab is not overwritten', async () => {
  const me = await account(), slug = await newNote(me, 'Plan', 'one');
  assert.equal((await save(me, slug, formatNote('Plan', 'two'), 0)).status, 200);
  const r = await save(me, slug, formatNote('Plan', 'three'), 0), body = await r.json();
  assert.deepEqual([r.status, body.code, body.rev], [409, 'changed', 1]); assert.ok(body.edited_at);
  assert.match(await text(me, slug), /two$/);
  assert.equal((await save(me, slug, formatNote('Plan', 'three'), 1)).status, 200); // "Replace it with mine"
  assert.match(await text(me, slug), /three$/);
});
test('of two saves at the same moment one wins and the other hears about it', async () => {
  const me = await account(), [slug] = await botNote(me, 'first'), before = bot.size;
  const got = await Promise.all(['a', 'b', 'c'].map((t) => save(me, slug, t, 0)));
  assert.deepEqual(got.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(bot.size, before + 1); // no bytes left behind by the losers
});
test('when Telegram refuses the new text the old note stays as it was', async () => {
  const me = await account(), [slug, id] = await botNote(me, 'old text');
  broken = true;
  const r = await save(me, slug, 'new text', 0);
  assert.equal(r.status, 502); assert.match((await r.json()).error, /old note is still there/);
  broken = false;
  assert.equal(await text(me, slug), 'old text'); assert.ok(bot.has(id));
  assert.equal((await save(me, slug, 'new text', 0)).status, 200);
  assert.equal(await text(me, slug), 'new text');
});
test('when the database fails after the text was sent, the old note stays and the new bytes go', async () => {
  const me = await account(), [slug, id] = await botNote(me, 'old text'), real = models.File.updateOne;
  const sent = nextId;
  models.File.updateOne = () => ({ catch: async (fn) => fn(new Error('database gone')) });
  const r = await save(me, slug, 'new text', 0).finally(() => { models.File.updateOne = real; });
  assert.equal(r.status, 502);
  assert.equal(await text(me, slug), 'old text'); assert.ok(bot.has(id)); assert.ok(!bot.has(sent));
});
test('a server that stopped halfway finishes the save when it starts again', async () => {
  const me = await account(), slug = await newNote(me, 'Plan', 'one'), real = models.UserFile.updateOne;
  models.UserFile.updateOne = async () => { throw new Error('stopped'); };
  assert.equal((await save(me, slug, formatNote('New plan', 'two'), 0, { name: 'New plan' })).status, 200);
  models.UserFile.updateOne = real;
  assert.equal(raw('userfiles').find((u) => u.slug === slug).name, 'Plan.txt');
  await store.finishSaves();
  const u = raw('userfiles').find((x) => x.slug === slug);
  assert.deepEqual([u.name, u.note_rev], ['New plan.txt', 1]);
  assert.equal(raw('files').find((f) => f.slug === slug).saving, undefined);
});
test('only its owner edits a note, and only a note, not from Trash and not after it expired', async () => {
  const me = await account(), other = await account(), slug = await newNote(me, 'Plan', 'one', { access: 'link' });
  await models.File.updateOne({ slug }, { $set: { shared_with: [other.user.email] } });
  assert.equal((await save(other, slug, 'mine now', 0)).status, 404);
  // The unauthenticated request is refused before body parsing. Send the small fixture
  // in one write so the client isn't still streaming FormData when the server closes.
  const form = new Response(multipart({ base: '0' }, { bytes: 'mine now' }));
  const denied = await api(`/notes/${slug}`, {
    method: 'POST', headers: form.headers, body: await form.arrayBuffer(),
  });
  assert.equal(denied.status, 401);
  const file = await drop(me), code = async (r) => (await r.json()).code;
  assert.equal(await code(await save(me, file, 'x', 0)), 'not_a_note');
  assert.equal((await save(me, slug, '', 0)).status, 400);
  await api('/mydrops/trash', { as: me, method: 'POST', json: { slugs: [slug], operation: crypto.randomUUID() } });
  assert.equal(await code(await save(me, slug, 'x', 0)), 'trashed');
  await models.UserFile.updateOne({ slug }, { $unset: { trashed_at: 1 } });
  await models.File.updateOne({ slug }, { $set: { expiry_at: new Date(1) } });
  assert.equal((await save(me, slug, 'x', 0)).status, 410);
  assert.match(fs.readFileSync(raw('files').find((f) => f.slug === slug).temp_file_path, 'utf8'), /one$/);
});
test('a note thrown away while it is being saved stays thrown away', async () => {
  const me = await account(), [slug] = await botNote(me, 'one'), sent = nextId;
  onSend = async () => { await models.UserFile.updateOne({ slug }, { $set: { trashed_at: new Date() } }); };
  assert.equal((await (await save(me, slug, 'two', 0)).json()).code, 'trashed');
  assert.ok(!bot.has(sent));
});
test('a note too large to edit is refused before it is read', async () => {
  const me = await account(), slug = await newNote(me, 'Plan', 'one');
  // It says 50 MB and has sent half of one: the answer is there already.
  const half = await halfUpload(`/notes/${slug}`, { as: me });
  assert.equal(half.answer?.statusCode, 413); await half.end();
  assert.match(await text(me, slug), /one$/);
});

test('older versions are kept for 30 days, for the owner alone', async () => {
  const me = await account(), other = await account(), slug = await newNote(me, 'Plan', 'one', { access: 'link' });
  await save(me, slug, formatNote('Plan', 'two words'), 0); await save(me, slug, formatNote('Plan', 'three'), 1);
  const { versions } = await (await api(`/notes/${slug}/versions`, { as: me })).json();
  assert.deepEqual(versions.map((v) => [v.rev, v.words, !!v.current]), [[2, 1, true], [1, 2, false], [0, 1, false]]);
  assert.ok(Math.abs(+new Date(versions[1].until) - Date.now() - 30 * 86_400_000) < 60_000);
  assert.equal(await (await api(`/notes/${slug}/versions/1`, { as: me })).text(), formatNote('Plan', 'two words'));
  await models.File.updateOne({ slug }, { $set: { shared_with: [other.user.email] } });
  for (const as of [other, undefined]) for (const p of ['versions', 'versions/1']) assert.ok([401, 404].includes((await api(`/notes/${slug}/${p}`, { as })).status));
  assert.equal((await api(`/notes/${slug}/versions/2`, { as: me })).status, 404); // now is no older version
  await store.purgeVersions(Date.now() + 29 * 86_400_000);
  assert.equal(raw('noteversions').filter((v) => v.slug === slug).length, 2);
  const old = raw('noteversions').filter((v) => v.slug === slug).map((v) => v.path);
  await store.purgeVersions(Date.now() + 31 * 86_400_000);
  assert.equal(raw('noteversions').filter((v) => v.slug === slug).length, 0);
  for (const p of old) assert.ok(!fs.existsSync(p));
  assert.match(await text(me, slug), /three$/);
});
test('deleting a note for good takes its versions and its search text along', async () => {
  const me = await account(), [slug] = await botNote(me, 'one');
  const before = [...bot.keys()];
  await save(me, slug, 'two', 0); await save(me, slug, 'three', 1);
  assert.equal(bot.size, before.length + 2);
  await deleteUserDrop(slug, { id: me.id });
  assert.equal(bot.size, before.length - 1);
  for (const [name, key] of [['noteversions', 'slug'], ['notetexts', '_id'], ['files', 'slug'], ['userfiles', 'slug']]) assert.ok(!raw(name).some((x) => x[key] === slug), name);
  assert.ok(!raw('filechunks').some((c) => c.file_slug.includes(slug)));
});
test('so does a note that expires', async () => {
  const me = await account(), [slug] = await botNote(me, 'one'), n = bot.size;
  await save(me, slug, 'two', 0);
  await models.File.updateOne({ slug }, { $set: { expiry_at: new Date(Date.now() - 1000) } });
  await cleanupExpiredFiles();
  assert.equal(bot.size, n - 1);
  assert.ok(!raw('noteversions').some((v) => v.slug === slug) && !raw('notetexts').some((t) => t._id === slug));
});
test('while Telegram refuses, a note deleted from Trash keeps its rows and is tried again', async () => {
  const me = await account(), [slug] = await botNote(me, 'one', { row: {} });
  await save(me, slug, 'two', 0);
  await models.UserFile.updateOne({ slug }, { $set: { trashed_at: new Date(), trash_purging: true, trash_purge_at: new Date() } });
  stuck = true;
  assert.equal((await deleteUserDrop(slug, { id: me.id }, true)).ok, false);
  assert.ok(raw('noteversions').some((v) => v.slug === slug));
  stuck = false;
  assert.equal((await deleteUserDrop(slug, { id: me.id }, true)).ok, true);
  assert.ok(!raw('noteversions').some((v) => v.slug === slug));
});
test('a version listed by a save that never finished does not take the note\'s own text with it', async () => {
  const me = await account(), [slug, id] = await botNote(me, 'one'), real = models.File.updateOne;
  models.File.updateOne = () => ({ catch: async (fn) => fn(new Error('gone')) });
  await save(me, slug, 'two', 0).finally(() => { models.File.updateOne = real; });
  assert.ok(raw('noteversions').some((v) => v.slug === slug));
  assert.equal((await (await api(`/notes/${slug}/versions`, { as: me })).json()).versions.length, 1);
  await store.purgeVersions(Date.now() + 40 * 86_400_000);
  assert.ok(bot.has(id)); assert.equal(await text(me, slug), 'one');
  assert.ok(!raw('noteversions').some((v) => v.slug === slug));
});

test('My Drops shows a note\'s title and first lines, and search looks inside', async () => {
  const me = await account(), other = await account();
  const slug = await newNote(me, 'Goa trip plan', '# Before we go\n- [ ] Rent two scooters near the station\n- [x] Book the train');
  await newNote(other, 'Theirs', 'scooters as well');
  const row = (await list(me)).find((f) => f.slug === slug);
  assert.deepEqual([row.note.title, row.note.words], ['Goa trip plan', 12]); assert.match(row.note.snippet, /^# Before we go/);
  const find = async (q, as = me) => (await (await api(`/note-search?q=${encodeURIComponent(q)}`, { as })).json()).notes;
  assert.deepEqual((await find('SCOOTERS')).map((n) => n.slug), [slug]);
  assert.match((await find('two scooters near'))[0].match, /Rent two scooters near/);
  assert.equal((await find('goa trip'))[0].match, null); // in the title only
  for (const q of ['.*', '(', 's', '', 'nothing']) assert.deepEqual(await find(q), [], q);
  assert.equal((await api('/note-search?q=scooters')).status, 401);
  await save(me, slug, formatNote('Goa trip plan', 'Only trains'), 0);
  assert.deepEqual(await find('scooters'), []); assert.equal((await find('only trains')).length, 1);
  await models.UserFile.updateOne({ slug }, { $set: { trashed_at: new Date() } });
  assert.deepEqual(await find('only trains'), []);
  await models.UserFile.updateOne({ slug }, { $unset: { trashed_at: 1 } });
  await models.File.updateOne({ slug }, { $set: { expiry_at: new Date(1) } });
  assert.deepEqual(await find('only trains'), []);
});
test('a title keeps its letters, whatever the language', async () => {
  const me = await account(), slug = await newNote(me, 'गोवा यात्रा, जनवरी', 'स्कूटर');
  const row = (await list(me)).find((f) => f.slug === slug);
  assert.deepEqual([row.name, row.note.title], ['गोवा यात्रा, जनवरी.txt', 'गोवा यात्रा, जनवरी']);
  assert.equal((await (await api(`/note-search?q=${encodeURIComponent('स्कूटर')}`, { as: me })).json()).notes[0].slug, slug);
});
test('a renamed note is found and shown by its new name', async () => {
  const me = await account(), slug = await newNote(me, 'Plan', 'one');
  await api(`/mydrops/${slug}`, { as: me, method: 'PATCH', json: { name: 'Goa ideas.txt' } });
  assert.equal((await list(me)).find((f) => f.slug === slug).note.title, 'Goa ideas');
  assert.equal((await (await api('/note-search?q=ideas', { as: me })).json()).notes[0].slug, slug);
});
test('notes from before are read in the background, with their real title', async () => {
  const me = await account(), [slug] = await botNote(me, 'GOA TRIP PLAN\n=============\n\nscooters', { row: { name: 'Goa_trip_plan.txt' } });
  assert.equal((await list(me)).find((f) => f.slug === slug).note, undefined);
  for (let i = 0; i < 100 && !raw('notetexts').some((t) => t._id === slug); i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual((await list(me)).find((f) => f.slug === slug).note, { title: 'Goa trip plan', snippet: 'scooters', words: 1 });
});

test('a receiver gets the newest text, is told it is a note, and learns nothing about versions or search', async () => {
  const me = await account({ first_name: 'Laksh' }), slug = await newNote(me, 'Plan', 'one', { access: 'link' });
  const first = await (await api(`/file/${slug}`)).json();
  assert.equal(first.type, 'note'); assert.equal(first.edited_at, undefined);
  await save(me, slug, formatNote('Plan', 'two'), 0);
  const info = await (await api(`/file/${slug}`)).json();
  assert.deepEqual([info.role, info.note_rev], ['viewer', 1]); assert.ok(info.edited_at);
  for (const k of ['saving', 'versions', 'note', 'snippet']) assert.ok(!(k in info), k);
  assert.match(await text(undefined, slug), /two$/);
  const plain = await drop(me, { file: { access: 'link' } });
  assert.equal((await (await api(`/file/${plain}`)).json()).type, undefined);
  await models.File.updateOne({ slug }, { $set: { access: 'restricted' } });
  assert.equal((await api(`/note-content/${slug}`)).status, 401);
});
test('browsers keep one version\'s text, and ask before showing it as the newest', async () => {
  const me = await account(), slug = await newNote(me, 'Plan', 'one');
  const get = (q = '', headers) => api(`/note-content/${slug}${q}`, { as: me, headers });
  assert.match((await get('?v=0')).headers.get('cache-control'), /immutable/);
  const r = await get(), tag = r.headers.get('etag');
  assert.equal(r.headers.get('cache-control'), 'private, no-cache');
  assert.equal((await get('', { 'if-none-match': tag })).status, 304);
  await save(me, slug, formatNote('Plan', 'two'), 0);
  const now = await get('', { 'if-none-match': tag });
  assert.equal(now.status, 200); assert.match(await now.text(), /two$/);
  assert.match((await get('?v=0')).headers.get('cache-control'), /no-cache/); // an old page must not keep the new text as the old version
  const dl = await api(`/download/${slug}?preview=1`, { as: me });
  assert.equal(dl.headers.get('cache-control'), 'private, no-cache');
  const pic = await drop(me, { name: 'a.png', mimetype: 'image/png' });
  assert.match((await api(`/download/${pic}?preview=1`, { as: me })).headers.get('cache-control'), /immutable/);
});

// ── Encrypted ──
const prelude = (id = 1) => { const p = Buffer.alloc(76, id); p.write('VBX1', 0, 'latin1'); crypto.randomBytes(20).copy(p, 56); return p; };
const sealed = (p, n) => ({ bytes: Buffer.concat([p, Buffer.alloc(2048 - 76 + n + 16, n)]), enc: { head: p.toString('base64'), box: Buffer.alloc(64, n).toString('base64') } });
async function vaultNote(as, channel, id) {
  const one = sealed(prelude(id), 5), m = post(channel, id, { bytes: one.bytes });
  const slug = await drop(as, { name: 'encrypted-0123456789ab.vbx', bytes: one.bytes, mimetype: ENC_MIME, file: { storage_mode: 'secure', channel_id: channel, temp_file_path: undefined, telegram_file_id: m.doc, telegram_message_id: String(id) }, row: { storage_mode: 'secure', enc: one.enc } });
  return { slug, one };
}
send.toChannel = async (o) => { if (broken) throw new Error('TIMEOUT'); const id = nextId++; const m = post(o.channelId, id, { bytes: fs.readFileSync(o.filePath), caption: o.parts[0].caption }); return [{ message_id: String(id), file_id: m.doc, size: o.fileSize }]; };

const sealedRow = (slug) => raw('userfiles').find((u) => u.slug === slug).enc;

test('an encrypted note is saved sealed, in its owner\'s channel, and nothing of it is readable here', async () => {
  const me = await account({ telegram_session: session, channel_id: 90 }), { slug, one } = await vaultNote(me, 90, 3);
  const p = prelude(3), two = sealed(p, 9);
  const put = (s, base = 0, enc = s.enc) => save(me, slug, s.bytes, base, enc && { enc: JSON.stringify(enc) });
  assert.equal((await (await put(two, 0, null)).json()).code, 'encrypted');            // plain text into an encrypted note
  assert.equal((await put(sealed(prelude(4), 9))).status, 400);                        // another file's key
  assert.equal((await put({ ...two, enc: one.enc })).status, 400);                     // details of other bytes
  broken = true; assert.equal((await put(two)).status, 502); broken = false;
  assert.deepEqual(sealedRow(slug), one.enc);
  const r = await put(two); assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(await r.json()).sort(), ['edited_at', 'rev', 'size']);
  assert.deepEqual(sealedRow(slug), two.enc);
  assert.equal(channels.get(90).size, 2);
  assert.ok(!raw('notetexts').some((t) => t._id === slug));
  assert.equal((await list(me)).find((f) => f.slug === slug).note, undefined);
  const f = raw('files').find((x) => x.slug === slug);
  assert.equal(f.name, 'encrypted-0123456789ab.vbx'); assert.equal(f.storage_mode, 'secure');
  await deleteUserDrop(slug, { id: me.id });
  assert.equal(channels.get(90).size, 0);
});
const DAYS = 86_400_000;
/** An encrypted note in the bot's channel or in its owner's, and what its bytes are. */
async function sealedNote(as, mode, channel, id) {
  if (mode === 'secure') return vaultNote(as, channel, id);
  const one = sealed(prelude(id), 5), at = nextId++; bot.set(at, one.bytes);
  return { one, slug: await drop(as, { name: 'encrypted-0123456789ab.vbx', bytes: one.bytes, mimetype: ENC_MIME, file: { temp_file_path: undefined, telegram_file_id: `f${at}`, telegram_message_id: String(at) }, row: { enc: one.enc } }) };
}
for (const [mode, channel] of [['secure', 93], ['standard', 94]]) test(`a copy and the note it was made of keep their own text (${mode})`, async () => {
  const me = await account({ telegram_session: session, channel_id: channel }), { slug } = await sealedNote(me, mode, channel, 5);
  const kept = mode === 'secure' ? channels.get(channel) : bot, before = kept.size - 1;
  const copyOf = async (s) => { const r = await api(`/mydrops/${s}/copy`, { as: me, method: 'POST', json: {} }); assert.equal(r.status, 201); return (await r.json()).slug; };
  const holds = (s) => kept.has(Number(raw('files').find((f) => f.slug === s).telegram_message_id));
  const edit = async (s, n, base) => { const t = sealed(prelude(5), n); assert.equal((await save(me, s, t.bytes, base, { enc: JSON.stringify(t.enc) })).status, 200); };
  const first = await copyOf(slug);
  await edit(slug, 9, 0);
  const second = await copyOf(slug); // of the new text
  await edit(slug, 7, 1);
  await store.purgeVersions(Date.now() + 40 * DAYS);
  assert.ok(holds(slug)); assert.ok(holds(first), 'the first copy lost its text'); assert.ok(holds(second), 'the second copy lost its text');
  // The copy goes for good while an older version still needs the same bytes.
  await edit(first, 6, 0); await copyOf(slug);
  assert.equal(kept.size, before + 4);
  for (const f of raw('files').filter((x) => raw('userfiles').some((u) => u.slug === x.slug && u.user_id === me.id)).map((x) => x.slug)) assert.equal((await deleteUserDrop(f, { id: me.id })).ok, true);
  assert.equal(kept.size, before, 'something was left behind');
});
test('an older version keeps its text when the last copy of it goes', async () => {
  const me = await account(), { slug } = await sealedNote(me, 'standard', 0, 6), two = sealed(prelude(6), 9), at = Number(raw('files').find((f) => f.slug === slug).telegram_message_id);
  const copy = (await (await api(`/mydrops/${slug}/copy`, { as: me, method: 'POST', json: {} })).json()).slug;
  await save(me, slug, two.bytes, 0, { enc: JSON.stringify(two.enc) });
  await deleteUserDrop(copy, { id: me.id });
  assert.ok(bot.has(at)); assert.equal((await api(`/notes/${slug}/versions/0`, { as: me })).status, 200);
  await store.purgeVersions(Date.now() + 40 * DAYS);
  assert.ok(!bot.has(at));
});
test('sealed bytes are never handed out as a text', async () => {
  const me = await account(), { slug } = await sealedNote(me, 'standard', 0, 7), r = await api(`/note-content/${slug}`, { as: me });
  assert.deepEqual([r.status, (await r.json()).code], [409, 'encrypted']);
});
test('notes in Trash do not push the others out of the search', async () => {
  const me = await account(), rows = Array.from({ length: 230 }, (_, i) => `trashed${me.id}${i}`);
  await models.UserFile.insertMany(rows.map((slug) => ({ user_id: me.id, slug, name: 'a.txt', size: 1, mimetype: 'text/plain', type: 'note', trashed_at: new Date() })));
  await models.File.insertMany(rows.map((slug) => ({ slug, name: 'a.txt', size: 1, mimetype: 'text/plain', uploader_ip: 'x', storage_mode: 'standard' })));
  await store.NoteText.insertMany(rows.map((_id) => ({ _id, user_id: me.id, rev: 0, title: 'a', snippet: '', words: 1, text: 'zebra' })));
  const slug = await newNote(me, 'Plan', 'a zebra crossing');
  assert.deepEqual((await (await api('/note-search?q=zebra', { as: me })).json()).notes.map((n) => n.slug), [slug]);
});
test('a plain note can not be turned into sealed bytes', async () => {
  const me = await account(), slug = await newNote(me, 'Plan', 'one'), two = sealed(prelude(5), 9);
  assert.equal((await save(me, slug, two.bytes, 0, { enc: JSON.stringify(two.enc) })).status, 400);
});
test('sweeping Trash takes the versions of its notes', async () => {
  const me = await account(), [slug] = await botNote(me, 'one'), n = bot.size;
  await save(me, slug, 'two', 0);
  await models.UserFile.updateOne({ slug }, { $set: { trashed_at: new Date(1), trash_purge_at: new Date(2) } });
  await sweepTrash();
  assert.equal(bot.size, n - 1);
});

test('titles come back the way they were typed', () => {
  const old = (title, body) => [`${title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}.txt`, `${title.toUpperCase()}\n${'='.repeat(Math.max(4, title.length))}\n\n${body}`];
  const title = (n, t) => parseNote(n, t).title;
  assert.equal(title(...old('Goa trip plan', 'x')), 'Goa trip plan');
  assert.equal(title(...old('C++ notes, week 2', 'x')), 'C++ notes, week 2');
  assert.equal(title(...old('A very long title that goes past the cut', 'x')), 'A very long title that goes past the cut');
  assert.equal(title(...old('गोवा यात्रा', 'x')), 'गोवा यात्रा');
  assert.equal(title('NASA.txt', formatNote('NASA', 'x')), 'NASA');
  assert.deepEqual(parseNote('Renamed.txt', formatNote('Old', 'x')), { title: 'Renamed', body: 'x', named: true });
  assert.deepEqual(parseNote('note.txt', '\n# Milk\neggs'), { title: 'Milk', body: '\n# Milk\neggs', named: false });
  assert.deepEqual(parseNote('note.txt', ''), { title: 'Note', body: '', named: false });
  assert.deepEqual(parseNote('Plan.txt', 'a\n---\nb'), { title: 'Plan', body: 'a\n---\nb', named: true });
});
test('one enormous line does not hold up the server', () => {
  const from = Date.now();
  for (const c of ['[', '-', ' ', '\n', '* ', '=', '(', '`', '# ', '1. ', 'a ']) { const t = c.repeat(1_000_000); wordCount(t); snippetOf(t); matchIn(t, 'a  b'); parseNote('note.txt', t); }
  assert.ok(Date.now() - from < 8000, `${Date.now() - from} ms`);
});
