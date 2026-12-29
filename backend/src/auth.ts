import { Router, type RequestHandler, type Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { ConnectionTCPObfuscated } from 'telegram/network/connection/index.js';
import { computeCheck } from 'telegram/Password.js';
import { User, type IUser } from './models.js';
import {
  JWT_SECRET,
  TEMP_TOKEN_SECRET,
  buildJwtPayload,
  newLogin,
  sameLogin,
  type JwtPayload,
  signToken,
  extractAuth,
  userResponse,
} from './jwtAuth.js';
import { openDriveChannel, withChannelLock } from './channelRecovery.js';
import { resumeSecurePushes } from './telegramPush.js';
import { cancelQr, finishQr, startQr, waitQr } from './telegramQr.js';
import { canEmail, sendPasswordResetEmail } from './email.js';
import { cleanEmail, looksLikeEmail, sendCode, takeCode, useCode } from './emailCodes.js';
import { LOCAL_DEV } from './mode.js';
import { requireAdmin } from './admin.js';
import { standardUploadQueue } from './uploadQueue.js';
import { Budget, takeBudgets } from './budget.js';
import { CONFIRM, TELEGRAM } from './limits.js';
import { provenNow } from './emailProof.js';
import { confirmLogin, endSession, forgetLogins } from './sessions.js';
import { markResetTokens } from './apiTokens.js';

const router = Router();

const TG_API_ID = parseInt(process.env.TG_API_ID || '0', 10);
const TG_API_HASH = process.env.TG_API_HASH || '';
/** Only local development can switch it off. */
const REQUIRE_EMAIL_VERIFICATION = !(LOCAL_DEV && process.env.REQUIRE_EMAIL_VERIFICATION === 'false');
if (!canEmail) console.warn('WARNING: RESEND_API_KEY is not set — sign-up, sign-in codes and password resets will not work');

if (!TG_API_ID || !TG_API_HASH) {
  console.warn('WARNING: TG_API_ID or TG_API_HASH not set — Secure Upload / Telegram link will not work');
}

function createTelegramClient(sessionStr: string = ''): TelegramClient {
  const session = new StringSession(sessionStr);
  const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
    connectionRetries: 3,
    connection: ConnectionTCPObfuscated,
  });
  client.setLogLevel('none' as any);
  return client;
}

/** A new login, for the account as it was when it proved itself: a password changed since then ends it at
 *  once. With `from`, the login that asked goes on. */
async function issueTokenForUser(user: IUser, session?: string, from?: JwtPayload) {
  const login = from ? sameLogin(from) : newLogin(user);
  let fresh = await User.findById(user._id);
  if (!fresh) throw new Error('User not found');

  let freshChanged = false;
  if (fresh.telegram_id && fresh.telegram_session && !fresh.channel_id) {
    try {
      const client = createTelegramClient(fresh.telegram_session);
      await client.connect();
      const { channelId } = await withChannelLock(String(fresh._id), () => openDriveChannel(client));
      await client.disconnect();
      fresh.channel_id = channelId;
      freshChanged = true;
    } catch (healErr) {
      console.error('[token-heal] Failed to heal channel_id:', healErr);
    }
  }

  if (fresh.channel_id && (!fresh.channel_ids || !fresh.channel_ids.includes(fresh.channel_id))) {
    fresh.channel_ids = fresh.channel_ids || [];
    fresh.channel_ids.push(fresh.channel_id);
    freshChanged = true;
  }

  if (freshChanged) {
    await User.updateOne(
      { _id: fresh._id },
      { $set: { channel_id: fresh.channel_id, channel_ids: fresh.channel_ids } }
    );
    fresh = (await User.findById(fresh._id))!;
  }

  const { sv: _now, ...account } = buildJwtPayload(fresh, session);
  const payload = { ...account, ...login };
  return {
    token: signToken(payload),
    user: userResponse(fresh, login, { channel_id: payload.channel_id }),
  };
}

// ——— Email auth (local MongoDB, no Supabase) ———

