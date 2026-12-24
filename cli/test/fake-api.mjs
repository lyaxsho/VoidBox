// In-memory VoidBox API: just the endpoints the CLI uses, with the resumable protocol's offset and checksum rules.
import http from 'node:http';
import crypto from 'node:crypto';

export const GOOD_TOKEN = 'vbp_goodtoken1234567890';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

export async function startFakeApi({ chunkBytes = 1000 } = {}) {
  const state = {
    files: new Map(),      // slug -> {slug,name,size,bytes,sha256,polls,uploadId,fields}
    sessions: new Map(),   // id -> {id,name,size,buf,result}
    faults: [],            // consumed one per chunk PUT: null | 503 | 400 | 'integrity'
    puts: [],              // {offset,length} of every PUT that arrived
    seen: [],              // every request
    tamper: false,         // /download flips a byte
    chunkBytes,
    odd: null,             // (method, path) => answers in place of the real one: a body, or a function of the response
  };
  let n = 0;

  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c))); });
  const meta = (f) => ({ name: f.name, size: f.size, created_at: new Date().toISOString(), expiry_at: null });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const body = await readBody(req);
    state.seen.push(`${req.method} ${p}`);
    const odd = state.odd?.(req.method, p);
    if (typeof odd === 'function') return odd(res);
    if (odd) return send(res, 200, odd);
    if (p === '/limits') return send(res, 200, { maxUploadBytes: 8 * 1024 ** 3, telegramPartBytes: 2 * 1024 ** 3 });
    if (req.headers.authorization !== `Bearer ${GOOD_TOKEN}`) return send(res, 401, { error: 'Authentication required' });

    if (p === '/tokens/me') return send(res, 200, { user: { id: 'u1', email: 'me@example.com', first_name: 'Me' }, token: { name: 'cli', prefix: 'vbp_good', scopes: ['files:read', 'files:write'], expires_at: null } });
    if (p === '/mydrops' && req.method === 'GET') {
      return send(res, 200, { files: [...state.files.values()].map((f) => ({ slug: f.slug, name: f.name, size: f.size, storage_mode: 'secure', type: 'file', created_at: new Date().toISOString(), expiry_at: null })) });
    }
    let m;
    if ((m = p.match(/^\/mydrops\/([^/]+)$/)) && req.method === 'DELETE') {
      if (!state.files.delete(m[1])) return send(res, 404, { error: 'File not found' });
      return send(res, 200, { success: true });
    }
    if ((m = p.match(/^\/file\/([^/]+)$/))) {
      const f = state.files.get(m[1]);
      if (!f) return send(res, 404, { error: 'File not found.' });
      const done = ++f.polls > 2; // pending, pending, done
      return send(res, 200, { name: f.name, size: f.size, mimetype: 'application/octet-stream', storage_mode: 'secure', access: 'restricted',
        tg_upload_status: done ? 'done' : 'pending', sha256: done ? f.sha256 : null, created_at: new Date().toISOString(), expiry_at: null });
    }
    if ((m = p.match(/^\/upload-progress\/([^/]+)$/))) return send(res, 200, { totalBytes: 100, processedBytes: 50, totalChunks: 1, processedChunks: 0, done: false });
    if ((m = p.match(/^\/download\/([^/]+)$/))) {
      const f = state.files.get(m[1]);
      if (!f) return send(res, 404, { error: 'File not found.' });
      const out = Buffer.from(f.bytes);
      if (state.tamper) out[0] ^= 0xff;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': out.length });
      return res.end(out);
    }

    if (p === '/upload/resumable' && req.method === 'POST') {
      const j = JSON.parse(body.toString());
      let s = j.session_id && state.sessions.get(j.session_id);
      if (!s) { s = { id: `s${++n}`, name: j.name, size: j.size, buf: Buffer.alloc(0) }; state.sessions.set(s.id, s); }
      return send(res, 201, { id: s.id, offset: s.buf.length, size: s.size, state: 'open', chunkBytes: state.chunkBytes });
    }
    if ((m = p.match(/^\/upload\/resumable\/([^/]+)(\/complete)?$/))) {
      const s = state.sessions.get(m[1]);
      if (!s) return send(res, 404, { error: 'Upload session not found or expired.' });
      if (m[2]) {
        if (s.buf.length !== s.size) return send(res, 409, { error: 'The file is not complete yet.', offset: s.buf.length });
        const form = await new Request('http://x/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body }).formData();
        const fields = Object.fromEntries(form.entries());
        const slug = `slug${++n}`;
        const f = { slug, name: s.name, size: s.size, bytes: s.buf, sha256: sha(s.buf), polls: 0, uploadId: fields.upload_id, fields };
        state.files.set(slug, f);
        return send(res, 201, { slug, storage_mode: 'secure', bg_upload: true, file: meta(f) });
      }
      if (req.method === 'GET') return send(res, 200, { id: s.id, offset: s.buf.length, size: s.size, state: 'open' });
      if (req.method === 'PUT') {
        const offset = Number(url.searchParams.get('offset'));
        state.puts.push({ offset, length: body.length });
        const fault = state.faults.shift();
        if (fault === 503) return send(res, 503, { error: 'busy' });
        if (fault === 400) return send(res, 400, { error: 'nope' });
        if (offset !== s.buf.length) return send(res, 409, { error: 'Offset mismatch.', offset: s.buf.length });
        if (fault === 'integrity' || sha(body) !== req.headers['x-chunk-sha256']) return send(res, 422, { error: 'Chunk failed its integrity check.', code: 'integrity', offset });
        s.buf = Buffer.concat([s.buf, body]);
        return send(res, 200, { offset: s.buf.length });
      }
    }
    send(res, 404, { error: 'no route' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
