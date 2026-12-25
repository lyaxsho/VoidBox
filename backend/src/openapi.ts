/**
 * openapi.ts — OpenAPI 3.1 description of the developer-facing API, served at
 * GET /api/openapi.json (public, D8). The website's /docs page is drawn from it; GET /api/docs goes there.
 * Account, login and admin routes are left out on purpose: access tokens cannot use them.
 */
import { Router } from 'express';
import { siteUrl } from './origins.js';

type Op = [method: string, path: string, tag: string, summary: string, opts?: { scope?: string; public?: boolean; body?: Record<string, string>; idem?: boolean }];

const R = 'files:read', W = 'files:write', S = 'share (or files:write)';
/** Fields as 'type: what it does'. The page at /docs shows the second part. */
const END = {
  expires_in_days: 'number: 0 means it never ends. 7 if you leave it out',
  expires_at: 'string: An exact end, in place of days',
  password: 'string: 8 to 128 characters',
  max_downloads: 'integer: The link stops after this many',
};
const LINK = { label: 'string: A name only you see', ...END };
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
    body: LINK }],
  ['get', '/folders/{id}/links', 'Links', "A folder's share links, and a summary of what they open", { scope: R }],
  ['post', '/folders/{id}/links', 'Links', 'New link to a folder and what is below it (default 7 days). Follows the folder. Restricted files stay out unless their slugs are in include; encrypted ones always do', { scope: S, idem: true,
    body: { ...LINK, include: 'array: Slugs of Restricted files to open as well' } }],
  ['post', '/folders/{id}/links/include', 'Links', 'Take Restricted files of the folder off Restricted, so its links open them', { scope: S, idem: true, body: { slugs: 'array' } }],
  ['post', '/links/check', 'Links', 'What one link to these files would open', { scope: S, body: { slugs: 'array' } }],
  ['post', '/links', 'Links', 'One link to several files. The files are fixed when it is made', { scope: S, idem: true,
    body: { slugs: 'array: The files the link opens', title: 'string: What the page is called', include: 'array: Slugs of Restricted files to open as well', ...END } }],
  ['get', '/links', 'Links', 'All my links (off: the drop is restricted). ?defaults=1 adds default_links: drops open to anyone at their own address', { scope: R }],
  ['patch', '/links/{id}', 'Links', 'Change a link (password null removes it; revoked false = undo)', { scope: S, idem: true }],
  ['delete', '/links/{id}', 'Links', 'Revoke a link', { scope: S, idem: true }],
  ['post', '/links/revoke', 'Links', 'Revoke many links', { scope: S, idem: true, body: { ids: 'array' } }],
  ['get', '/s/{token}', 'Public links', 'What a link opens. With a password still to give: only needs_password and shared_by. 410 with code expired | revoked | limit | removed', { public: true }],
  ['post', '/s/{token}/unlock', 'Public links', 'Password → 30-min grant (5 tries / 5 min per link; 429 when locked)', { public: true, body: { password: 'string' } }],
  ['get', '/s/{token}/download', 'Public links', 'Bytes via a link (?grant= or X-Link-Grant for password links). Link to a folder or several files: ?file= with an id from GET /s/{token}. ?check=1 only says whether it would work', { public: true }],
  ['get', '/s/{token}/peek', 'Public links', 'The first lines of a text (?file= for one of several). Never the whole file, and never counted as a download', { public: true }],
  ['get', '/s/{token}/thumb', 'Public links', 'Small picture of one file of such a link (?file=)', { public: true }],
  ['get', '/s/{token}/zip', 'Public links', 'All files of such a link, or of one ?folder=, as one ZIP: one download', { public: true }],

  ['get', '/media/{slug}/tracks', 'Media', 'Audio + subtitle tracks', { scope: R }],
  ['get', '/gallery', 'Media', 'Photos + videos by month (cursor)', { scope: R }],
  ['get', '/playback', 'Media', 'Continue watching', { scope: R }],
];

const field = (t: string) => { const [type, ...words] = t.split(': '); return { type, ...(words.length && { description: words.join(': ') }) }; };

export function buildSpec() {
  const paths: Record<string, any> = {};
  for (const [m, p, tag, summary, o = {}] of OPS) {
    const params = [...p.matchAll(/\{(\w+)\}/g)].map(([, n]) => ({ name: n, in: 'path', required: true, schema: { type: 'string' } }));
    if (o.idem) params.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' }, description: 'Replays the first answer for 24 h; same key + different body → 422.' } as any);
    (paths[p] ??= {})[m] = {
      tags: [tag], summary,
      ...(o.public ? { security: [] } : { description: `Scope: \`${o.scope}\`` }),
      ...(params.length && { parameters: params }),
      ...(o.body && { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(Object.entries(o.body).map(([k, t]) => [k, field(t)])) } } } } }),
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
/** The readable page is part of the website (frontend DocsPage), in its look and both themes. */
router.get('/docs', (_req, res) => { res.redirect(302, siteUrl('/docs')); });
export default router;