/** Tokens in emailed links are stored only like this: a copy of the database holds no working link. */
const hashLinkToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * At start: removes link tokens stored as plain text by earlier versions. A password link that is still
 * good for a few minutes keeps working. Safe to run again.
 */
export async function expireOldLinks(): Promise<number> {
  const now = new Date();
  for (const u of await User.find({ password_reset_token: { $exists: true }, password_reset_expires_at: { $gt: now } }).lean()) {
    await User.updateOne({ _id: u._id, password_reset_token: u.password_reset_token }, { $set: { password_reset_hash: hashLinkToken(u.password_reset_token!) }, $unset: { password_reset_token: 1 } });
  }
  const r = await User.updateMany(
    { $or: [{ password_reset_token: { $exists: true } }, { magic_link_token: { $exists: true } }, { email_verify_token: { $exists: true } }] },
    { $unset: { password_reset_token: 1, magic_link_token: 1, magic_link_expires_at: 1, email_verify_token: 1 } },
  );
  return r.modifiedCount;
}
const NO_EMAIL = { error: "This server can't send email right now. Please try again later.", code: 'email_unavailable' };
/** Answers every address the same way when this server has no way to send mail. */
const needsEmail: RequestHandler = (_req, res, next) => {
  if (canEmail) return next();
  res.status(503).json(NO_EMAIL);
};

/** Checked against when an address has no password, so that a wrong password takes the same time everywhere. */
const NO_PASSWORD = bcrypt.hashSync(crypto.randomUUID(), 12);

