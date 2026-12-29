// Chunks follow each other without a gap, small files go together, and nothing is sent twice or in the wrong place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, load, tick } from './helpers/browser.mjs';

const { resumable, together } = await load({ resumable: 'lib/resumableUpload', together: 'lib/uploadTogether' });
const MB = 1024 * 1024;

/** A server that takes one chunk at a time, like the real one, and answers `rtt` after the last byte. */
function server(size: number, { overlap = true, rtt = 20, fail = () => 0 }: { overlap?: boolean; rtt?: number; fail?: (offset: number, n: number) => number } = {}) {
  const got = new Uint8Array(size), log: string[] = [];
  let have = 0, n = 0, open = 0, most = 0, before: Promise<unknown> = Promise.resolve();
  (globalThis as any).XMLHttpRequest = class {
    upload: any = {}; status = 0; responseText = ''; dead = false; url = '';
    open(_m: string, url: string) { this.url = url; }
    setRequestHeader() {}
    abort() { if (!this.dead) { this.dead = true; (this as any).onabort?.(); } }
    async send(blob: Blob) {
      const at = Number(new URL(this.url, 'https://a.test').searchParams.get('offset')), bytes = new Uint8Array(await blob.arrayBuffer());
      log.push(`send ${at / MB}`); most = Math.max(most, ++open);
      await tick(5);
      if (!this.dead) { this.upload.onprogress?.({ loaded: bytes.length }); this.upload.onload?.(); }
      const mine = before.then(async () => {
        const bad = fail(at, n++);
        if (this.dead || bad < 0) return [0, {}] as const;
        if (bad) return [bad, { offset: have }] as const;
        if (at !== have) return [409, { offset: have }] as const;
        got.set(bytes, at); have += bytes.length;
        return [200, { offset: have }] as const;
      });
      before = mine;
      const [status, body] = await mine;
      await tick(rtt); open--;
      if (this.dead) return;
      this.dead = true;
      if (!status) return (this as any).onerror?.();
      this.status = status; this.responseText = JSON.stringify(body); (this as any).onload?.();
    }
  };
  answer({
    'POST /upload/resumable': () => ({ id: 's', offset: have, size, state: 'open', chunkBytes: MB, ...(overlap && { overlap }) }),
    'GET /upload/resumable/s': () => ({ offset: have }),
    'POST /upload/resumable/s/complete': () => ({ slug: 'x', have }),
  });
  return { got, log, get most() { return most; }, get have() { return have; } };
}
const data = (size: number) => { const b = new Uint8Array(size); for (let i = 0; i < size; i += 1001) b[i] = i % 251; return b; };
let k = 0;
const send = (bytes: Uint8Array, o = {}) => resumable.uploadResumable(new File([bytes as BlobPart], `f${++k}`, { lastModified: 1 }), { fields: {}, ...o });

test('the next chunk leaves before the answer to the last one is back; progress never goes back', async () => {
  const b = data(5 * MB + 3), s = server(b.length), seen: number[] = [];
  assert.equal((await send(b, { onProgress: (n: number) => seen.push(n) })).slug, 'x');
  assert.ok(Buffer.from(s.got).equals(Buffer.from(b)));
  assert.equal(s.most, 2);
  assert.equal(s.log.length, 6);
  assert.deepEqual(seen, [...seen].sort((x, y) => x - y));
});
test('an older server still gets one at a time', async () => {
  const b = data(4 * MB), s = server(b.length, { overlap: false });
  await send(b);
  assert.equal(s.most, 1); assert.ok(Buffer.from(s.got).equals(Buffer.from(b)));
});
test('damaged, refused and lost chunks are sent again, and the file is whole', async (t) => {
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (f: () => void, ms = 0) => real(f, ms >= 300 && ms < 40_000 ? 1 : ms));
  const b = data(6 * MB), s = server(b.length, { fail: (_at, n) => (n === 1 ? 422 : n === 4 ? -1 : n === 7 ? 503 : 0) });
  await send(b);
  assert.ok(Buffer.from(s.got).equals(Buffer.from(b)));
});
test('pause stops both chunks on their way, and going on finishes the file', async () => {
  const b = data(6 * MB), s = server(b.length, { rtt: 30 }), stop = new AbortController();
  const f = new File([b as BlobPart], 'paused', { lastModified: 1 });
  const going = resumable.uploadResumable(f, { fields: {}, signal: stop.signal });
  await tick(60); stop.abort('pause');
  await assert.rejects(going, { isAbort: true, reason: 'pause' });
  const sent = s.log.length; await tick(80);
  assert.equal(s.log.length, sent);
  await resumable.uploadResumable(f, { fields: {} });
  assert.ok(Buffer.from(s.got).equals(Buffer.from(b)));
});
test('small files go together; large ones, twins and "in order" go alone', () => {
  const f = (name: string, size = MB) => ({ name, size, lastModified: 1 });
  assert.ok(together.goesAlong(f('a', 5000 * MB), []));
  assert.ok(together.goesAlong(f('b'), [f('a')]));
  assert.ok(!together.goesAlong(f('b'), [f('a', 100 * MB)]));
  assert.ok(!together.goesAlong(f('b', 100 * MB), [f('a')]));
  assert.ok(!together.goesAlong(f('a'), [f('a')]));
  assert.ok(!together.goesAlong(f('b'), [f('a')], true));
  assert.ok(!together.goesAlong(f('z'), Array.from({ length: 12 }, (_, i) => f(`n${i}`, 1))));
});
