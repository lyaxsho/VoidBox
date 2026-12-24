// Previews of files somebody else made: they stay small, load nothing from elsewhere and never hang the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { buildTree, visibleRows } from '../src/lib/archiveTree.ts';
import { parseCues, shortText } from '../src/lib/subtitles.ts';
import { parseDelimited, tableSize } from '../src/lib/tableData.ts';
import { unpacksTo } from '../src/lib/zipCheck.ts';
import { listZip } from '../src/lib/zipList.ts';
import { summarizeZip } from '../src/lib/zipSummary.ts';

const entry = (name: string, size = 1) => ({ name, size, compressed: size, dir: name.endsWith('/') });
const quick = <T>(what: () => T, ms = 1500): T => { const t = performance.now(); const r = what(); assert.ok(performance.now() - t < ms, `${performance.now() - t} ms`); return r; };
/** A ZIP of `files`; `claim` is the unpacked size its list gives. */
function zip(files: { name: string; bytes: Buffer; claim?: number }[]): ArrayBuffer {
  const local: Buffer[] = [], central: Buffer[] = []; let at = 0;
  for (const f of files) {
    const data = deflateRawSync(f.bytes), name = Buffer.from(f.name), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(f.claim ?? f.bytes.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    local.push(l, name, data); central.push(c, name); at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, dir, end])).buffer;
}

test('an archive path thousands of folders deep costs nothing special', () => {
  const deep = entry('a/'.repeat(30_000) + 'f'), list = [entry('ok/x.txt'), deep, entry('../up'), entry('__MACOSX/x')];
  const s = quick(() => summarizeZip(list, 'z.zip'));
  assert.equal(s.files, 1); assert.equal(s.folders, 1); assert.equal(s.skipped.length, 3);
  const tree = quick(() => buildTree(Array.from({ length: 300 }, (_, i) => entry('a/'.repeat(20_000) + i))));
  assert.equal(tree.files, 300);
  assert.deepEqual(visibleRows(buildTree([entry('b/two'), entry('b/one'), entry('a')]), new Set(['b']), 99).map((r) => [r.node.path, r.depth]), [['b', 0], ['b/one', 1], ['b/two', 1], ['a', 0]]);
});
test('only so many rows of a huge archive are made', () => {
  const tree = buildTree(Array.from({ length: 50_000 }, (_, i) => entry(`f${i}`)));
  assert.equal(quick(() => visibleRows(tree, new Set(), 400), 3000).length, 400);
  assert.equal(quick(() => visibleRows(tree, new Set(), 800)).length, 800);
});
test('tables are cut in width as well as in length', () => {
  const wide = parseDelimited(','.repeat(500_000) + '\n1,2', ',', 2000);
  assert.ok(wide[0].length < 1000); assert.deepEqual(wide[1], ['1', '2']);
  const size = tableSize(wide); assert.equal(size.cut, true); assert.ok(size.columns <= 256);
  const both = tableSize(Array.from({ length: 5000 }, () => Array(5000).fill('')));
  assert.ok(both.rows * both.columns <= 60_000);
  assert.deepEqual(tableSize([['a', 'b'], ['c']]), { rows: 2, columns: 2, cut: false });
});
test('subtitles: tags go, and a file made of opening marks is read at once', () => {
  assert.deepEqual(parseCues('WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000 line:0\n<i>Hi</i> {\\an8}there\n\n01:02:03,4 --> 01:02:04,000\nx'), [
    { start: 1.5, end: 2, text: 'Hi there' }, { start: 3723.4, end: 3724, text: 'x' }]);
  const head = '00:00:01.000 --> 00:00:02.000\n';
  quick(() => parseCues(head + '<'.repeat(3_000_000)));
  quick(() => parseCues(head + '{\\'.repeat(1_500_000)));
  quick(() => parseCues('1'.repeat(200_000) + ' --> ' + '1'.repeat(200_000) + '\nx'));
  assert.ok(quick(() => parseCues((head + 'x\n\n').repeat(60_000))).length <= 20_000);
});
test('a long answer is not read to its end', async () => {
  let sent = 0;
  const body = () => new ReadableStream({ pull(c) { sent += 65536; c.enqueue(new Uint8Array(65536)); } });
  assert.equal(await shortText(new Response(body()), 1_000_000), null); assert.ok(sent < 2_000_000);
  assert.equal(await shortText(new Response('ok'), 10), 'ok');
});
test('a small document that unpacks to too much is refused, also when its list lies', async () => {
  const big = Buffer.alloc(3_000_000);
  assert.equal(await unpacksTo(zip([{ name: 'word/document.xml', bytes: Buffer.from('<x/>') }]), 1_000_000), true);
  assert.equal(await unpacksTo(zip([{ name: 'a', bytes: big }]), 1_000_000), false);
  assert.equal(await unpacksTo(zip([{ name: 'a', bytes: big, claim: 10 }]), 1_000_000), false);
});
test('listing a ZIP works, and stops reading a server that sends more than asked', async () => {
  const data = zip([{ name: 'dir/a.txt', bytes: Buffer.from('hello') }]);
  const real = globalThis.fetch; let sent = 0;
  try {
    globalThis.fetch = async () => new Response(data);
    assert.deepEqual((await listZip('u', data.byteLength)).map((e) => [e.name, e.size]), [['dir/a.txt', 5]]);
    const whole = new Uint8Array(300_000); whole.set(new Uint8Array(data), 300_000 - data.byteLength);
    // Sizes in the list are from the start of the small file, so only the end is right here: enough to be found.
    globalThis.fetch = async () => new Response(new ReadableStream({ pull(c) { c.enqueue(sent < 300_000 ? whole.slice(sent, sent + 50_000) : new Uint8Array(50_000)); sent += 50_000; } }));
    await listZip('u', 300_000).catch(() => {});
    assert.ok(sent < 900_000, `${sent}`);
    globalThis.fetch = async () => new Response(new ReadableStream({ pull(c) { sent += 1 << 20; c.enqueue(new Uint8Array(1 << 20)); } }));
    sent = 0; await assert.rejects(listZip('u', 8e9)); assert.ok(sent < 5e6);
  } finally { globalThis.fetch = real; }
});
