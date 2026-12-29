import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { configureProxy } from '../dist/proxy.js';
import { INTERNAL_READ_KEY } from '../dist/internalRead.js';

// Exercise the real app without the helper's simulated proxy.
process.env.TRUSTED_PROXY_IPS = 'none';
const { account, api, multipart, server, stop } = await import('./helpers/app.mjs');
const { raw } = await import('./helpers/memoryDb.mjs');
after(stop);
const forwarded = ip => ({ 'x-forwarded-for': ip });

test('direct uploads record the peer, and forwarded addresses share the same anonymous limit', async () => {
  const upload = await api('/upload', {
    as: await account(), method: 'POST', headers: forwarded('192.0.2.1'), body: multipart({}, { name: 'a.txt' }),
  });
  assert.equal(upload.status, 201);
  const { slug } = await upload.json();
  assert.equal(raw('files').find(f => f.slug === slug).uploader_ip, server.address().address);
  const remaining = async ip => {
    const r = await api('/limits', { headers: forwarded(ip) });
    assert.equal(r.status, 200);
    assert.ok(r.headers.has('ratelimit-remaining'));
    return Number(r.headers.get('ratelimit-remaining'));
  };
  const first = await remaining('192.0.2.1');
  assert.equal(await remaining('192.0.2.2'), first - 1);
});

test('only explicit IPs and CIDRs are accepted as proxies', () => {
  for (const value of ['true', '1', '*', 'loopback', 'localhost', '127.0.0.1,', '10.0.0.1/33', '::/0', '::1/129', '::1/64/1']) {
    assert.throws(() => configureProxy(express(), value), /TRUSTED_PROXY_IPS/);
  }
});

async function probe(t, proxies) {
  const app = express();
  configureProxy(app, proxies);
  app.use((req, res) => res.json({ ip: req.ip, protocol: req.protocol }));
  const listener = app.listen(0, '127.0.0.1');
  t.after(() => listener.close());
  await once(listener, 'listening');
  return (headers, path = '/', method = 'GET') =>
    fetch(`http://127.0.0.1:${listener.address().port}${path}`, { headers, method });
}

test('without a list, a proxy next to the server names the visitor, and only the last hop counts', async t => {
  const get = await probe(t);
  const ip = async (value) => (await (await get(forwarded(value))).json()).ip;
  assert.equal(await ip('192.0.2.1'), '192.0.2.1');
  assert.equal(await ip('6.6.6.6, 192.0.2.1'), '192.0.2.1', 'what the visitor claims is not believed');
  assert.equal(await ip('192.0.2.1, 10.0.0.5'), '10.0.0.5', 'one step back and no more');
  assert.equal((await (await get({})).json()).ip, '127.0.0.1');
  const app = express(); configureProxy(app);
  const trusted = app.get('trust proxy fn');
  assert.deepEqual(['127.0.0.1', '::1', '172.18.0.2', '10.1.2.3', '192.168.1.4', '192.0.2.9', '2001:db8::1'].map((a) => trusted(a, 0)), [true, true, true, true, true, false, false]);
});
test('"none" ignores all Express forwarding headers', async t => {
  const get = await probe(t, 'none');
  const r = await get({ ...forwarded('192.0.2.1'), 'x-forwarded-proto': 'https' });
  assert.deepEqual(await r.json(), { ip: '127.0.0.1', protocol: 'http' });
});

test('only listed proxies are trusted when resolving a chain', async t => {
  const get = await probe(t, '127.0.0.1, 2001:db8::/48');
  const r = await get(forwarded('192.0.2.1, 192.0.2.2, 2001:db8::1'));
  assert.equal((await r.json()).ip, '192.0.2.2');
  assert.equal((await get(forwarded('invalid'))).status, 400);
  assert.equal((await (await get({})).json()).ip, '127.0.0.1');
});

test('proxy-only mode admits direct loopback solely for authenticated internal downloads', async t => {
  const get = await probe(t, '192.0.2.0/24');
  const path = '/api/download/sample';
  const headers = forwarded('192.0.2.1');
  assert.equal((await get(headers)).status, 403);
  assert.equal((await get(headers, path)).status, 403);
  const internal = { ...headers, 'x-vb-internal': INTERNAL_READ_KEY };
  assert.equal((await get(internal)).status, 403);
  assert.equal((await get(internal, path, 'POST')).status, 403);
  assert.equal((await (await get(internal, path)).json()).ip, '127.0.0.1');
});
