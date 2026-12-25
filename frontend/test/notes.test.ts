// Notes: titles, text, the lines on a card, drafts, and an encrypted note's new text under its own key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as V from '../src/lib/vault/crypto.ts';
import { formatNote, matchIn, nameForTitle, parseNote, snippetOf, titleOf, wordCount } from '../src/lib/noteText.ts';
import { noteLine, noteLines } from '../src/lib/noteLines.ts';

test('the app and the server read notes the same way', () => {
  const at = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(at('../src/lib/noteText.ts'), at('../../backend/src/noteText.ts'));
});

test('a title comes back as it was typed', () => {
  for (const title of ['Goa trip plan', 'गोवा: C++ plan', 'a/b?', 'x', 'IT_notes', 'Ends in .txt', '====']) {
    const back = parseNote(nameForTitle(title), formatNote(title, 'one\ntwo'));
    assert.deepEqual([back.title, back.body, back.named], [title, 'one\ntwo', true], title);
  }
  const none = parseNote('note.txt', '# Buy milk\nand eggs');
  assert.deepEqual([none.title, none.named, none.body], ['Buy milk', false, '# Buy milk\nand eggs']);
});
test('notes from before keep their words, without the capitals and lines', () => {
  assert.equal(parseNote('Goa_trip_plan.txt', 'GOA TRIP PLAN\n=============\n\nhi').title, 'Goa trip plan');
  assert.equal(titleOf({ name: 'Goa_trip_plan.txt' }), 'Goa trip plan');
});
test('a name given later wins over the title in the text', () => assert.equal(parseNote('Room 12.txt', formatNote('Room 11', 'x')).title, 'Room 12'));

const BODY = '# Before we go\n\n- [x] Book the **6:40** train\n- [ ] Rent two [scooters](https://a.b) from Ravi\n1. First\n* Loose\n---\n```\ncode\n```';
test('card lines: headings, boxes, numbers and plain words', () => {
  assert.deepEqual(noteLines(BODY).map((l) => [l.kind, l.text]), [['head', 'Before we go'], ['on', 'Book the 6:40 train'], ['off', 'Rent two scooters from Ravi'], ['', '1. First'], ['dot', '• Loose'], ['', 'code']]);
  assert.equal(noteLine(BODY).slice(0, 49), 'Book the 6:40 train · Rent two scooters from Ravi');
  assert.equal(noteLine('# Only a heading'), 'Only a heading');
  assert.equal(noteLines('a\n'.repeat(50)).length, 9);
  assert.deepEqual(noteLines('| Day | Plan |\n| --- | :-: |\n| Fri | Beach |').map((l) => l.text), ['Day · Plan', 'Fri · Beach']);
});
test('the words around what was found', () => {
  const far = `${'word '.repeat(300)}the blue  tent ${'more '.repeat(300)}`;
  const m = matchIn(far, 'Blue tent')!;
  assert.ok(m.startsWith('…') && m.endsWith('…') && m.includes('blue tent') && m.length < 170, m);
  assert.equal(matchIn(far, 'red tent'), null);
  assert.equal(matchIn('a.b', 'a+b'), null);
  assert.equal(wordCount('- [ ] one two\n# three'), 3);
  assert.ok(snippetOf(far).length <= 360);
});

test('new text of an encrypted note keeps its key and never repeats a keystream', async () => {
  const master = V.random(32), meta = { name: 'Plan.txt', type: 'text/plain', size: 5 };
  const one = await V.EncryptedSource.create(master, new Blob(['12345']), meta);
  const key = await V.fileKeyFor(master, one.prelude);
  const two = await V.EncryptedSource.again(key, one.prelude, new Blob(['12345']), meta);
  assert.deepEqual(two.prelude.slice(0, 56), one.prelude.slice(0, 56));
  assert.notDeepEqual(two.prelude.slice(56), one.prelude.slice(56));
  const read = async (s: V.EncryptedSource) => new Uint8Array(await (await s.read(0, s.size)).arrayBuffer());
  const a = await read(one), b = await read(two);
  assert.notDeepEqual(a.slice(V.HEADER_BYTES), b.slice(V.HEADER_BYTES));
  // An older version is opened from its whole stored bytes: the header alone is read from the front.
  const { prelude, box } = V.splitHeader(a.subarray(0, V.HEADER_BYTES));
  assert.equal((await V.openMeta(key, prelude, box)).name, 'Plan.txt');
  assert.equal(await new Response(V.decryptRange(key, prelude, a.length, 0, 5, async (x, y) => new Response(a.slice(x, y)).body!) as BodyInit).text(), '12345');
});

test('an unsaved edit is kept for its account and its note only, and a full browser says so', async () => {
  const kept = new Map<string, string>(); let full = false;
  const box = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error('full'); kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
  Object.assign(globalThis, { localStorage: box, sessionStorage: box, window: globalThis });
  const { readEdit, writeEdit } = await import('../src/lib/noteDraft.ts');
  const edit = { title: 'A', body: 'b', base: 2, at: 1 };
  assert.equal(writeEdit('u1', 'n1', edit), true);
  assert.deepEqual(readEdit('u1', 'n1'), edit);
  assert.equal(readEdit('u2', 'n1'), null); assert.equal(readEdit('u1', 'n2'), null);
  full = true; assert.equal(writeEdit('u1', 'n1', { ...edit, body: 'c' }), false);
  writeEdit('u1', 'n1', null); assert.equal(readEdit('u1', 'n1'), null);
  kept.set('vb-note-edit:u1:n1', '{"at":1}'); assert.equal(readEdit('u1', 'n1'), null);
});
