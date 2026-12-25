// Moving many files to Trash: steps the server takes, one operation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, load, requests } from './helpers/browser.mjs';

const { trash } = await load({ trash: 'lib/trash' });
const many = (n: number) => Array.from({ length: n }, (_, i) => `f${i}`);
const sent = () => requests.map((r: { body: string }) => JSON.parse(r.body) as { slugs: string[]; operation: string });

test('at most 100 a request, all under one operation', async () => {
  answer({ 'POST /mydrops/trash': (r: { body: string }) => ({ moved: JSON.parse(r.body).slugs }) });
  const out = await trash.trashDrops(many(230));
  assert.deepEqual(sent().map((b) => b.slugs.length), [100, 100, 30]);
  assert.equal(new Set(sent().map((b) => b.operation)).size, 1); assert.equal(sent()[0].operation, out.operation);
  assert.equal(out.moved.length, 230); assert.equal(out.error, undefined);
});
test('when a later step fails, what did go can still be undone', async () => {
  let n = 0;
  answer({ 'POST /mydrops/trash': (r: { body: string }) => (++n > 1 ? new Response('{"error":"busy"}', { status: 500 }) : { moved: JSON.parse(r.body).slugs }) });
  const out = await trash.trashDrops(many(150));
  assert.equal(out.moved.length, 100); assert.ok(out.error); assert.equal(out.operation, sent()[0].operation);
});
test('nothing moved is an error', async () => {
  answer({ 'POST /mydrops/trash': { moved: [] } });
  await assert.rejects(trash.trashDrops(['gone']), /No files moved/);
  answer({ 'POST /mydrops/trash': () => new Response('{"error":"no"}', { status: 500 }) });
  await assert.rejects(trash.trashDrops(many(120)), /no/);
});
