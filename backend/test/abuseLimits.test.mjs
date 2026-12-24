// Codes, invites, remembered answers, Telegram reads.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { account, api, confirmed, drop, models, stop } from './helpers/app.mjs';
import { raw } from './helpers/memoryDb.mjs';
import { IDEMPOTENCY, TELEGRAM } from '../dist/limits.js';
import { startQr, waitQr } from '../dist/telegramQr.js';
import * as sync from '../dist/telegramSync.js';
after(stop);

test('one phone number gets few Telegram codes, whichever account asks', async () => {
  const send = (as, phoneNumber) => api('/auth/link-telegram/sendCode', { as, method: 'POST', json: { phoneNumber } });
  // Without Telegram settings each allowed request fails after it was counted; nothing is sent.
  for (let i = 0; i < 3; i++) assert.equal((await send(await account(), i % 2 ? '+1 555 0100' : '15550100')).status, 500);
  assert.equal((await send(await account(), '+15550100')).status, 429);
  const me = await account();
  for (let i = 0; i < 6; i++) assert.equal((await send(me, `+1555020${i}`)).status, 500);
  assert.equal((await send(me, '+15550300')).status, 429);
});
test('one address gets few invite mails a day, whoever sends them', async () => {
  const mail = [];
  for (let i = 0; i < 7; i++) {
    const owner = await account(), slug = await drop(owner);
    const r = await (await api(`/mydrops/${slug}/share`, { as: owner, method: 'PATCH', json: { invite: { emails: ['target@example.com'], message: 'hi', days: 0 } } })).json();
    assert.ok(r.people.some((p) => p.email === 'target@example.com')); // access is given either way
    mail.push(r.emailed);
  }
  assert.deepEqual(mail, [1, 1, 1, 1, 1, 0, 0]);
});
test('answers are remembered for signed-in requests only, never secrets, and not without end', async () => {
  const kept = () => raw('idempotencyrecords').length;
  const key = (k) => ({ 'idempotency-key': k });
  await api('/auth/check-email', { method: 'POST', json: { email: 'a@b.co' }, headers: key('1') });
  await api('/folders', { method: 'POST', json: { name: 'x' }, headers: key('2') });
  assert.equal(kept(), 0);
  const me = await account();
  const token = await api('/tokens', { as: await confirmed(me), method: 'POST', json: { name: 'cli', scopes: ['files:read'] }, headers: key('3') });
  assert.equal(token.status, 201);
  assert.equal(kept(), 0);
  const make = () => api('/folders', { as: me, method: 'POST', json: { name: 'Once' }, headers: key('4') });
  const one = await make(); await new Promise((r) => setTimeout(r, 20)); const two = await make();
  assert.equal(two.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(await two.json(), await one.json());
  raw('idempotencyrecords').push(...Array.from({ length: IDEMPOTENCY.perUser }, (_, i) => ({ _id: `r${i}`, who: me.id })));
  assert.equal((await api('/folders', { as: me, method: 'POST', json: { name: 'More' }, headers: key('5') })).status, 429);
  assert.equal((await make()).headers.get('idempotent-replayed'), 'true');
});
test('the upload queue is shown to admins only', async () => {
  assert.equal((await api('/auth/queue-status')).status, 403);
  assert.equal((await api('/auth/queue-status', { as: await account() })).status, 403);
  assert.equal((await api('/auth/queue-status', { as: await account({ is_admin: true }) })).status, 200);
});
test('a finished QR sign-in nobody asks about closes its connection', async (t) => {
  let destroyed = 0;
  const client = { connect: async () => {}, addEventHandler() {}, destroy: async () => { destroyed++; }, invoke: async () => ({ className: 'auth.LoginTokenSuccess', authorization: { user: { id: 1 } } }) };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { id, now } = await startQr('u1', client, { id: 1, hash: 'h' });
  assert.equal(now.state, 'signed_in');
  t.mock.timers.tick(TELEGRAM.qrKeepMs - 1);
  assert.equal(destroyed, 0);
  t.mock.timers.tick(2);
  assert.equal(destroyed, 1);
  assert.equal(await waitQr('u1', id, ''), null);
});
test('the check for deleted Telegram messages stops at its time and goes on from there', async () => {
  const me = await account();
  const slugs = Array.from({ length: 250 }, (_, i) => `m${String(i).padStart(3, '0')}`);
  await models.File.insertMany(slugs.map((slug, i) => ({ slug, name: 'n', size: 1, mimetype: 'x/y', uploader_ip: 't', storage_mode: 'secure', channel_id: 5, telegram_message_id: String(i + 1) })));
  await models.UserFile.insertMany(slugs.map((slug) => ({ slug, name: 'n', size: 1, mimetype: 'x/y', user_id: me.id, storage_mode: 'secure' })));
  let asked = 0, now = 0;
  const clock = mock.method(Date, 'now', () => now);
  const client = { invoke: async (r) => { asked += r.id.length; now += 10; return { messages: r.id.map(({ id }) => ({ id, className: id % 50 ? 'Message' : 'MessageEmpty' })) }; } };
  const progress = () => raw('tgsyncs')[0];
  const first = await sync.markMissing(client, {}, me.id, 5, undefined, 5);
  assert.deepEqual([first.more, first.missing, asked], [true, 2, 100]);
  assert.equal(progress().check_from, 'm099');
  const rest = await sync.markMissing(client, {}, me.id, 5, progress().check_from, 1000);
  clock.mock.restore();
  assert.deepEqual([rest.more, rest.missing, asked], [false, 3, 250]);
  assert.equal(progress().check_from, undefined); assert.ok(progress().checked_at);
});
