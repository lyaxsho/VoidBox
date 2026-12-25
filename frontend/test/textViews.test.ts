// JSON as lines, the CSV table, and finding words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { insideText, jsonLines, lineLength, lineText, openLines, type JsonLines, type JsonMistake } from '../src/lib/jsonLines.ts';
import { countWords, findIn, firstOn, textLines } from '../src/lib/find.ts';
import { arrange, asNumber, csvTable, nextSort } from '../src/lib/table.ts';

const nice = (t: string) => { const o = jsonLines(t) as JsonLines; assert.ok('count' in o, JSON.stringify(o)); return o; };
const all = (o: JsonLines) => Array.from({ length: o.count }, (_, i) => lineText(o, i)).join('\n');

test('formatted JSON is what JSON.stringify writes, for every kind of value', () => {
  for (const v of [{ a: 1, b: [true, null, 'x"y\\', -1.5e3, {}], c: { d: [] , e: { f: 'ü 🧾' } } }, [], {}, 'text', 0, null, [[[1]]], [{ a: [1, 2] }, 3]]) {
    const o = nice(JSON.stringify(v));
    assert.equal(all(o), JSON.stringify(v, null, 2));
    for (let i = 0; i < o.count; i++) assert.equal(lineLength(o, i), lineText(o, i).length);
  }
});
test('big numbers, repeated keys and their order stay as the file has them', () => {
  assert.equal(all(nice('\ufeff{ "b":12345678901234567890, "2":1.0,"1":1e400 , "b":0 }')), '{\n  "b": 12345678901234567890,\n  "2": 1.0,\n  "1": 1e400,\n  "b": 0\n}');
});
test('folding knows the closing line and what is inside', () => {
  const o = nice('{"a":[1,2,3],"b":{"c":1}}');
  assert.equal(lineText(o, 1), '  "a": ['); assert.equal(lineText(o, o.end[1]), '  ],'); assert.equal(insideText(o, 1), '3 items');
  assert.equal(insideText(o, 0), '2 keys'); assert.equal(insideText(o, o.end[1] + 1), '1 key');
  assert.deepEqual([...Array.from(openLines(o, new Set([1])))], [0, 1, 5, 6, 7, 8, 9]);
  assert.deepEqual([...Array.from(openLines(o, new Set([0, 1])))], [0, 9]);
});
test('a mistake is placed where it is, and everything JSON.parse refuses is refused', () => {
  const at = (t: string) => { const m = jsonLines(t) as JsonMistake; return [m.line, m.character]; };
  assert.deepEqual(at('{"a": 1,}'), [1, 9]);
  assert.deepEqual(at('{\n  "a": 1\n  "b": 2\n}'), [3, 3]);
  assert.deepEqual(at('[1, 2'), [1, 6]);
  for (const t of ['', ' ', '{', '{"a"}', "{'a':1}", '[1,]', '01', '1.', '-', '+1', 'nul', 'true false', '"a\nb"', '"\\x"', '"\\u12g4"', '{"a":1 "b":2}', '[}', 'NaN', '// x\n1']) {
    assert.throws(() => JSON.parse(t)); assert.ok(!('count' in jsonLines(t)), JSON.stringify(t));
  }
});
test('deep and big JSON is read without trouble', () => {
  assert.equal(nice('['.repeat(100_000) + ']'.repeat(100_000)).count, 199_999);
  const t = JSON.stringify(Array.from({ length: 200_000 }, (_, i) => ({ id: i, name: `n${i}` }))), before = performance.now();
  assert.equal(nice(t).count, 800_002);
  assert.ok(performance.now() - before < 4000);
});

test('find: every match, capital letters or not', () => {
  const lines = ['Rent two scooters', 'none here', 'scooters, SCOOTERS'], hits = findIn(3, (i) => lines[i], 'scooters');
  assert.deepEqual(hits, [{ line: 0, from: 9, to: 17 }, { line: 2, from: 0, to: 8 }, { line: 2, from: 10, to: 18 }]);
  assert.deepEqual([firstOn(hits, 0), firstOn(hits, 1), firstOn(hits, 2)], [0, -1, 1]);
  assert.equal(findIn(3, (i) => lines[i], '').length, 0); assert.equal(findIn(1, () => 'aaaa', 'a', 3).length, 3);
});
test('words and lines', () => {
  assert.equal(countWords('one two - three\nचार ... 5'), 5);
  assert.deepEqual(textLines('a\r\nb\n\nc\n'), ['a', 'b', '', 'c']); assert.deepEqual(textLines(''), []);
});

const CSV = 'name,city,paid\nAsha,Goa,"1,200"\nDev,,90\nMira,Jaipur,\nRavi,goa,700\n';
test('the header is not a row, and rows keep their numbers when sorted and filtered', () => {
  const t = csvTable(CSV, 'a.csv');
  assert.deepEqual(t.head, ['name', 'city', 'paid']); assert.equal(t.rows.length, 4); assert.deepEqual(t.number, [false, false, true]);
  const nos = (q: string, s: Parameters<typeof arrange>[2]) => arrange(t, q, s).map((r) => r.no);
  assert.deepEqual(nos('', { column: 2, dir: 1 }), [2, 4, 1, 3]);   // 90, 700, 1,200, then the empty one
  assert.deepEqual(nos('', { column: 2, dir: -1 }), [1, 4, 2, 3]);  // the empty one stays last
  assert.deepEqual(nos('GOA', null), [1, 4]); assert.deepEqual(nos('goa', { column: 0, dir: -1 }), [4, 1]);
  assert.deepEqual(nos('', null), [1, 2, 3, 4]);
});
test('a header press goes up, down and back to the order of the file', () => {
  const a = nextSort(null, 1), b = nextSort(a, 1);
  assert.deepEqual([a, b, nextSort(b, 1), nextSort(b, 0)], [{ column: 1, dir: 1 }, { column: 1, dir: -1 }, null, { column: 0, dir: 1 }]);
});
test('uneven rows, other separators, quotes and an empty file', () => {
  const t = csvTable('a;b\n1;2;3\n"x\ny";"say ""hi"""\n', 'x.csv');
  assert.deepEqual(t.head, ['a', 'b', 'Column 3']); assert.equal(t.rows[1].cells[1], 'say "hi"');
  assert.equal(csvTable('', 'x.csv').head.length, 0); assert.equal(csvTable('a,b\n', 'x.csv').rows.length, 0);
  assert.equal(csvTable('a\n1\n2\n3\n', 'x.csv', 2).cut, true); assert.equal(csvTable('a\n1\n2\n', 'x.csv', 2).cut, false);
});
test('numbers as people write them', () => {
  assert.deepEqual(['1,200', '₹ 6,500.50', '-3 %', '1e3', '12,34,567'].map(asNumber), [1200, 6500.5, -3, 1000, 1234567]);
  for (const v of ['', '-', '12a', '2026-12-25', '1,2', '.']) assert.ok(Number.isNaN(asNumber(v)), v);
});
