// Which Telegram errors mean "the storage channel is gone", and how a replacement channel is chosen.
// The Telegram client is the only fake: it answers with real GramJS classes and errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import telegram from 'telegram';
import { RPCMessageToError } from 'telegram/errors/index.js';
import bigInt from 'big-integer';
import { classifyUploadError } from '../dist/uploadIntegrity.js';
import { openDriveChannel, pauseReason } from '../dist/channelRecovery.js';

const { Api } = telegram;
const rpc = (errorMessage, errorCode = 400) => RPCMessageToError({ errorMessage, errorCode }, { className: 'test' });
const channel = (id, title = 'VoidBox Drive', extra = {}) =>
  new Api.Channel({ id: bigInt(id), accessHash: bigInt(id * 7), title, broadcast: true, creator: true, photo: new Api.ChatPhotoEmpty(), date: 0, ...extra });

/** `direct`: what GetChannels answers (a chat, or an error to throw). `dialogs`: chats the account is in. */
function fakeClient({ direct, dialogs = [], dialogsError, createError }) {
  const calls = { created: 0 };
  return {
    calls,
    async invoke(req) {
      if (req.className === 'channels.GetChannels') {
        if (direct instanceof Error) throw direct;
        return { chats: direct ? [direct] : [] };
      }
      if (req.className === 'channels.CreateChannel') {
        if (createError) throw createError;
        calls.created++;
        return { chats: [channel(999)] };
      }
      throw new Error(`unexpected ${req.className}`);
    },
    async getDialogs() {
      if (dialogsError) throw dialogsError;
      return dialogs.map((entity) => ({ entity, title: entity.title }));
    },
  };
}

test('a missing channel is its own kind, apart from a dead session and missing rights', () => {
  const k = (m, code) => classifyUploadError(rpc(m, code)).kind;
  assert.equal(k('CHANNEL_INVALID'), 'channel_missing');
  assert.equal(k('CHANNEL_PRIVATE'), 'channel_missing');
  assert.equal(k('AUTH_KEY_UNREGISTERED', 401), 'auth');
  assert.equal(k('SESSION_REVOKED', 401), 'auth');
  assert.equal(k('CHAT_WRITE_FORBIDDEN', 403), 'auth');
  assert.equal(k('CHAT_ADMIN_REQUIRED'), 'auth');
  assert.equal(classifyUploadError(rpc('CHANNEL_INVALID')).retryable, false);
});

test('GramJS flood errors (errorMessage "FLOOD") are rate limits', () => {
  assert.equal(classifyUploadError(rpc('FLOOD_WAIT_300', 420)).kind, 'rate_limit');
  assert.equal(classifyUploadError(new Error('FLOOD')).kind, 'rate_limit'); // as posted by the upload worker
});

test('saved channel still opens: kept, nothing created', async () => {
  const c = fakeClient({ direct: channel(5) });
  assert.deepEqual(await openDriveChannel(c, 5), { channelId: 5, accessHash: '35', how: 'kept' });
  assert.equal(c.calls.created, 0);
});

test('lookup refuses the id but the account is in the channel: kept, with its access hash', async () => {
  const c = fakeClient({ direct: rpc('CHANNEL_INVALID'), dialogs: [channel(8), channel(5, 'Renamed by the user')] });
  assert.deepEqual(await openDriveChannel(c, 5), { channelId: 5, accessHash: '35', how: 'kept' });
});

test('saved channel gone, another VoidBox Drive exists: reused', async () => {
  const c = fakeClient({ direct: rpc('CHANNEL_PRIVATE'), dialogs: [channel(7, 'Holiday'), channel(8)] });
  assert.deepEqual(await openDriveChannel(c, 5), { channelId: 8, accessHash: '56', how: 'found' });
  assert.equal(c.calls.created, 0);
});

test('saved channel gone and no other: one is created', async () => {
  for (const direct of [rpc('CHANNEL_INVALID'), undefined, new Api.ChannelForbidden({ id: bigInt(5), accessHash: bigInt(1), title: 'VoidBox Drive' }), channel(5, 'VoidBox Drive', { left: true })]) {
    const c = fakeClient({ direct });
    assert.deepEqual(await openDriveChannel(c, 5), { channelId: 999, accessHash: '6993', how: 'created' });
    assert.equal(c.calls.created, 1);
  }
});

test("someone else's channel called VoidBox Drive is never used", async () => {
  const c = fakeClient({ direct: rpc('CHANNEL_INVALID'), dialogs: [channel(8, 'VoidBox Drive', { creator: false }), channel(9, 'VoidBox Drive', { left: true })] });
  assert.equal((await openDriveChannel(c, 5)).how, 'created');
});

test('saved channel opens but this account cannot post there: not kept', async () => {
  const c = fakeClient({ direct: channel(5, 'VoidBox Drive', { creator: false }) });
  assert.equal((await openDriveChannel(c, 5)).how, 'created');
});

test('network, flood and auth errors never create a channel', async () => {
  const bad = [rpc('FLOOD_WAIT_300', 420), rpc('AUTH_KEY_UNREGISTERED', 401), Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }), new Error('TIMEOUT')];
  for (const e of bad) {
    const probe = fakeClient({ direct: e });
    await assert.rejects(openDriveChannel(probe, 5), e);
    const list = fakeClient({ direct: rpc('CHANNEL_INVALID'), dialogsError: e });
    await assert.rejects(openDriveChannel(list, 5), e);
    assert.equal(probe.calls.created + list.calls.created, 0);
  }
});

test('pauseReason: what the user must fix, and what is retried by itself', () => {
  assert.deepEqual(pauseReason(rpc('AUTH_KEY_UNREGISTERED', 401)), { kind: 'auth' });
  assert.deepEqual(pauseReason(rpc('SESSION_PASSWORD_NEEDED', 401)), { kind: 'auth' });
  assert.deepEqual(pauseReason(rpc('CHANNELS_TOO_MUCH')), { kind: 'channel_missing' });
  assert.deepEqual(pauseReason(rpc('USER_RESTRICTED', 403)), { kind: 'channel_missing' });
  assert.deepEqual(pauseReason(rpc('FLOOD_WAIT_900', 420)), { kind: 'rate_limit', retryMs: 900_000 });
  assert.deepEqual(pauseReason(new Error('TIMEOUT')), { kind: 'network', retryMs: 300_000 });
  assert.deepEqual(pauseReason(new Error('something odd')), { kind: 'unknown', retryMs: 300_000 });
});
