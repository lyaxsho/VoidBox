/** The API description (GET /api/openapi.json) as the /docs page shows it: one section per tag. */
export interface ApiField { name: string; type: string; about?: string }
export interface ApiOp { id: string; method: string; path: string; summary: string; access: 'Read' | 'Write' | 'Share' | 'No token'; fields: ApiField[] }
export interface ApiSection { id: string; title: string; ops: ApiOp[] }

interface SpecOp {
  tags?: string[]; summary?: string; description?: string; security?: unknown[];
  requestBody?: { content?: Record<string, { schema?: { properties?: Record<string, { type?: string; description?: string }> } }> };
}
export interface ApiSpec { paths: Record<string, Record<string, SpecOp>> }

const TITLE: Record<string, string> = { Meta: 'Limits and token' };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** An operation with an empty security list needs no token; the others name their scope in the description. */
function accessOf(op: SpecOp): ApiOp['access'] {
  if (op.security && !op.security.length) return 'No token';
  const scope = op.description ?? '';
  return scope.includes('files:read') ? 'Read' : scope.includes('share') ? 'Share' : 'Write';
}

export function apiSections(spec: ApiSpec): ApiSection[] {
  const sections = new Map<string, ApiSection>();
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      const tag = op.tags?.[0] ?? 'Other';
      if (!sections.has(tag)) sections.set(tag, { id: slug(TITLE[tag] ?? tag), title: TITLE[tag] ?? tag, ops: [] });
      const props = op.requestBody?.content?.['application/json']?.schema?.properties ?? {};
      sections.get(tag)!.ops.push({
        id: `${method}-${slug(path)}`, method: method.toUpperCase(), path, summary: op.summary ?? '', access: accessOf(op),
        // A server from before field texts repeats the type in the description.
        fields: Object.entries(props).map(([name, f]) => ({ name, type: f.type ?? 'string', ...(f.description && f.description !== f.type && { about: f.description }) })),
      });
    }
  }
  return [...sections.values()];
}
