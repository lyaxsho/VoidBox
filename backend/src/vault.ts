/**
 * vault.ts — encrypted folders. The browser encrypts and decrypts; the server only ever holds
 * ciphertext, sealed names and the master key locked with the owner's passphrase.
 *
 *   GET    /vault                      {vault: null | {id, slot, rev, created_at}}
 *   POST   /vault                      {slot, verifier}  create (one per account)
 *   PUT    /vault                      {slot, verifier, rev}  new passphrase; the verifier proves it is the same master key
 *   DELETE /vault                      only while nothing encrypted is left
 *   PUT    /mydrops/:slug/enc          {head, box}  rename / repair the sealed name (head never changes)
 *   PUT    /mydrops/:slug/passphrase   {slot | null}  a second way in, for people the drop is shared with
 *   GET    /enc-thumb/:slug            sealed thumbnail bytes
 */
import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import mongoose, { Schema } from 'mongoose';
import { extractAuth } from './jwtAuth.js';
import { File, UserFile, type EncRecord, type KeySlot } from './models.js';
import { Folder } from './folders.js';
import { roleFor } from './sharing.js';

/** Marks a drop whose stored bytes are encrypted (set by the server only, with the enc record). */
export const ENC_MIME = 'application/vnd.voidbox.encrypted';
/** The neutral names encrypted drops carry, here and in Telegram. */
export const ENC_NAME = /^encrypted-[0-9a-f]{12}\.vbx$/;
export const PLAIN_IN_VAULT = {
  error: 'This folder is encrypted, so files have to be uploaded into it from the VoidBox app.', code: 'vault_folder',
};

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const b64 = (v: unknown, min: number, max: number): v is string =>
  typeof v === 'string' && v.length <= Math.ceil(max / 3) * 4 && v.length % 4 === 0 && B64.test(v) && Buffer.from(v, 'base64').length >= min && Buffer.from(v, 'base64').length <= max;

/** The app makes 64 MiB and 3 rounds. More would only hang whoever opens a file that somebody else locked. */
export function cleanSlot(v: any): KeySlot | null {
  if (!v || v.v !== 1 || !b64(v.salt, 16, 16) || !b64(v.box, 72, 72)) return null; // nonce 24 + key 32 + tag 16
  if (!Number.isInteger(v.m) || v.m < 19456 || v.m > 65536 || !Number.isInteger(v.t) || v.t < 1 || v.t > 3) return null;
  return { v: 1, salt: v.salt, m: v.m, t: v.t, box: v.box };
}
export function cleanEnc(v: any): EncRecord | null {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  if (!v || !b64(v.head, 76, 76) || !b64(v.box, 40, 32 * 1024)) return null;
  if (Buffer.from(v.head, 'base64').subarray(0, 4).toString('latin1') !== 'VBX1') return null;
  return { head: v.head, box: v.box };
}
export const cleanEncThumb = (v: unknown): string | undefined => (b64(v, 41, 256 * 1024) ? v : undefined);

interface IVault { _id: string; id: string; slot: KeySlot; verifier_hash: string; rev: number; created_at: Date; updated_at: Date }
const vaultSchema = new Schema<IVault>({
  _id: { type: String, required: true }, // the owner
  id: { type: String, required: true },
  slot: { type: Schema.Types.Mixed, required: true } as any,
  verifier_hash: { type: String, required: true },
  rev: { type: Number, default: 1 },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now },
}, { _id: false, id: false });
export const Vault = (mongoose.models.Vault as mongoose.Model<IVault>) ?? mongoose.model<IVault>('Vault', vaultSchema);

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const out = (v: IVault | null) => (v ? { id: v.id, slot: v.slot, rev: v.rev, created_at: v.created_at } : null);

const router = Router();
type Auth = NonNullable<ReturnType<typeof extractAuth>>;
const signedIn = (fn: (req: Request, res: Response, auth: Auth) => Promise<unknown>) => (req: Request, res: Response) => {
  const auth = extractAuth(req);
  if (!auth) return void res.status(401).json({ error: 'Authentication required' });
  fn(req, res, auth).catch((err) => {
    if (err?.code === 11000) return void res.status(409).json({ error: 'Your vault is already set up. Reload the page.', code: 'exists' });
    console.error('[vault]', err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'Vault request failed.' });
  });
};

