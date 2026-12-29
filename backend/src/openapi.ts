/**
 * openapi.ts — OpenAPI 3.1 description of the developer-facing API, served at
 * GET /api/openapi.json (public, D8). The website's /docs page is drawn from it; GET /api/docs goes there.
 * Account, login and admin routes are left out on purpose: access tokens cannot use them.
 */
import { Router } from 'express';
import { siteUrl } from './origins.js';

type Op = [method: string, path: string, tag: string, summary: string, opts?: {
  scope?: string; public?: boolean; body?: Record<string, string>; idem?: boolean;
  /** Query parameters and extra headers, as 'type: what it does'. 'required' ends the type of one that must be sent. */
  query?: Record<string, string>; headers?: Record<string, string>;
  /** What the body is, when it isn't JSON. 'bytes' is the raw content. */
  send?: 'multipart' | 'bytes';
  /** Success codes (200 if left out), and what comes back when it isn't JSON. */
  ok?: number[]; gives?: string;
  /** Refusals of its own. 401, 403, 429, 500 and those of Idempotency-Key are added where they apply. */
  err?: number[];
}];

const R = 'files:read', W = 'files:write', S = 'share (or files:write)';
/** Fields as 'type: what it does'. The page at /docs shows the second part. */
const END = {
  expires_in_days: 'number: 0 means it never ends. 7 if you leave it out',
  expires_at: 'string: An exact end, in place of days',
  password: 'string: 8 to 128 characters',
  max_downloads: 'integer: The link stops after this many',
};
const LINK = { label: 'string: A name only you see', ...END };
const FILE = { file: 'string: One file of the link, by its id from GET /s/{token}' };
const GRANT = { grant: 'string: The grant from /unlock, for a link with a password' };
const GRANT_HEADER = { 'X-Link-Grant': 'string: The same grant, in place of ?grant=' };
const CHECK = { check: 'string: 1 only says whether a download would work, and counts nothing' };
const RANGE = { Range: 'string: For example bytes=0-1023. The answer is then 206' };
const BYTES = 'application/octet-stream', ZIP = 'application/zip';
/** What an upload says about its file. */
const PUT_IN = {
  access: 'string: restricted (default), links or link', folder_id: 'string: The folder it goes in',
  expiry_days: 'number: Days until it is deleted. Never if you leave it out', expiry_at: 'string: An exact end, in place of days',
};
const OPS: Op[] = [
  ['get', '/limits', 'Meta', 'Upload size limits', { public: true }],
  ['get', '/tokens/me', 'Meta', 'Who this token belongs to (whoami)', { scope: R }],

  ['get', '/mydrops', 'Drops', 'List my drops', { scope: R, query: { lite: 'string: 1 leaves the thumbnails out' } }],
  ['get', '/file/{slug}', 'Drops', 'Drop info', { scope: R, err: [404, 410] }],
  ['get', '/download/{slug}', 'Drops', 'Download bytes (Range supported)', { scope: R, query: { preview: 'string: 1 shows it in the browser when its type is safe' }, headers: RANGE, ok: [200, 206], gives: BYTES, err: [404, 410, 503] }],
  ['post', '/upload', 'Drops', 'Upload a file (multipart form)', { scope: W, idem: true, send: 'multipart', body: { file: 'string: The file itself', ...PUT_IN }, ok: [201], err: [400, 409, 413, 507] }],
  ['post', '/upload/resumable', 'Drops', 'Start a resumable upload', { scope: W, idem: true, body: { name: 'string', size: 'integer', mimetype: 'string', lastModified: 'integer: The date of the file, to tell versions apart', session_id: 'string: An upload to go on with. Answers 200 when it can' }, ok: [201, 200], err: [400, 409, 413, 507] }],
  ['get', '/upload/resumable/{id}', 'Drops', 'Resumable upload offset', { scope: R, err: [404] }],
  ['put', '/upload/resumable/{id}', 'Drops', 'Send bytes at ?offset= (max 64 MB per request)', { scope: W, query: { offset: 'integer required: Where these bytes start: the offset the server gave last' }, headers: { 'X-Chunk-SHA256': 'string: Hex SHA-256 of these bytes. A damaged chunk answers 422' }, send: 'bytes', err: [400, 404, 409, 411, 413, 422] }],
  ['post', '/upload/resumable/{id}/complete', 'Drops', 'Finish a resumable upload', { scope: W, idem: true, body: PUT_IN, ok: [201], err: [400, 404, 409, 413] }],
  ['delete', '/upload/resumable/{id}', 'Drops', 'Cancel a resumable upload', { scope: W, ok: [204], err: [404, 409] }],
  ['patch', '/mydrops/{slug}', 'Drops', 'Rename, star, tag or move a drop', { scope: W, idem: true, body: { name: 'string', starred: 'boolean', tags: 'array', folder_id: 'string' }, err: [400, 404, 409] }],
  ['patch', '/mydrops/{slug}/expiry', 'Drops', 'Change expiry', { scope: W, idem: true, body: { expiry_at: 'string: A future date, or null for never' }, err: [400, 404] }],
  ['delete', '/mydrops/{slug}', 'Drops', 'Move a drop to Trash', { scope: W, idem: true, err: [404] }],
  ['get', '/mydrops/trash', 'Drops', 'List Trash', { scope: R }],
  ['post', '/mydrops/trash/restore', 'Drops', 'Restore from Trash', { scope: W, idem: true, body: { slugs: 'array', operations: 'array' }, err: [400] }],
  ['post', '/mydrops/trash/purge', 'Drops', 'Delete forever, Telegram included', { scope: W, body: { slugs: 'array', operations: 'array', all: 'boolean' }, err: [400] }],
  ['post', '/mydrops/{slug}/extract', 'Drops', 'Extract a ZIP drop into a folder', { scope: W, idem: true, body: { dest_folder_id: 'string: Where to unpack. Next to the archive if you leave it out', new_folder: 'boolean: Unpack into a new folder' }, ok: [202], err: [400, 404, 413, 503, 507] }],
  ['get', '/extract-jobs/{id}', 'Drops', 'Extract job status', { scope: R, err: [404] }],

  ['get', '/folders', 'Folders', 'Folder tree', { scope: R }],
  ['post', '/folders', 'Folders', 'Create a folder', { scope: W, idem: true, body: { name: 'string', parent_id: 'string', on_conflict: 'string: When the name is taken: error (default), keep_both or reuse' }, ok: [201, 200], err: [400, 404, 409] }],
  ['patch', '/folders/{id}', 'Folders', 'Rename or move a folder', { scope: W, idem: true, body: { name: 'string', parent_id: 'string: null moves it to the top', starred: 'boolean', color: 'string', icon: 'string' }, err: [400, 404, 409] }],
  ['delete', '/folders/{id}', 'Folders', 'Delete a folder (contents to Trash)', { scope: W, idem: true, err: [404] }],
  ['get', '/folders/{id}/zip', 'Folders', 'Download a folder as ZIP', { scope: R, gives: ZIP, err: [400, 404] }],
  ['post', '/zip', 'Folders', 'Pack chosen drops and folders into one ZIP', { scope: W, body: { slugs: 'array', folders: 'array' }, ok: [201], err: [400] }],
  ['get', '/zip/{id}', 'Folders', 'Download that ZIP', { scope: R, gives: ZIP, err: [404] }],

  ['get', '/mydrops/{slug}/share', 'Sharing', 'Who can open it + people', { scope: R, err: [404] }],
  ['patch', '/mydrops/{slug}/share', 'Sharing', 'Change who can open it (restricted | links | link) or people. Restricted turns every share link off', { scope: W, idem: true, body: { access: 'string: restricted, links or link', people: 'array: Emails of everybody it is shared with', invite: 'object: { emails, message, days } adds people and mails them, in place of people' }, err: [400, 404] }],
  ['get', '/mydrops/{slug}/links', 'Links', "A drop's share links", { scope: R, err: [404] }],
  ['post', '/mydrops/{slug}/links', 'Links', 'New share link (default 7 days, capped at the drop expiry). A restricted drop moves to "links"', { scope: S, idem: true,
    body: LINK, ok: [201], err: [400, 404, 409] }],
  ['get', '/folders/{id}/links', 'Links', "A folder's share links, and a summary of what they open", { scope: R, err: [404] }],
  ['post', '/folders/{id}/links', 'Links', 'New link to a folder and what is below it (default 7 days). Follows the folder. Restricted files stay out unless their slugs are in include; encrypted ones always do', { scope: S, idem: true,
    body: { ...LINK, include: 'array: Slugs of Restricted files to open as well' }, ok: [201], err: [400, 404, 409, 413] }],
  ['post', '/folders/{id}/links/include', 'Links', 'Take Restricted files of the folder off Restricted, so its links open them', { scope: S, idem: true, body: { slugs: 'array' }, err: [400, 404, 413] }],
  ['post', '/links/check', 'Links', 'What one link to these files would open', { scope: S, body: { slugs: 'array' }, err: [400, 404, 413] }],
  ['post', '/links', 'Links', 'One link to several files. The files are fixed when it is made', { scope: S, idem: true,
    body: { slugs: 'array: The files the link opens', title: 'string: What the page is called', include: 'array: Slugs of Restricted files to open as well', ...END }, ok: [201], err: [400, 404, 409, 413] }],
  ['get', '/links', 'Links', 'All my links (off: the drop is restricted). ?defaults=1 adds default_links: drops open to anyone at their own address', { scope: R, query: { defaults: 'string: 1 adds default_links' } }],
  ['patch', '/links/{id}', 'Links', 'Change a link (password null removes it; revoked false = undo)', { scope: S, idem: true, body: { ...LINK, title: 'string: What the page of a link to several files is called', revoked: 'boolean: true turns it off, false on again' }, err: [400, 404] }],
  ['delete', '/links/{id}', 'Links', 'Revoke a link', { scope: S, idem: true, err: [404] }],
  ['post', '/links/revoke', 'Links', 'Revoke many links', { scope: S, idem: true, body: { ids: 'array' }, err: [400] }],
  ['get', '/s/{token}', 'Public links', 'What a link opens. With a password still to give: only needs_password and shared_by. 410 with code expired | revoked | limit | removed', { public: true, query: GRANT, headers: GRANT_HEADER, err: [404, 410] }],
  ['post', '/s/{token}/unlock', 'Public links', 'Password → 30-min grant (5 tries / 5 min per link; 429 when locked)', { public: true, body: { password: 'string' }, err: [401, 404, 410] }],
  ['get', '/s/{token}/download', 'Public links', 'Bytes via a link (?grant= or X-Link-Grant for password links). Link to a folder or several files: ?file= with an id from GET /s/{token}. ?check=1 only says whether it would work', { public: true, query: { ...FILE, ...GRANT, ...CHECK, preview: 'string: 1 shows it in the browser when its type is safe' }, headers: { ...GRANT_HEADER, ...RANGE }, ok: [200, 206], gives: BYTES, err: [401, 404, 410, 503] }],
  ['get', '/s/{token}/peek', 'Public links', 'The first lines of a text (?file= for one of several). Never the whole file, and never counted as a download', { public: true, query: { ...FILE, ...GRANT }, headers: GRANT_HEADER, err: [401, 404, 410, 503] }],
  ['get', '/s/{token}/thumb', 'Public links', 'Small picture of one file of such a link (?file=)', { public: true, query: { ...FILE, ...GRANT }, headers: GRANT_HEADER, gives: 'image/*', err: [404, 410] }],
  ['get', '/s/{token}/zip', 'Public links', 'All files of such a link, or of one ?folder=, as one ZIP: one download', { public: true, query: { folder: 'string: Only this folder, by its id from GET /s/{token}', ...GRANT, ...CHECK }, headers: GRANT_HEADER, gives: ZIP, err: [401, 404, 410, 413] }],

  ['get', '/media/{slug}/tracks', 'Media', 'Audio + subtitle tracks', { scope: R, err: [400, 404, 410, 503] }],
  ['get', '/gallery', 'Media', 'Photos + videos by month (cursor)', { scope: R, query: { kind: 'string: all (default), photos or videos', limit: 'integer: 1 to 256, 128 if you leave it out', cursor: 'string: next_cursor of the page before', tz: 'string: Your offset, like +05:30, for the months' }, err: [400] }],
  ['get', '/playback', 'Media', 'Continue watching', { scope: R }],
];

