// Linking Telegram, by code and by QR, goes on with the login that asked: signing out later ends all of it.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TelegramClient } from 'telegram';
process.env.TG_API_ID = '1';
process.env.TG_API_HASH = 'test';
const { account, api, stop } = await import('./helpers/app.mjs');
after(stop);

/** The Telegram account that signs in next. No connection is made. */
let telegramId = 7000;
mock.method(TelegramClient.prototype, 'connect', async () => true);
mock.method(TelegramClient.prototype, 'disconnect', async () => {});
mock.method(TelegramClient.prototype, 'destroy', async () => {});
mock.method(TelegramClient.prototype, 'downloadProfilePhoto', async () => undefined);
mock.method(TelegramClient.prototype, 'sendCode', async () => ({ phoneCodeHash: 'hash' }));
mock.method(TelegramClient.prototype, 'invoke', async (request) => {
  const user = { id: telegramId };
  if (request.className === 'auth.SendCode') return { className: 'auth.SentCode', phoneCodeHash: 'hash' };
  if (request.className === 'auth.SignIn') return { user };
  if (request.className === 'auth.ExportLoginToken') return { className: 'auth.LoginTokenSuccess', authorization: { user } };
  throw new Error(`not in this test: ${request.className}`);
});

const post = (path, as, json) => api(path, { as, method: 'POST', json });
const status = async (as) => (await api('/auth/me', { as })).status;

async function byCode(as) {
  const phoneNumber = `+1415555${telegramId}`;
  const sent = await (await post('/auth/link-telegram/sendCode', as, { phoneNumber })).json();
  const r = await post('/auth/link-telegram/verify', as, { phoneNumber, phoneCode: '12345', phoneCodeHash: 'hash', tempToken: sent.tempToken });
  assert.equal(r.status, 200);
  return r.json();
}
async function byQr(as) {
  const { startQr } = await import('../dist/telegramQr.js');
  const { StringSession } = await import('telegram/sessions/index.js');
  // Started here: the route only hands out a code that nobody scanned yet.
  const { id } = await startQr(as.id, new TelegramClient(new StringSession(''), 1, 'test', {}), { id: 1, hash: 'test' });
  assert.equal((await (await post('/auth/link-telegram/qr/wait', as, { id, url: '' })).json()).state, 'linking');
  const linked = await (await post('/auth/link-telegram/qr/wait', as, { id, url: '' })).json();
  assert.equal(linked.state, 'linked');
  return linked;
}

for (const [name, link] of [['a code', byCode], ['a QR code', byQr]]) {
  test(`after linking with ${name}, signing out ends the login from before too`, async () => {
    telegramId++;
    const before = await account(), other = await account();
    const linked = await link(before);
    assert.equal(linked.user.telegram_id, telegramId);
    assert.equal(await status(linked), 200);
    assert.equal(await status(before), 200);
    assert.equal((await post('/auth/sign-out', linked)).status, 204);
    assert.equal(await status(linked), 401);
    assert.equal(await status(before), 401);
    assert.equal(await status(other), 200);
  });
}
