/**
 * The 6-digit codes people sign in with. An address nobody has signed up with gets one too, and the account
 * is made when the code is entered: until then nobody has shown that the address is theirs, and until then
 * every answer is the same for a new address and a known one.
 *
 * For an account the code is kept on its User row; for a new address in SignupCode, under the same field
 * names, so both go through the same steps below.
 */
import crypto from 'crypto';
import mongoose, { Schema } from 'mongoose';
import { sendEmailCode } from './email.js';
import { keepProof, provenNow } from './emailProof.js';
import { Budget } from './fairQueue.js';
import { JWT_SECRET } from './jwtAuth.js';
import { EMAIL_CODES } from './limits.js';
import { User, type IUser } from './models.js';

const TTL_MS = 10 * 60 * 1000;
/** Matches the client's 30 s resend timer: a second request inside it keeps the code already sent. */
const RESEND_MS = 30 * 1000;
/** Wrong guesses allowed per address per window. Sending a new code does not reset the count,
 *  so requesting fresh codes every 30 s cannot buy more guesses. */
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 60 * 60 * 1000;

interface CodeFields { email_code_hash?: string; email_code_expires_at?: Date; email_code_attempts?: number; email_code_window_at?: Date }
interface ISignupCode extends CodeFields { _id: string; expires_at: Date }
const signupCodeSchema = new Schema<ISignupCode>({
  _id: { type: String, required: true }, // the address
  email_code_hash: { type: String },
  email_code_expires_at: { type: Date },
  email_code_attempts: { type: Number, default: 0 },
  email_code_window_at: { type: Date },
  expires_at: { type: Date, required: true },
}, { _id: false });
signupCodeSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });
export const SignupCode = (mongoose.models.SignupCode as mongoose.Model<ISignupCode>) ?? mongoose.model<ISignupCode>('SignupCode', signupCodeSchema);

export const cleanEmail = (v: unknown) => (typeof v === 'string' ? v.toLowerCase().trim() : '');
export const looksLikeEmail = (email: string) => email.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+$/.test(email);

const hashCode = (email: string, code: string) => crypto.createHmac('sha256', JWT_SECRET).update(`${email}:${code}`).digest('hex');
/** The two places a code can be. */
const rowsFor = (user: IUser | null, email: string) => (user ? { rows: User as mongoose.Model<any>, _id: user._id } : { rows: SignupCode as mongoose.Model<any>, _id: email });

const perInbox = new Budget(EMAIL_CODES.perInbox.max, EMAIL_CODES.perInbox.ms);
const fromCaller = new Budget(EMAIL_CODES.perInboxAndCaller.max, EMAIL_CODES.perInboxAndCaller.ms);
const overall = new Budget(EMAIL_CODES.overall.max, EMAIL_CODES.overall.ms);
/** Counts one request for a code. How long to wait when there were too many, else 0. */
export function takeCode(email: string, caller: string): number {
  const wait = Math.max(perInbox.wait(email), fromCaller.wait(`${email} ${caller}`), overall.wait('all'));
  if (wait) return wait;
  perInbox.take(email); fromCaller.take(`${email} ${caller}`); overall.take('all');
  return 0;
}

/** Makes a fresh code (it replaces any earlier one) and mails it. */
async function issueCode(email: string): Promise<void> {
  const user = await User.findOne({ email });
  const { rows, _id } = rowsFor(user, email);
  const now = Date.now();
  const row: CodeFields | null = user ?? await SignupCode.findById(email).lean();
  if (row?.email_code_expires_at && now - (row.email_code_expires_at.getTime() - TTL_MS) < RESEND_MS) return;
  if (user) await keepProof(user._id);
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0'), hash = hashCode(email, code);
  const windowOpen = row?.email_code_window_at && now - row.email_code_window_at.getTime() < WINDOW_MS;
  await rows.updateOne({ _id }, {
    $set: {
      email_code_hash: hash,
      email_code_expires_at: new Date(now + TTL_MS),
      // Only a new window resets the wrong-guess count.
      ...(windowOpen ? {} : { email_code_attempts: 0, email_code_window_at: new Date(now) }),
      ...(!user && { expires_at: new Date(now + 24 * 60 * 60_000) }),
    },
  }, { upsert: !user });
  try { await sendEmailCode(email, code); } catch (err) {
    // Nobody has this code: without it the next request sends a new one at once.
    await rows.updateOne({ _id, email_code_hash: hash }, { $unset: { email_code_hash: 1, email_code_expires_at: 1 } });
    throw err;
  }
}
/** Answers wait for the next full step, and no longer than `most` for a slow mail service. */
const ANSWER_MS = { step: 500, most: 8000 };
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
/**
 * Sends a code; false when the mail service refused it. Every address gets a mail, with an account or without,
 * so a failure says nothing about one. The steps hide the few milliseconds by which the two differ.
 */
