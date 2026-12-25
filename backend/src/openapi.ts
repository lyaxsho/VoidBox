/**
 * openapi.ts — OpenAPI 3.1 description of the developer-facing API, served at
 * GET /api/openapi.json and as a readable page at GET /api/docs (public, D8).
 * Account, login and admin routes are left out on purpose: access tokens cannot use them.
 */
import { Router } from 'express';

type Op = [method: string, path: string, tag: string, summary: string, opts?: { scope?: string; public?: boolean; body?: Record<string, string>; idem?: boolean }];

const R = 'files:read', W = 'files:write', S = 'share (or files:write)';
const OPS: Op[] = [
  ['get', '/limits', 'Meta', 'Upload size limits', { public: true }],
  ['get', '/tokens/me', 'Meta', 'Who this token belongs to (whoami)', { scope: R }],

  ['get', '/mydrops', 'Drops', 'List my drops (?lite=1, ?folder=)', { scope: R }],
  ['get', '/file/{slug}', 'Drops', 'Drop info', { scope: R }],
  ['get', '/download/{slug}', 'Drops', 'Download bytes (Range supported)', { scope: R }],
  ['post', '/upload', 'Drops', 'Upload a file (multipart: file, mode, expiry, folder_id)', { scope: W, idem: true }],
  ['post', '/upload/resumable', 'Drops', 'Start a resumable upload', { scope: W, idem: true, body: { name: 'string', size: 'integer' } }],
  ['get', '/upload/resumable/{id}', 'Drops', 'Resumable upload offset', { scope: R }],
  ['put', '/upload/resumable/{id}', 'Drops', 'Send bytes at ?offset= (max 64 MB per request)', { scope: W }],
  ['post', '/upload/resumable/{id}/complete', 'Drops', 'Finish a resumable upload', { scope: W, idem: true }],
  ['delete', '/upload/resumable/{id}', 'Drops', 'Cancel a resumable upload', { scope: W }],
  ['patch', '/mydrops/{slug}', 'Drops', 'Rename, star, tag or move a drop', { scope: W, idem: true, body: { name: 'string', starred: 'boolean', tags: 'array', folder_id: 'string' } }],
  ['patch', '/mydrops/{slug}/expiry', 'Drops', 'Change expiry', { scope: W, idem: true }],
  ['delete', '/mydrops/{slug}', 'Drops', 'Move a drop to Trash', { scope: W, idem: true }],
  ['get', '/mydrops/trash', 'Drops', 'List Trash', { scope: R }],
  ['post', '/mydrops/trash/restore', 'Drops', 'Restore from Trash', { scope: W, idem: true, body: { slugs: 'array', operations: 'array' } }],
  ['post', '/mydrops/trash/purge', 'Drops', 'Delete forever, Telegram included', { scope: W, body: { slugs: 'array', operations: 'array', all: 'boolean' } }],
  ['post', '/mydrops/{slug}/extract', 'Drops', 'Extract a ZIP drop into a folder', { scope: W, idem: true }],
  ['get', '/extract-jobs/{id}', 'Drops', 'Extract job status', { scope: R }],

  ['get', '/folders', 'Folders', 'Folder tree', { scope: R }],
  ['post', '/folders', 'Folders', 'Create a folder', { scope: W, idem: true, body: { name: 'string', parent_id: 'string' } }],
  ['patch', '/folders/{id}', 'Folders', 'Rename or move a folder', { scope: W, idem: true }],
  ['delete', '/folders/{id}', 'Folders', 'Delete a folder (contents to Trash)', { scope: W, idem: true }],
  ['get', '/folders/{id}/zip', 'Folders', 'Download a folder as ZIP', { scope: R }],
  ['post', '/zip', 'Folders', 'Pack chosen drops and folders into one ZIP', { scope: W, body: { slugs: 'array', folders: 'array' } }],
  ['get', '/zip/{id}', 'Folders', 'Download that ZIP', { scope: R }],

  ['get', '/mydrops/{slug}/share', 'Sharing', 'Who can open it + people', { scope: R }],
  ['patch', '/mydrops/{slug}/share', 'Sharing', 'Change who can open it (restricted | links | link) or people. Restricted turns every share link off', { scope: W, idem: true }],
  ['get', '/mydrops/{slug}/links', 'Links', "A drop's share links", { scope: R }],
  ['post', '/mydrops/{slug}/links', 'Links', 'New share link (default 7 days, capped at the drop expiry). A restricted drop moves to "links"', { scope: S, idem: true,
    body: { label: 'string', expires_in_days: 'number (0 = never)', expires_at: 'string (date-time)', password: 'string (8-128)', max_downloads: 'integer' } }],
  ['get', '/folders/{id}/links', 'Links', "A folder's share links, and a summary of what they open", { scope: R }],
  ['post', '/folders/{id}/links', 'Links', 'New link to a folder and what is below it (default 7 days). Follows the folder. Restricted files stay out unless their slugs are in include; encrypted ones always do', { scope: S, idem: true,
    body: { label: 'string', include: 'array', expires_in_days: 'number (0 = never)', expires_at: 'string (date-time)', password: 'string (8-128)', max_downloads: 'integer' } }],
  ['post', '/folders/{id}/links/include', 'Links', 'Take Restricted files of the folder off Restricted, so its links open them', { scope: S, idem: true, body: { slugs: 'array' } }],
  ['post', '/links/check', 'Links', 'What one link to these files would open', { scope: S, body: { slugs: 'array' } }],
  ['post', '/links', 'Links', 'One link to several files. The files are fixed when it is made', { scope: S, idem: true,
    body: { slugs: 'array', title: 'string', include: 'array', expires_in_days: 'number (0 = never)', expires_at: 'string (date-time)', password: 'string (8-128)', max_downloads: 'integer' } }],
  ['get', '/links', 'Links', 'All my links (off: the drop is restricted). ?defaults=1 adds default_links: drops open to anyone at their own address', { scope: R }],
  ['patch', '/links/{id}', 'Links', 'Change a link (password null removes it; revoked false = undo)', { scope: S, idem: true }],
  ['delete', '/links/{id}', 'Links', 'Revoke a link', { scope: S, idem: true }],
  ['post', '/links/revoke', 'Links', 'Revoke many links', { scope: S, idem: true, body: { ids: 'array' } }],
  ['get', '/s/{token}', 'Public links', 'What a link opens. With a password still to give: only needs_password and shared_by. 410 with code expired | revoked | limit | removed', { public: true }],
  ['post', '/s/{token}/unlock', 'Public links', 'Password → 30-min grant (5 tries / 5 min per link; 429 when locked)', { public: true, body: { password: 'string' } }],
  ['get', '/s/{token}/download', 'Public links', 'Bytes via a link (?grant= or X-Link-Grant for password links). Link to a folder or several files: ?file= with an id from GET /s/{token}', { public: true }],
  ['get', '/s/{token}/thumb', 'Public links', 'Small picture of one file of such a link (?file=)', { public: true }],
  ['get', '/s/{token}/zip', 'Public links', 'All files of such a link, or of one ?folder=, as one ZIP: one download', { public: true }],

  ['get', '/media/{slug}/tracks', 'Media', 'Audio + subtitle tracks', { scope: R }],
  ['get', '/gallery', 'Media', 'Photos + videos by month (cursor)', { scope: R }],
  ['get', '/playback', 'Media', 'Continue watching', { scope: R }],
];