const field = (t: string) => { const [type, ...words] = t.split(': '); return { type, ...(words.length && { description: words.join(': ') }) }; };
const fields = (of: Record<string, string>) => ({ type: 'object', properties: Object.fromEntries(Object.entries(of).map(([k, t]) => [k, field(t)])) });
const param = (where: 'query' | 'header') => ([name, t]: [string, string]) => {
  const { type, description } = field(t), required = type.endsWith(' required');
  return { name, in: where, required, schema: { type: type.replace(' required', '') }, ...(description && { description }) };
};
const SAYS: Record<number, string> = {
  200: 'OK', 201: 'Made', 202: 'Started: ask for its status', 204: 'Done, nothing to say', 206: 'The part you asked for',
  400: 'Something in the request is wrong', 401: 'No or bad token', 403: 'Missing scope, or no access', 404: 'Not there, or not yours',
  409: 'Not possible as things are now', 410: 'It ended or was removed', 411: 'Content-Length is missing', 413: 'Too large',
  422: 'The bytes arrived damaged', 429: 'Too many requests. Wait for Retry-After seconds when it is sent', 500: 'Our fault', 503: 'Busy. Try again in a moment', 507: 'The server has no room now',
};

export function buildSpec() {
  const paths: Record<string, any> = {};
  for (const [m, p, tag, summary, o = {}] of OPS) {
    const params: any[] = [...p.matchAll(/\{(\w+)\}/g)].map(([, n]) => ({ name: n, in: 'path', required: true, schema: { type: 'string' } }));
    params.push(...Object.entries(o.query ?? {}).map(param('query')), ...Object.entries(o.headers ?? {}).map(param('header')));
    if (o.idem) params.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' }, description: 'Replays the first answer for 24 h; same key + different body → 422.' });
    const refusals = new Set([...(o.err ?? []), ...(o.public ? [] : [401, 403]), ...(o.idem ? [400, 409, 422] : []), 429, 500]);
    const says = (code: number) => (code === 422 && o.idem ? 'This Idempotency-Key was used for a different request' : code === 401 && o.public ? 'It needs its password' : SAYS[code]);
    const body = o.body && fields(o.body);
    if (o.send === 'multipart') Object.assign((body as any).properties.file, { format: 'binary' });
    const content = o.send === 'bytes' ? { [BYTES]: { schema: { type: 'string', format: 'binary' } } }
      : body && { [o.send === 'multipart' ? 'multipart/form-data' : 'application/json']: { schema: { ...body, ...(o.send === 'multipart' && { required: ['file'] }) } } };
    (paths[p] ??= {})[m] = {
      tags: [tag], summary,
      ...(o.public ? { security: [] } : { description: `Scope: \`${o.scope}\`` }),
      ...(params.length && { parameters: params }),
      ...(content && { requestBody: { ...(o.send && { required: true }), content } }),
      responses: Object.fromEntries([
        ...(o.ok ?? [200]).map((code) => [code, { description: SAYS[code], ...(code !== 204 && { content: { [o.gives ?? 'application/json']: {} } }) }]),
        ...[...refusals].sort((x, y) => x - y).map((code) => [code, { description: says(code), content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }]),
      ]),
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'VoidBox API', version: '1', description: 'Send `Authorization: Bearer vbp_…` (a personal access token from Settings → Developer). Errors are `{error, code?}`.' },
    servers: [{ url: '/api' }],
    components: { schemas: { Error: { type: 'object', required: ['error'], properties: { error: { type: 'string' }, code: { type: 'string', description: 'For your program: it stays the same when the text changes' } } } }, securitySchemes: { pat: { type: 'http', scheme: 'bearer', bearerFormat: 'vbp_…' } } },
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
