// What this browser keeps belongs to the account that is signed in, and goes with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, blobUrls, later, load, requests, tick } from './helpers/browser.mjs';

const signIn = (id: string) => { localStorage.setItem('voidbox_token', `token-${id}`); localStorage.setItem('voidbox_user', JSON.stringify({ id })); };
localStorage.setItem('vb-note-draft', JSON.stringify({ title: 'Old', content: 'text' }));
localStorage.setItem('vb-links-gone', JSON.stringify([{ id: 'l', url: 'https://x.test/secret', at: Date.now() - 25 * 3600_000 }]));
signIn('a');
const { account, auth, folders, organize, playback, cache, resumable, transfers, drafts } = await load({
  account: 'lib/account', auth: 'hooks/useAuth', folders: 'lib/folders', organize: 'lib/organize', playback: 'lib/playback', cache: 'lib/previewCache', resumable: 'lib/resumableUpload', transfers: 'lib/transfers', drafts: 'lib/noteDraft',
});
const switchTo = (id: string) => { auth.dropSession(); auth.saveSession(`token-${id}`, { id }); };

test('folders, previews, notes and settings are gone after signing out', async () => {
  answer({
    'GET /folders': { folders: [{ id: 'f1', parent_id: null, name: 'Private' }] }, 'GET /file/one': { name: 'one.png', size: 3 },
    'GET /note-content/one': () => new Response('my note'), 'GET /zip-list/one': { files: ['x'] },
    'GET /download/one': () => new Response(new Blob(['abc'], { type: 'image/png' }), { headers: { 'content-type': 'image/png' } }),
  });
  await folders.refreshFolders(); folders.setUploadFolder('f1');
  await cache.getCachedFileInfo('one'); await cache.getCachedNoteContent('one'); await cache.getCachedZipList('one'); await cache.getCachedPreviewUrl('one');
  assert.equal(blobUrls.size, 1);
  localStorage.setItem('vb-upload-access', 'link'); localStorage.setItem('vb-dup-mode', 'skip'); localStorage.setItem('voidbox-theme', 'dark');
  sessionStorage.setItem('vb-upload-expiry', '1h'); sessionStorage.setItem('vb-tile-aspects', '{"one":1}'); sessionStorage.setItem('voidbox-trash-undo', '{}'); sessionStorage.setItem('vb-thumb:one', 'data:');
  localStorage.setItem('vb-resumable-v1', JSON.stringify({ 'x|1|1': { id: 's1', userId: 'a', name: 'x', size: 1, savedAt: Date.now() }, 'y|1|1': { id: 's2', userId: 'b', name: 'y', size: 1, savedAt: Date.now() } }));
  auth.dropSession();
  assert.deepEqual(folders.getFoldersSnapshot(), []); assert.equal(folders.getUploadFolder(), null);
  for (const peek of [cache.peekFileInfo, cache.peekNoteContent, cache.peekZipList, cache.peekPreviewUrl]) assert.equal(peek('one'), null);
  assert.equal(blobUrls.size, 0);
  assert.deepEqual((sessionStorage as any).keys(), []);
  assert.deepEqual((localStorage as any).keys().sort(), ['vb-note-draft:a', 'vb-resumable-v1', 'voidbox-theme']);
  assert.deepEqual(Object.keys(JSON.parse(localStorage.getItem('vb-resumable-v1')!)), ['y|1|1']);
});
test('answers that come after the account left are dropped', async () => {
  auth.saveSession('token-a', { id: 'a' });
  const gate = later();
  const held = (body: unknown) => async () => { await gate.promise; return body instanceof Response ? body : new Response(typeof body === 'string' ? body : JSON.stringify(body)); };
  answer({
    'GET /folders': held({ folders: [{ id: 'f1', parent_id: null, name: 'Private' }] }), 'GET /file/two': held({ name: 'two' }), 'GET /note-content/two': held('late'),
    'GET /saved-searches': held({ searches: [{ id: 's', name: 'mine' }] }), 'GET /playback': held({ positions: { two: { p: 9, d: 10, f: false } }, continue: [] }),
  });
  const all = [folders.refreshFolders(), cache.getCachedFileInfo('two'), cache.getCachedNoteContent('two'), organize.refreshSavedSearches(), playback.refreshPlayback()];
  switchTo('b');
  const mine = later();
  answer({ 'GET /folders': async () => { await mine.promise; return { folders: [{ id: 'f2', parent_id: null, name: 'Second' }] }; } });
  const fresh = folders.refreshFolders();
  assert.equal(requests.filter((r: any) => r.path === '/folders').length, 1); // not the first account's request again
  gate.resolve(); await Promise.allSettled(all);
  assert.deepEqual(folders.getFoldersSnapshot(), []);
  assert.equal(cache.peekFileInfo('two'), null); assert.equal(cache.peekNoteContent('two'), null);
  mine.resolve(); await fresh;
  assert.deepEqual(folders.getFoldersSnapshot().map((f: any) => f.id), ['f2']);
});
test('a late answer about the first account does not bring it back', () => {
  auth.saveSession('token-a', { id: 'a' });
  const same = account.sameAccount();
  assert.equal(auth.stillFor(same, { id: 'a' }), true);
  switchTo('b');
  assert.equal(auth.stillFor(same, { id: 'a' }), false);
  assert.equal(auth.stillFor(account.sameAccount(), { id: 'a' }), false);
  auth.dropSession();
  assert.equal(auth.stillFor(account.sameAccount(), { id: 'b' }), false);
});
test('signing out ends the login on the server, also after a lost connection', async () => {
  let tries = 0;
  answer({ 'POST /auth/sign-out': () => { if (++tries < 3) throw new TypeError('offline'); return new Response(null, { status: 204 }); } });
  await auth.endOnServer('token-a', [1, 1, 1]);
  assert.equal(tries, 3);
  assert.equal(requests[0].headers.get('authorization'), 'Bearer token-a');
});
test('unfinished uploads are only continued or forgotten by their own account', async () => {
  const file = { name: 'big', size: 9, lastModified: 1 };
  localStorage.setItem('vb-resumable-v1', JSON.stringify({ 'big|9|1': { id: 's1', userId: 'a', name: 'big', size: 9, savedAt: Date.now() } }));
  auth.saveSession('token-b', { id: 'b' });
  answer({});
  assert.equal(await resumable.serverHolds(file), null);
  await resumable.discardResumable(file); resumable.forgetResumable(file);
  assert.equal(requests.length, 0);
  assert.equal(resumable.unfinishedUploads('b').length, 0); assert.equal(resumable.unfinishedUploads('a').length, 1);
  assert.equal(resumable.unfinishedUploads().length, 0);
});
test('a note draft shows only to its account; old drafts go to who was signed in', () => {
  assert.equal(localStorage.getItem('vb-note-draft'), null);
  assert.equal(drafts.readDraft('a').title, 'Old');
  assert.equal(drafts.readDraft('b'), null); assert.equal(drafts.readDraft(undefined), null);
  drafts.writeDraft(undefined, { title: 'G' });
  assert.equal(drafts.readDraft(undefined).title, 'G');
  drafts.writeDraft('b', { title: 'G' });
  assert.equal(drafts.readDraft(undefined), null); assert.equal(drafts.readDraft('b').title, 'G');
});
test('old link uploads of any account are swept; notes are not written down', async () => {
  assert.equal(localStorage.getItem('vb-links-gone'), null);
  auth.saveSession('token-b', { id: 'b' });
  transfers.setTransferUser('b', () => {});
  answer({ 'POST /upload/url': { id: 'j1', url: 'https://x.test/f', name: 'f' }, 'GET /upload/url': { jobs: [] } });
  await transfers.uploadFromLink('https://x.test/f', { notes: 'private words', access: 'restricted' });
  const kept = localStorage.getItem('vb-links-b')!;
  assert.ok(kept.includes('restricted')); assert.ok(!kept.includes('private words'));
  requests.length = 0;
  await transfers.retryLink('j1').catch(() => {});
  assert.equal(JSON.parse(requests.find((r: any) => r.method === 'POST').body).notes, 'private words');
  auth.dropSession(); await tick();
  assert.equal(transfers.getTransfers().links.length, 0);
});
test('what is kept of a file goes when the server says it may not be opened any more', async () => {
  auth.saveSession('token-b', { id: 'b' });
  answer({ 'GET /file/x': { name: 'x' }, 'GET /note-content/x': () => new Response('words') });
  await cache.getCachedFileInfo('x'); await cache.getCachedNoteContent('x');
  answer({ 'GET /file/x': () => new Response('{}', { status: 502 }) });
  await assert.rejects(cache.refreshFileInfo('x')); assert.equal(cache.peekNoteContent('x'), 'words');
  answer({ 'GET /file/x': () => new Response(JSON.stringify({ code: 'no_access', signed_in: true }), { status: 403 }) });
  await assert.rejects(cache.refreshFileInfo('x'));
  assert.equal(cache.peekFileInfo('x'), null); assert.equal(cache.peekNoteContent('x'), null);
});