export function buildSpec() {
  const paths: Record<string, any> = {};
  for (const [m, p, tag, summary, o = {}] of OPS) {
    const params = [...p.matchAll(/\{(\w+)\}/g)].map(([, n]) => ({ name: n, in: 'path', required: true, schema: { type: 'string' } }));
    if (o.idem) params.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' }, description: 'Replays the first answer for 24 h; same key + different body → 422.' } as any);
    (paths[p] ??= {})[m] = {
      tags: [tag], summary,
      ...(o.public ? { security: [] } : { description: `Scope: \`${o.scope}\`` }),
      ...(params.length && { parameters: params }),
      ...(o.body && { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(Object.entries(o.body).map(([k, t]) => [k, { type: t.split(' ')[0], description: t }])) } } } } }),
      responses: { 200: { description: 'OK' }, 401: { description: 'No or bad token' }, 403: { description: 'Missing scope' } },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'VoidBox API', version: '1', description: 'Send `Authorization: Bearer vbp_…` (a personal access token from Settings → Developer). Errors are `{error, code?}`.' },
    servers: [{ url: '/api' }],
    components: { securitySchemes: { pat: { type: 'http', scheme: 'bearer', bearerFormat: 'vbp_…' } } },
    security: [{ pat: [] }],
    paths,
  };
}

const router = Router();
let cached: string | null = null;
router.get('/openapi.json', (_req, res) => { res.type('application/json').send(cached ??= JSON.stringify(buildSpec())); });
/** Redoc as published on npm; the browser refuses it when the bytes ever differ. */
const REDOC = 'https://cdn.jsdelivr.net/npm/redoc@2.1.5/bundles/redoc.standalone.js';
const REDOC_HASH = 'sha384-0GrsyTQc9Oqd8h+b2dbc4XdR2T/DYpy0tLNNstyx+LBMUyiBbcWPbEs9aRmUcaxD';
router.get('/docs', (_req, res) => {
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src ${REDOC}; style-src 'unsafe-inline'; img-src data: https://cdn.redoc.ly; connect-src 'self'; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>VoidBox API</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#000}</style></head>
<body><redoc spec-url="openapi.json" hide-download-button theme='{"colors":{"primary":{"main":"#b9b1f5"}},"typography":{"fontFamily":"Inter,system-ui,sans-serif","headings":{"fontFamily":"Playfair Display,Georgia,serif"}}}'></redoc>
<script src="${REDOC}" integrity="${REDOC_HASH}" crossorigin="anonymous"></script></body></html>`);
});
export default router;
