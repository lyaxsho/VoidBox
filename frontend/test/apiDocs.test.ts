// The API description turned into the sections of the /docs page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiSections, type ApiSpec } from '../src/lib/apiDocs.ts';

const body = (properties: object) => ({ content: { 'application/json': { schema: { type: 'object', properties } } } });
const spec = { paths: {
  '/limits': { get: { tags: ['Meta'], summary: 'Upload size limits', security: [] } },
  '/mydrops/{slug}/links': {
    get: { tags: ['Links'], summary: "A drop's links", description: 'Scope: `files:read`' },
    post: { tags: ['Links'], summary: 'New link', description: 'Scope: `share (or files:write)`', requestBody: body({ label: { type: 'string', description: 'A name only you see' }, slugs: { type: 'array', description: 'array' } }) },
  },
  '/mydrops/{slug}': { delete: { tags: ['Drops'], summary: 'Move to Trash', description: 'Scope: `files:write`' } },
} } as ApiSpec;

test('one section per tag, in the order of the description, with who may call what', () => {
  const s = apiSections(spec);
  assert.deepEqual(s.map((x) => [x.id, x.title, x.ops.length]), [['limits-and-token', 'Limits and token', 1], ['links', 'Links', 2], ['drops', 'Drops', 1]]);
  assert.deepEqual(s.flatMap((x) => x.ops.map((o) => `${o.method} ${o.access}`)), ['GET No token', 'GET Read', 'POST Share', 'DELETE Write']);
  assert.equal(new Set(s.flatMap((x) => x.ops.map((o) => o.id))).size, 4);
});
test('a field shows what it does, and not its type twice', () => {
  const [, links] = apiSections(spec);
  assert.deepEqual(links.ops[1].fields, [{ name: 'label', type: 'string', about: 'A name only you see' }, { name: 'slugs', type: 'array' }]);
});
