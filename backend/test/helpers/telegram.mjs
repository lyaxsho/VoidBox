/** A made-up Telegram for the real client: channels are lists of messages, nothing leaves the machine. Import it before app.mjs. */
import telegram from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { AuthKey } from 'telegram/crypto/AuthKey.js';
import bigInt from 'big-integer';

process.env.TG_API_ID = '1'; process.env.TG_API_HASH = 'made-up';
const { Api, TelegramClient } = telegram;
/** channel id → message id → message */
export const channels = new Map();
/** Channels that can't be read right now. */
export const down = new Set();
export const reads = [];

const key = new AuthKey(); await key.setKey(Buffer.alloc(256, 7));
const s = new StringSession(''); s.setDC(2, '127.0.0.1', 443); s.setAuthKey(key);
export const session = s.save();

/** Put a file into a channel. Returns { id, doc }. */
let nextDoc = 7000;
export function post(channelId, id, { bytes = Buffer.from('x'), size = bytes.length, name = 'f.bin', caption = '', doc = ++nextDoc } = {}) {
  if (!channels.has(channelId)) channels.set(channelId, new Map());
  const document = new Api.Document({ id: bigInt(doc), accessHash: bigInt.one, fileReference: Buffer.alloc(0), date: 1_790_000_000, mimeType: 'application/octet-stream', size: bigInt(size), dcId: 2, attributes: [new Api.DocumentAttributeFilename({ fileName: name })] });
  const m = new Api.Message({ id, peerId: new Api.PeerChannel({ channelId: bigInt(channelId) }), date: 1_790_000_000, message: caption, media: new Api.MessageMediaDocument({ document }) });
  m.bytes = bytes;
  channels.get(channelId).set(id, m);
  return { id, doc: String(doc) };
}
const at = (peer) => {
  const id = Number(peer.channelId);
  if (down.has(id)) throw new Error('TIMEOUT');
  return channels.get(id) ?? new Map();
};
Object.defineProperty(TelegramClient.prototype, 'connected', { get: () => true, set() {}, configurable: true });
TelegramClient.prototype.connect = async () => true;
TelegramClient.prototype.disconnect = async () => {};
TelegramClient.prototype.getInputEntity = async (p) => new Api.InputPeerChannel({ channelId: p.channelId, accessHash: bigInt.one });
TelegramClient.prototype.getMessages = async (peer, { limit = 100, minId = 0, ids }) => {
  const all = at(peer);
  return ids ? ids.map((i) => all.get(i)) : [...all.values()].filter((m) => m.id > minId).sort((a, b) => a.id - b.id).slice(0, limit);
};
TelegramClient.prototype.iterDownload = async function* ({ file }) {
  for (const c of channels.values()) for (const m of c.values()) if (m.media === file) { reads.push(m.id); yield m.bytes; }
};
TelegramClient.prototype.invoke = async (req) => {
  if (req.className === 'channels.GetMessages') { const all = at(req.channel); return { messages: req.id.map(({ id }) => all.get(id) ?? new Api.MessageEmpty({ id })) }; }
  // Like the real one: numbers that don't exist are no error.
  if (req.className === 'channels.DeleteMessages') { const all = at(req.channel); for (const id of req.id) all.delete(id); return {}; }
  throw new Error(`not made up: ${req.className}`);
};