router.get('/vault', signedIn(async (_req, res, auth) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ vault: out(await Vault.findById(auth.id).lean() as IVault | null) });
}));

router.post('/vault', signedIn(async (req, res, auth) => {
  const slot = cleanSlot(req.body?.slot);
  if (!slot || !b64(req.body?.verifier, 32, 32)) return res.status(400).json({ error: 'Bad vault data.' });
  const v = await Vault.create({ _id: auth.id, id: crypto.randomUUID(), slot, verifier_hash: sha(req.body.verifier) });
  res.status(201).json({ vault: out(v.toObject() as IVault) });
}));

router.put('/vault', signedIn(async (req, res, auth) => {
  const slot = cleanSlot(req.body?.slot);
  if (!slot || !b64(req.body?.verifier, 32, 32)) return res.status(400).json({ error: 'Bad vault data.' });
  const cur = await Vault.findById(auth.id).lean() as IVault | null;
  if (!cur) return res.status(404).json({ error: 'No vault yet.', code: 'no_vault' });
  // Someone with only the login must not be able to replace the key and lock the owner out for good.
  if (sha(req.body.verifier) !== cur.verifier_hash) return res.status(403).json({ error: 'This key belongs to a different vault.', code: 'wrong_vault' });
  const v = await Vault.findOneAndUpdate({ _id: auth.id, rev: Number(req.body.rev), verifier_hash: cur.verifier_hash }, { $set: { slot, updated_at: new Date() }, $inc: { rev: 1 } }, { new: true }).lean() as IVault | null;
  if (!v) return res.status(409).json({ error: 'The passphrase was changed on another device. Reload the page and try again.', code: 'conflict' });
  res.json({ vault: out(v) });
}));

router.delete('/vault', signedIn(async (_req, res, auth) => {
  // Trash counts: those files can still come back.
  const [drops, folders] = await Promise.all([UserFile.countDocuments({ user_id: auth.id, mimetype: ENC_MIME }), Folder.countDocuments({ user_id: auth.id, encrypted: true })]);
  if (drops || folders) return res.status(409).json({ error: 'Delete your encrypted folders and files first, also from Trash.', code: 'not_empty', drops, folders });
  await Vault.deleteOne({ _id: auth.id });
  res.status(204).end();
}));

router.put('/mydrops/:slug/enc', signedIn(async (req, res, auth) => {
  const enc = cleanEnc(req.body);
  if (!enc) return res.status(400).json({ error: 'Bad encrypted data.' });
  const r = await UserFile.updateOne({ slug: req.params.slug, user_id: auth.id, mimetype: ENC_MIME, $or: [{ 'enc.head': enc.head }, { enc: { $exists: false } }] }, { $set: { enc } });
  if (!r.matchedCount) return res.status(404).json({ error: 'File not found' });
  res.json({ ok: true });
}));

router.put('/mydrops/:slug/passphrase', signedIn(async (req, res, auth) => {
  const slot = req.body?.slot === null ? null : cleanSlot(req.body?.slot);
  if (req.body?.slot !== null && !slot) return res.status(400).json({ error: 'Bad passphrase data.' });
  const r = await UserFile.updateOne({ slug: req.params.slug, user_id: auth.id, mimetype: ENC_MIME }, slot ? { $set: { enc_slot: slot } } : { $unset: { enc_slot: 1 } });
  if (!r.matchedCount) return res.status(404).json({ error: 'File not found' });
  res.json({ has_passphrase: !!slot });
}));

router.get('/enc-thumb/:slug', async (req, res) => {
  try {
    const [row, file] = await Promise.all([UserFile.findOne({ slug: req.params.slug }, { enc_thumb: 1 }).lean(), File.findOne({ slug: req.params.slug }).lean()]);
    if (!row?.enc_thumb || !file || !await roleFor(file as any, extractAuth(req))) return res.status(404).end();
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.end(Buffer.from(row.enc_thumb, 'base64'));
  } catch { res.status(500).end(); }
});

export default router;
