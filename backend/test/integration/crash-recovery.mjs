// Runs inside the disposable network created by replicas.sh. Never loads host credentials.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import AdmZip from 'adm-zip';
import { User } from '../../dist/models.js';
import { ShareLink } from '../../dist/shareLinkModel.js';
import { signToken, buildJwtPayload } from '../../dist/jwtAuth.js';

const call = (host, path, options = {}) => fetch(`http://${host}/api${path}`, {
  signal: AbortSignal.timeout(20000), ...options,
});
await mongoose.connect('mongodb://db:27017/voidbox_test');
try {
  const user = await User.create({ _id: 'crash-fixture', email: 'crash@example.invalid', email_verified: true,
    email_proven_at: new Date(), first_name: 'Crash fixture' });
  const headers = { authorization: 'Bearer ' + signToken(buildJwtPayload(user)) };
  const bytes = randomBytes(32768);
  const body = new FormData();
  body.append('access', 'restricted');
  body.append('file', new Blob([bytes]), 'crash-fixture.bin');
  const uploaded = await call('a:4000', '/upload', { method: 'POST', body, headers });
  assert.equal(uploaded.status, 201);
  const { slug } = await uploaded.json();

  for (const [kind, point] of [['file', 'debit'], ['file', 'published'], ['zip', 'debit'], ['zip', 'zip-published']]) {
    const created = await call('a:4000', kind === 'zip' ? '/links' : `/mydrops/${slug}/links`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ max_downloads: 1, ...(kind === 'zip' && { slugs: [slug], include: [slug] }) }),
    });
    assert.equal(created.status, 201);
    const { token } = await created.json();
    const reader = { 'user-agent': `crash-reader-${kind}-${point}` };
    const path = `/s/${token}/${kind === 'zip' ? 'zip' : 'download'}`;
    const worker = fork(new URL('./crash-worker.mjs', import.meta.url), [], {
      env: { ...process.env, CRASH_POINT: point }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    const exited = once(worker, 'exit', { signal: AbortSignal.timeout(30000) });
    try {
      const [{ port }] = await once(worker, 'message', { signal: AbortSignal.timeout(15000) });
      await assert.rejects(call(`${hostname()}:${port}`, path, { headers: reader }));
      const [, signal] = await exited;
      assert.equal(signal, 'SIGKILL', 'fault reached its committed write boundary');
      assert.equal((await ShareLink.findOne({ token })).downloads, 1);
      // The expired reservation must be reclaimed by a different process.
      await new Promise(resolve => setTimeout(resolve, 11000));
      const retry = await call('b:4000', path, { headers: reader });
      assert.equal(retry.status, 200, await retry.clone().text());
      const received = Buffer.from(await retry.arrayBuffer());
      if (kind === 'zip') {
        const entries = new AdmZip(received).getEntries().filter(entry => !entry.isDirectory);
        assert.equal(entries.length, 1);
        assert.ok(bytes.equals(entries[0].getData()));
      } else assert.ok(bytes.equals(received));
      assert.equal((await ShareLink.findOne({ token })).downloads, 1, 'recovery must not charge again');
      assert.equal((await call('a:4000', path, { headers: { 'user-agent': 'another-reader' } })).status, 410);
      console.log(`SIGKILL ${kind} after ${point} recovered on another worker without a second debit`);
    } finally {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL');
    }
  }
} finally {
  await mongoose.disconnect();
}