export async function sendCode(email: string): Promise<boolean> {
  const from = Date.now();
  const sent = await Promise.race([
    issueCode(email).then(() => true, (err) => { console.error('[email-code] not sent:', err?.message); return false; }),
    pause(ANSWER_MS.most).then(() => true),
  ]);
  await pause(ANSWER_MS.step - ((Date.now() - from) % ANSWER_MS.step));
  return sent;
}

type Checked = { error: string; status: number } | { user: IUser; isNew: boolean };
const INVALID = { status: 400, error: "That code didn't match. Check the email and try again." };

/**
 * Takes a code. A right one counts once, and proves the address: a new address gets its account now. An
 * account that never proved its address loses its password, because whoever set it may be somebody else.
 * `isNew` is true for both.
 */
export async function useCode(email: string, code: unknown): Promise<Checked> {
  const given = typeof code === 'string' ? code.trim() : '';
  if (!email || !/^\d{6}$/.test(given)) return { status: 400, error: 'Enter the 6-digit code from the email.' };
  const [user, waiting] = await Promise.all([User.findOne({ email }), SignupCode.findById(email).lean() as Promise<CodeFields | null>]);
  const { rows, _id } = rowsFor(user, email);
  const row: CodeFields | null = user ?? waiting;
  const now = Date.now();
  // Long over: as if there had been none, because the row of a new address goes away and an account's stays.
  if (!row?.email_code_hash || !row.email_code_expires_at || now - row.email_code_expires_at.getTime() > WINDOW_MS) return INVALID;
  if (row.email_code_expires_at.getTime() < now) return { status: 400, error: 'This code has expired. Send a new one.' };
  // A window older than an hour starts over (compare-and-set, so parallel requests reset it once).
  if (!row.email_code_window_at || now - row.email_code_window_at.getTime() >= WINDOW_MS) {
    await rows.updateOne({ _id, email_code_window_at: row.email_code_window_at ?? null }, { $set: { email_code_attempts: 0, email_code_window_at: new Date(now) } });
  }
  // Take a guess slot before checking, atomically: parallel requests cannot exceed the cap.
  const slot = await rows.findOneAndUpdate({ _id, email_code_attempts: { $not: { $gte: MAX_ATTEMPTS } } }, { $inc: { email_code_attempts: 1 } });
  if (!slot) return { status: 429, error: 'Too many wrong codes. Try again in an hour.' };
  const right = hashCode(email, given);
  if (row.email_code_hash.length !== right.length || !crypto.timingSafeEqual(Buffer.from(row.email_code_hash), Buffer.from(right))) return INVALID;

  if (user) {
    const isNew = !user.email_verified;
    const used = await User.updateOne({ _id, email_code_hash: right }, {
      $set: provenNow(),
      $unset: { email_code_hash: 1, email_code_expires_at: 1, email_code_attempts: 1, email_code_window_at: 1, email_verify_token: 1, ...(isNew && { password_hash: 1 }) },
    });
    if (!used.modifiedCount) return INVALID;
    return { user: (await User.findById(_id))!, isNew };
  }
  if (!await SignupCode.findOneAndDelete({ _id: email, email_code_hash: right })) return INVALID;
  try {
    return { user: await User.create({ _id: `usr_${crypto.randomUUID()}`, email, ...provenNow(), secure_upload_enabled: false, first_name: email.split('@')[0] }), isNew: true };
  } catch (err: any) {
    const made = err?.code === 11000 ? await User.findOne({ email }) : null; // made in the same moment
    if (!made) throw err;
    return { user: made, isNew: false };
  }
}