/** Mails a code to whatever address was typed. The same answer for every one of them. */
const askForCode: RequestHandler = async (req, res) => {
  const email = cleanEmail(req.body?.email);
  if (!looksLikeEmail(email)) return void res.status(400).json({ error: 'Enter a full email address.' });
  const wait = await takeCode(email, req.ip || '').catch(() => null);
  if (wait === null) return void res.status(503).json(NO_EMAIL);
  if (wait) return void tooManyCodes(res, wait);
  if (!await sendCode(email)) return void res.status(503).json(NO_EMAIL);
  // 201 and `verify` are what a page from before expects from /signup.
  res.status(req.path === '/signup' ? 201 : 200).json({ message: 'A 6-digit code is on its way.', verify: 'code' });
};
function tooManyCodes(res: Response, wait: number) {
  const minutes = Math.ceil(wait / 60_000);
  res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
  res.status(429).json({ error: `Too many codes for now. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, code: 'too_many_codes' });
}

// Pages from before asked here which form to show. The form for a known address works for a new one too: its
// "Email me a sign-in code" makes the account.
router.post('/check-email', (req, res) => {
  if (!cleanEmail(req.body?.email)) return res.status(400).json({ error: 'Email required' });
  res.json({ exists: true });
});

// The name is kept for older clients.
router.post('/magic-link/request', needsEmail, askForCode);
router.post('/resend-verification', needsEmail, askForCode);

// Signing up is asking for a code: the account is made when it is entered. Name and password come after that,
// in /finish-signup, from whoever reads the address. Only local development can make an account right here.
router.post('/signup', async (req, res, next) => {
  if (REQUIRE_EMAIL_VERIFICATION) return needsEmail(req, res, () => askForCode(req, res, next));
  try {
    const { password, firstName, lastName } = req.body;
    const email = cleanEmail(req.body.email);
    if (!email || String(password ?? '').length < 8) return res.status(400).json({ error: 'Email and a password of at least 8 characters are required' });
    if (await User.exists({ email })) return res.status(409).json({ error: 'An account with this email already exists' });
    const user = await User.create({
      _id: `usr_${crypto.randomUUID()}`, email, password_hash: await bcrypt.hash(String(password), 12), ...provenNow(),
      secure_upload_enabled: false, first_name: firstName || email.split('@')[0], last_name: lastName || undefined,
    });
    const { token, user: u } = await issueTokenForUser(user);
    res.status(201).json({ token, user: u });
  } catch (err) {
    console.error('signup error:', err);
    res.status(500).json({ error: 'Signup failed' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await User.findOne({ email: cleanEmail(email) });
    const ok = await bcrypt.compare(String(password), user?.password_hash || NO_PASSWORD);
    if (!ok || !user?.password_hash) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (REQUIRE_EMAIL_VERIFICATION && !user.email_verified) {
      return res.status(403).json({ error: 'Please verify your email before signing in' });
    }

    // Re-embed the stored Telegram session so secure upload works after re-login
    const { token, user: u } = await issueTokenForUser(user, user.telegram_session);
    res.json({ token, user: u });
  } catch (err) {
    console.error('login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Exchange an emailed code for a session. Proves email ownership. `new_account`: ask for a name next.
router.post('/email-code/verify', async (req, res) => {
  try {
    const got = await useCode(cleanEmail(req.body?.email), req.body?.code);
    if ('error' in got) return res.status(got.status).json({ error: got.error });
    const { token, user: u } = await issueTokenForUser(got.user, got.user.telegram_session);
    res.json({ token, user: u, new_account: got.isNew });
  } catch (err) {
    console.error('email-code/verify error:', err);
    res.status(500).json({ error: 'Code check failed' });
  }
});

/** How long after its code a new account can get its first password without a mail. */
const FIRST_PASSWORD_MS = 15 * 60 * 1000;

// POST /auth/finish-signup {firstName, lastName?, password?} — the last step for a new account.
router.post('/finish-signup', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const firstName = String(req.body?.firstName ?? '').trim().slice(0, 80), lastName = String(req.body?.lastName ?? '').trim().slice(0, 80);
    const password = req.body?.password ? String(req.body.password) : '';
    if (!firstName) return res.status(400).json({ error: 'First name is required' });
    if (password && password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    if (password) {
      const password_hash = await bcrypt.hash(password, 12);
      // Only a first password, and only fresh from the code: any other goes through the mailed link.
      const set = await User.updateOne(
        { _id: auth.id, password_hash: { $exists: false }, email_proven_at: { $gt: new Date(Date.now() - FIRST_PASSWORD_MS) } },
        { $set: { password_hash } });
      if (!set.modifiedCount) return res.status(409).json({ error: 'The password can’t be set here any more. Leave it empty, then use Account, Password.', code: 'password_link_needed' });
    }
    await User.updateOne({ _id: auth.id }, { $set: { first_name: firstName, ...(lastName && { last_name: lastName }) } });
    const user = await User.findById(auth.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const { token, user: u } = await issueTokenForUser(user, user.telegram_session, auth);
    res.json({ token, user: u });
  } catch (err) {
    console.error('finish-signup error:', err);
    res.status(500).json({ error: 'Could not save that. Try again.' });
  }
});

// ——— "Confirm it's you", for somebody already signed in ———

const passwordTries = new Budget('confirm-password', CONFIRM.passwordTries.max, CONFIRM.passwordTries.ms);

// POST /auth/confirm/code — mails a code to the account's own address.
router.post('/confirm/code', needsEmail, async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const user = await User.findById(auth.id).select('email').lean();
    if (!user?.email) return res.status(400).json({ error: 'This account has no email address.' });
    const wait = await takeCode(user.email, req.ip || '');
    if (wait) return tooManyCodes(res, wait);
    if (!await sendCode(user.email)) return res.status(503).json(NO_EMAIL);
    res.json({ message: 'A 6-digit code is on its way.' });
  } catch (err) {
    console.error('confirm/code error:', err);
    res.status(500).json({ error: 'Could not send the code. Try again.' });
  }
});

// POST /auth/confirm {password} or {code} — this login may do what needs it for a while. A code also proves the address.
router.post('/confirm', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });
    const user = await User.findById(auth.id);
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    if (req.body?.code !== undefined) {
      const got = await useCode(user.email ?? '', req.body.code);
      if ('error' in got) return res.status(got.status === 400 ? 422 : got.status).json({ error: got.error, code: 'wrong_code' });
    } else {
      if (await passwordTries.take(auth.id)) return res.status(429).json({ error: 'Too many tries. Use a code, or wait 15 minutes.', code: 'too_many_tries' });
      const ok = await bcrypt.compare(String(req.body?.password ?? ''), user.password_hash || NO_PASSWORD);
      if (!ok || !user.password_hash) return res.status(422).json({ error: 'That isn’t your password. Try again, or get a code.', code: 'wrong_password' });
      await passwordTries.forget(auth.id);
    }
    res.json({ confirmed_until: new Date(await confirmLogin(auth)) });
  } catch (err) {
    console.error('confirm error:', err);
    res.status(500).json({ error: 'Could not check that. Try again.' });
  }
});

// Links from before codes replaced them. None are made any more, and the ones still in old mails
// no longer sign anybody in (expireOldLinks clears what was stored for them).
router.get(['/magic-link/verify', '/verify-email'], (_req, res) => {
  res.status(400).json({ error: 'This link has expired. Sign in with your email and we will send you a code.' });
});

// ——— Secure Upload preference ———

router.patch('/secure-upload', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { enabled } = req.body;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be a boolean' });
    }

    const user = await User.findById(auth.id);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (enabled && (!user.telegram_id || !user.channel_id)) {
      return res.status(400).json({
        error: 'Link your Telegram account to enable Secure Upload',
        code: 'telegram_link_required',
      });
    }

    await User.updateOne({ _id: user._id }, { secure_upload_enabled: enabled });
    const updated = await User.findById(user._id);
    if (!updated) {
      return res.status(404).json({ error: 'User not found' });
    }
    // Prefer session from current JWT; fall back to persisted session in DB
    const sessionToUse = auth.session || updated.telegram_session;
    const { token, user: u } = await issueTokenForUser(updated, sessionToUse, auth);
    res.json({
      secure_upload_enabled: enabled,
      user: u,
      token,
    });
  } catch (err) {
    console.error('secure-upload patch error:', err);
    res.status(500).json({ error: 'Failed to update preference' });
  }
});

// ——— Link Telegram (for Secure Upload) ———

class LinkRefused extends Error {}

/** A client that just signed in to Telegram: make that account the linked one of the login that asked, which goes on. Closes the client. */
async function finishLink(client: TelegramClient, userAuth: any, auth: JwtPayload) {
  const userId = auth.id;
  try {
    const telegramId =
      typeof userAuth.id === 'bigint' ? Number(userAuth.id) : Number(userAuth.id);

    const other = await User.findOne({ telegram_id: telegramId, _id: { $ne: userId } });
    if (other) {
      await client.invoke(new Api.auth.LogOut()).catch(() => {}); // don't leave a login nobody uses
      throw new LinkRefused('This Telegram account is already linked elsewhere');
    }

    let channelId: number | undefined;
    const existing = await User.findById(userId);
    channelId = existing?.channel_id;

    // The saved channel may be gone, or belong to another Telegram account than the one just linked.
    // On a network or flood error it stays as it is; the next upload checks it again.
    const savedId = channelId;
    try {
      const ch = await withChannelLock(userId, () => openDriveChannel(client, savedId));
      channelId = ch.channelId;
      console.log(`[link-telegram] VoidBox Drive channel ${ch.how}: ${channelId}`);
    } catch (channelErr) {
      console.error('Failed to resolve or create VoidBox Drive channel:', channelErr);
    }

    const sessionStr = (client.session as StringSession).save();

    // Download profile photo via gramjs (most reliable — works for all accounts)
    let photoDataUrl: string | undefined;
    try {
      const photoBuffer = await client.downloadProfilePhoto(userAuth) as Buffer | null | undefined;
      if (photoBuffer && photoBuffer.length > 0) {
        photoDataUrl = `data:image/jpeg;base64,${photoBuffer.toString('base64')}`;
      }
    } catch (photoErr) {
      console.warn('[telegram-link] profile photo download failed:', photoErr);
    }

    const userUpdateFields: Record<string, any> = {
      telegram_id: telegramId,
      channel_id: channelId,
      telegram_session: sessionStr,  // Persist session so re-login still enables secure upload
    };
    if (userAuth.username) userUpdateFields.username = userAuth.username;
    if (photoDataUrl) userUpdateFields.photo_url = photoDataUrl;

    const updateQuery: Record<string, any> = {
      $set: userUpdateFields,
    };
    if (channelId) {
      updateQuery.$addToSet = { channel_ids: { $each: [savedId, channelId].filter(Boolean) } };
    }

    await User.updateOne(
      { _id: userId },
      updateQuery
    );

    const user = await User.findById(userId);
    const linked = await issueTokenForUser(user!, sessionStr, auth);
    // Uploads that were waiting for this go on without being sent again.
    if (user!.secure_push_pause) resumeSecurePushes(userId).catch((err) => console.error('[link-telegram] resume failed:', err?.message));
    return linked;
  } finally {
    await client.destroy().catch(() => {});
  }
}

const codesToNumber = new Budget('telegram-number', TELEGRAM.codesPerNumber.max, TELEGRAM.codesPerNumber.ms);
const codesByAccount = new Budget('telegram-account', TELEGRAM.codesPerAccount.max, TELEGRAM.codesPerAccount.ms);

router.post('/link-telegram/sendCode', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { phoneNumber } = req.body;
    if (!phoneNumber) {
      return res.status(400).json({ error: 'Phone number is required' });
    }

    // A code rings somebody's phone. Whoever asks, and from wherever: only a few per number and per account.
    const number = String(phoneNumber).replace(/\D/g, '');
    if (number.length < 6 || number.length > 16) return res.status(400).json({ error: 'Invalid phone number format' });
    const wait = await takeBudgets([[codesToNumber, number], [codesByAccount, auth.id]]);
    if (wait) {
      res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
      return res.status(429).json({ error: `Too many codes were sent. Try again in ${wait > 90 * 60_000 ? `${Math.ceil(wait / 3_600_000)} hours` : `${Math.ceil(wait / 60_000)} minutes`}, or scan the QR code.` });
    }

    const client = createTelegramClient();
    await client.connect();

    const result = (await client.invoke(
      new Api.auth.SendCode({
        phoneNumber,
        apiId: TG_API_ID,
        apiHash: TG_API_HASH,
        settings: new Api.CodeSettings({
          allowFlashcall: true,
          currentNumber: true,
          allowAppHash: true,
        }),
      })
    )) as any;

    const sessionStr = (client.session as StringSession).save();
    const tempToken = jwt.sign(
      { session: sessionStr, linkUserId: auth.id },
      TEMP_TOKEN_SECRET,
      { expiresIn: '10m' }
    );

    await client.disconnect();

    res.json({
      phoneCodeHash: result.phoneCodeHash,
      timeout: result.timeout || 60,
      tempToken,
    });
  } catch (err: any) {
    console.error('link sendCode error:', err);
    if (err.errorMessage === 'PHONE_NUMBER_INVALID') {
      return res.status(400).json({ error: 'Invalid phone number format' });
    }
    res.status(500).json({ error: err.errorMessage || 'Failed to send code' });
  }
});

router.post('/link-telegram/verify', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { phoneNumber, phoneCode, phoneCodeHash, password, tempToken } = req.body;
    if (!tempToken) {
      return res.status(400).json({ error: 'Missing tempToken' });
    }

    let decoded: { session: string; linkUserId: string };
    try {
      decoded = jwt.verify(tempToken, TEMP_TOKEN_SECRET) as { session: string; linkUserId: string };
    } catch {
      return res.status(401).json({ error: 'Expired or invalid temp token' });
    }

    if (decoded.linkUserId !== auth.id) {
      return res.status(403).json({ error: 'Token does not match current user' });
    }

    const client = createTelegramClient(decoded.session);
    await client.connect();

    let userAuth: any;

    if (password) {
      const passwordData = await client.invoke(new Api.account.GetPassword());
      const srp = await computeCheck(passwordData, password);
      const signIn = await client.invoke(new Api.auth.CheckPassword({ password: srp }));
      userAuth = (signIn as any).user;
    } else {
      if (!phoneNumber || !phoneCode || !phoneCodeHash) {
        return res.status(400).json({ error: 'phoneNumber, phoneCode, and phoneCodeHash are required' });
      }
      try {
        const signIn = await client.invoke(
          new Api.auth.SignIn({ phoneNumber, phoneCode, phoneCodeHash })
        );
        userAuth = (signIn as any).user;
      } catch (err: any) {
        if (err.errorMessage === 'SESSION_PASSWORD_NEEDED') {
          const sessionStr = (client.session as StringSession).save();
          const twoFAToken = jwt.sign(
            { session: sessionStr, linkUserId: auth.id },
            TEMP_TOKEN_SECRET,
            { expiresIn: '10m' }
          );
          await client.disconnect();
          return res.json({ requiresPassword: true, tempToken: twoFAToken });
        }
        if (err.errorMessage === 'PHONE_CODE_INVALID') {
          await client.disconnect();
          return res.status(400).json({ error: 'Invalid verification code' });
        }
        throw err;
      }
    }

    if (!userAuth) {
      await client.disconnect();
      return res.status(400).json({ error: 'Telegram verification failed' });
    }

    res.json(await finishLink(client, userAuth, auth));
  } catch (err: any) {
    if (err instanceof LinkRefused) return res.status(409).json({ error: err.message });
    console.error('link verify error:', err);
    if (err.errorMessage === 'PASSWORD_HASH_INVALID') return res.status(400).json({ error: "That password didn't match. Check it and try again." });
    res.status(500).json({ error: err.errorMessage || 'Failed to link Telegram' });
  }
});

// ——— Link Telegram by QR code (telegramQr.ts). An account with a password goes on in /link-telegram/verify. ———

const linkTempToken = (session: string, linkUserId: string) => jwt.sign({ session, linkUserId }, TEMP_TOKEN_SECRET, { expiresIn: '10m' });
/** Links in progress and their answers: a repeated question (lost answer) gets the same one. */
const qrLinks = new Map<string, ReturnType<typeof finishLink>>();

router.post('/link-telegram/qr', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  try {
    const { id, now } = await startQr(auth.id, createTelegramClient(), { id: TG_API_ID, hash: TG_API_HASH });
    if (now.state !== 'waiting') { cancelQr(auth.id, id); throw new Error(now.state); }
    res.json({ id, url: now.url });
  } catch (err: any) {
    console.error('link qr error:', err?.message);
    res.status(502).json({ error: "Couldn't get a code from Telegram. Try again, or use your phone number." });
  }
});

/** Long poll: { id, url } (the code on screen) → what changed, or the same state after 20 s. */
router.post('/link-telegram/qr/wait', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  const id = String(req.body?.id ?? '');
  const key = `${auth.id}:${id}`;
  try {
    if (!qrLinks.has(key)) {
      const now = await waitQr(auth.id, id, String(req.body?.url ?? ''));
      if (!now) { if (!qrLinks.has(key)) return res.json({ state: 'expired' }); }
      else if (now.state === 'waiting') return res.json(now);
      else if (now.state === 'failed') { cancelQr(auth.id, id); return res.json(now); }
      else if (now.state === 'password') return res.json({ state: 'password', tempToken: linkTempToken(now.session, auth.id) });
      else if (!qrLinks.has(key)) {
        finishQr(auth.id, id);
        const link = finishLink(now.client, now.user, auth);
        link.catch(() => {}); // reported to the next question
        qrLinks.set(key, link);
        setTimeout(() => qrLinks.delete(key), 2 * 60_000).unref();
        return res.json({ state: 'linking' }); // scanned: the app says so and asks once more
      }
    }
    res.json({ state: 'linked', ...(await qrLinks.get(key)!) });
  } catch (err: any) {
    if (err instanceof LinkRefused) return res.json({ state: 'failed', error: err.message });
    console.error('link qr wait error:', err);
    res.json({ state: 'failed', error: 'Failed to link Telegram. Get a new code and try again.' });
  }
});

router.delete('/link-telegram/qr/:id', (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(401).json({ error: 'Authentication required' });
  cancelQr(auth.id, req.params.id);
  res.status(204).end();
});

router.post('/sendCode', (_req, res) => {
  res.status(400).json({
    error: 'Sign in with email first, then enable Secure Upload to link Telegram',
  });
});

// POST /auth/sign-out — ends this login on the server. Fine to repeat.
router.post('/sign-out', async (req, res) => {
  const auth = extractAuth(req);
  if (!auth) return res.status(204).end();
  try {
    await endSession(auth);
    res.status(204).end();
  } catch (err) {
    console.error('sign-out error:', err);
    res.status(500).json({ error: 'Could not sign out on the server.' });
  }
});

// GET /auth/me
router.get('/me', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) {
      return res.status(401).json({ error: 'No token provided' });
    }

    let user = await User.findById(auth.id);
    if (!user || user.deleted_at) {
      return res.status(401).json({ error: 'User not found' });
    }

    let userChanged = false;
    if (user.telegram_id && user.telegram_session && !user.channel_id) {
      try {
        const client = createTelegramClient(user.telegram_session);
        await client.connect();
        const { channelId } = await withChannelLock(String(user._id), () => openDriveChannel(client));
        await client.disconnect();
        user.channel_id = channelId;
        userChanged = true;
      } catch (healErr) {
        console.error('[me-heal] Failed to heal channel_id:', healErr);
      }
    }

    if (user.channel_id && (!user.channel_ids || !user.channel_ids.includes(user.channel_id))) {
      user.channel_ids = user.channel_ids || [];
      user.channel_ids.push(user.channel_id);
      userChanged = true;
    }

    if (userChanged) {
      await User.updateOne(
        { _id: user._id },
        { $set: { channel_id: user.channel_id, channel_ids: user.channel_ids } }
      );
      user = (await User.findById(user._id))!;
    }

    // Tokens issued before 2026-12-10 carried the Telegram session. Swap them for a clean one.
    if (auth.session) {
      const { token, user: u } = await issueTokenForUser(user, user.telegram_session, auth);
      console.log(`[me] replaced legacy token that embedded the Telegram session for ${auth.id}`);
      return res.json({ user: u, token });
    }

    // ── Lazy profile photo refresh ─────────────────────────────────────────
    const needsPhotoRefresh =
      user.telegram_session &&
      user.telegram_id &&
      (!user.photo_url || user.photo_url.startsWith('https://t.me'));

    if (needsPhotoRefresh) {
      try {
        const client = createTelegramClient(user.telegram_session!);
        await client.connect();
        const photoBuffer = await client.downloadProfilePhoto('me') as Buffer | null | undefined;
        await client.disconnect();
        if (photoBuffer && photoBuffer.length > 0) {
          const photoDataUrl = `data:image/jpeg;base64,${photoBuffer.toString('base64')}`;
          await User.updateOne({ _id: auth.id }, { photo_url: photoDataUrl });
          user = (await User.findById(auth.id))!;
          console.log(`[me] profile photo refreshed for ${auth.id}`);
        }
      } catch (photoErr) {
        console.warn('[me] lazy photo refresh failed:', photoErr);
      }
    }

    res.json({
      user: userResponse(user, sameLogin(auth)),
    });
  } catch (err) {
    console.error('Auth me error:', err);
    res.status(401).json({ error: 'Invalid token' });
  }
});

// DELETE /auth/link-telegram — unlink Telegram account
router.delete('/link-telegram', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });

    await User.updateOne(
      { _id: auth.id },
      {
        $unset: { telegram_id: 1, telegram_session: 1, channel_id: 1, username: 1, photo_url: 1 },
        $set: { secure_upload_enabled: false },
      }
    );

    const updated = await User.findById(auth.id);
    if (!updated) return res.status(404).json({ error: 'User not found' });

    const { token, user: u } = await issueTokenForUser(updated, undefined, auth);
    res.json({ token, user: u });
  } catch (err) {
    console.error('unlink-telegram error:', err);
    res.status(500).json({ error: 'Failed to unlink Telegram' });
  }
});

// PATCH /auth/change-name — change user name
router.patch('/change-name', async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });

    const { firstName, lastName } = req.body;
    if (!firstName || !firstName.trim()) {
      return res.status(400).json({ error: 'First name is required' });
    }

    const user = await User.findById(auth.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const updateFields: any = {
      first_name: firstName.trim()
    };
    if (lastName !== undefined) {
      updateFields.last_name = String(lastName).trim();
    }

    await User.updateOne(
      { _id: auth.id },
      { $set: updateFields }
    );

    const updated = await User.findById(auth.id);
    const { token, user: u } = await issueTokenForUser(updated!, auth.session, auth);
    res.json({ success: true, token, user: u });
  } catch (err) {
    console.error('change-name error:', err);
    res.status(500).json({ error: 'Failed to update name' });
  }
});

// POST /auth/request-password-change — send link to verify password change
router.post('/request-password-change', needsEmail, async (req, res) => {
  try {
    const auth = extractAuth(req);
    if (!auth) return res.status(401).json({ error: 'Authentication required' });

    const user = await User.findById(auth.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.email) return res.status(400).json({ error: 'User has no email associated' });

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 min TTL

    await User.updateOne(
      { _id: user._id },
      { $set: { password_reset_hash: hashLinkToken(token), password_reset_expires_at: expiresAt }, $unset: { password_reset_token: 1 } }
    );

    try {
      await sendPasswordResetEmail(user.email, token);
      res.json({ success: true, message: 'Verification link sent to your email.' });
    } catch (emailErr) {
      console.error('Failed to send password reset email for user ID:', user._id, 'expiresAt:', expiresAt, emailErr);
      try {
        await User.updateOne(
          { _id: user._id },
          { $unset: { password_reset_hash: 1, password_reset_expires_at: 1 } }
        );
      } catch (rollbackErr) {
        console.error('Failed to rollback password reset token:', rollbackErr);
      }
      res.status(500).json({ error: 'Failed to send password verification email' });
    }
  } catch (err) {
    console.error('request-password-change error:', err);
    res.status(500).json({ error: 'Failed to send password verification email' });
  }
});

// POST /auth/reset-password — public reset password route (used by verification link)
router.post('/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body;
    if (typeof token !== 'string' || !token || !password) {
      return res.status(400).json({ error: 'Token and password are required' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long' });
    }

    const hash = hashLinkToken(token);
    const user = await User.findOne({ password_reset_hash: hash });
    if (!user) {
      return res.status(400).json({ error: 'Invalid or expired password reset link.' });
    }

    const expired = () => res.status(400).json({ error: 'This link has expired. Request a new password change.' });
    if (!user.password_reset_expires_at || user.password_reset_expires_at.getTime() < Date.now()) return expired();

    const password_hash = await bcrypt.hash(String(password), 12);
    // Only for the link that is still there: of two requests with the same link, one wins.
    const { modifiedCount } = await User.updateOne(
      { _id: user._id, password_reset_hash: hash, password_reset_expires_at: { $gt: new Date() } },
      {
        $set: { password_hash, ...provenNow() }, // the link came by email
        // Whoever was signed in before is signed out, everywhere, in the same step.
        $inc: { token_version: 1 },
        $unset: { password_reset_hash: 1, password_reset_token: 1, password_reset_expires_at: 1, email_code_hash: 1, email_code_expires_at: 1 }
      }
    );
    if (!modifiedCount) return expired();
    forgetLogins(user._id);
    try { await markResetTokens(user._id, user.token_version ?? 0); } catch {
      console.warn('reset-password: could not record API token revocation timestamps');
    }

    res.json({ success: true, message: 'Password updated successfully. You can now log in.' });
  } catch (err) {
    console.error('reset-password error:', err);
    res.status(500).json({ error: 'Failed to update password' });
  }
});

// GET /auth/queue-status — standard upload queue depth
router.get('/queue-status', requireAdmin, (_req, res) => { res.json(standardUploadQueue.getStats()); });

export default router;
