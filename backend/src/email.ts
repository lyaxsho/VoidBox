import { Resend } from 'resend';
import { LOCAL_DEV } from './mode.js';

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM = process.env.EMAIL_FROM || 'VoidBox <noreply@voidbox.app>';
const APP_URL = (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');

/** Whether a mail can go out. In local development without a key it is printed to the log instead. */
export const canEmail = Boolean(resend) || LOCAL_DEV;

type Mail = { from: string; to: string; subject: string; html: string; replyTo?: string };
/** `instead` is what the log says in local development. Codes and links never reach a server's log. */
async function send(mail: Mail, instead: string) {
  if (!resend) {
    if (!LOCAL_DEV) throw new Error('RESEND_API_KEY is not set, so no email can be sent');
    console.log(`[email] RESEND_API_KEY not set — ${instead}`);
    return;
  }
  const { error } = await resend.emails.send(mail);
  if (error) throw new Error(`Resend: ${error.name}: ${error.message}`);
}

export async function sendEmailCode(to: string, code: string, purpose: 'verify' | 'signin'): Promise<void> {
  await send({
    from: FROM,
    to,
    subject: purpose === 'verify' ? `${code} is your VoidBox verification code` : `${code} is your VoidBox sign-in code`,
    html: codeEmailHtml(code, to, purpose),
  }, `${purpose} code for ${to}: ${code}`);
}

function codeEmailHtml(code: string, email: string, purpose: 'verify' | 'signin'): string {
  const heading = purpose === 'verify' ? 'Confirm your email' : 'Sign in to VoidBox';
  const lead = purpose === 'verify'
    ? `Enter this code in VoidBox to verify <strong class="em-email" style="color:#222222;">${email}</strong> and activate your account.`
    : `Enter this code in VoidBox to sign in as <strong class="em-email" style="color:#222222;">${email}</strong>.`;
  return verifyEmailHtml('', email)
    .replace('Verify your email — VoidBox', `${heading} — VoidBox`)
    .replace('Confirm your email', heading)
    .replace(/Click the button below to verify[\s\S]*?This link expires in&nbsp;24&nbsp;hours\./, `${lead} It expires in&nbsp;10&nbsp;minutes.`)
    .replace(/<!-- CTA button -->[\s\S]*?<\/a>\s*<!-- Divider -->[\s\S]*?\/>\s*<!-- Fallback link -->[\s\S]*?<\/a>/,
      `<p class="code" style="margin:0;font-family:'SFMono-Regular',Consolas,monospace;font-size:34px;font-weight:600;letter-spacing:10px;color:#111111;">${code}</p>`)
    .replace("If you didn't create a VoidBox account, you can safely ignore this email.",
      "If you didn't ask for this code, you can safely ignore this email. Never share it.")
    .replace('.btn        {', '.code       { color: #ffffff !important; }\n      .btn        {');
}

function verifyEmailHtml(link: string, email: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Verify your email — VoidBox</title>
  <style>
    /* ── Dark mode overrides ── */
    @media (prefers-color-scheme: dark) {
      .bg-root    { background-color: #0a0a0a !important; }
      .brand      { color: #ffffff !important; }
      .card       { background-color: #111111 !important; border-color: #222222 !important; }
      .heading    { color: #ffffff !important; }
      .body-text  { color: #888888 !important; }
      .em-email   { color: #cccccc !important; }
      .btn        { background-color: #ffffff !important; color: #000000 !important; }
      .divider    { border-color: #222222 !important; }
      .link-label { color: #555555 !important; }
      .link-url   { color: #666666 !important; }
      .footer     { color: #444444 !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;">
  <table width="100%" cellpadding="0" cellspacing="0" class="bg-root"
         style="background:#f2f2f2;padding:48px 16px;font-family:'Inter',Arial,sans-serif;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">

          <!-- Brand -->
          <tr>
            <td style="padding-bottom:28px;text-align:center;">
              <span class="brand"
                    style="font-family:'Georgia','Times New Roman',serif;font-size:26px;
                           font-weight:400;color:#0a0a0a;letter-spacing:-0.5px;">
                VoidBox
              </span>
            </td>
          </tr>

          <!-- Card -->
          <tr>
            <td class="card"
                style="background:#ffffff;border:1px solid #e2e2e2;border-radius:16px;
                       padding:40px 40px 36px;">

              <!-- Heading -->
              <p class="heading"
                 style="margin:0 0 12px;font-size:22px;font-weight:600;color:#111111;
                        font-family:'Georgia','Times New Roman',serif;line-height:1.3;">
                Confirm your email
              </p>

              <!-- Body -->
              <p class="body-text"
                 style="margin:0 0 30px;font-size:14px;color:#666666;line-height:1.75;">
                Click the button below to verify
                <strong class="em-email" style="color:#222222;">${email}</strong>
                and activate your VoidBox account.
                This link expires in&nbsp;24&nbsp;hours.
              </p>

              <!-- CTA button -->
              <a href="${link}" class="btn"
                 style="display:inline-block;background:#0a0a0a;color:#ffffff;
                        font-size:14px;font-weight:700;text-decoration:none;
                        padding:14px 36px;border-radius:12px;letter-spacing:-0.1px;">
                Verify email &rarr;
              </a>

              <!-- Divider -->
              <hr class="divider"
                  style="margin:32px 0 24px;border:none;border-top:1px solid #ebebeb;" />

              <!-- Fallback link -->
              <p class="link-label"
                 style="margin:0 0 6px;font-size:11px;color:#aaaaaa;letter-spacing:0.3px;
                        text-transform:uppercase;">
                Or copy this link
              </p>
              <a href="${link}" class="link-url"
                 style="font-size:12px;color:#999999;word-break:break-all;
                        text-decoration:underline;line-height:1.6;">
                ${link}
              </a>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding-top:24px;text-align:center;">
              <p class="footer"
                 style="margin:0;font-size:11px;color:#b0b0b0;line-height:1.7;">
                If you didn't create a VoidBox account, you can safely ignore this email.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<void> {
  const link = `${APP_URL}/change-password?token=${token}`;

  await send({
    from: FROM,
    to,
    subject: 'Reset your VoidBox password',
    html: passwordResetEmailHtml(link, to),
  }, `password reset link for ${to}: ${link}`);
}

function passwordResetEmailHtml(link: string, email: string): string {
  const emailRegex = email.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
  return verifyEmailHtml(link, email)
    .replace('Confirm your email', 'Reset your password')
    .replace('Verify your email — VoidBox', 'Reset your password — VoidBox')
    .replace(/Verify email &rarr;|Verify email/g, 'Reset password &rarr;')
    .replace(
      new RegExp(`Click the button below to verify\\s*<strong class="em-email" style="color:#222222;">${emailRegex}</strong>\\s*and activate your VoidBox account\\.`, 'i'),
      () => `Click the button below to reset the password for <strong class="em-email" style="color:#222222;">${email}</strong>.`
    )
    .replace('This link expires in&nbsp;24&nbsp;hours.', 'This link expires in&nbsp;15&nbsp;minutes.')
    .replace(/Verify email/g, 'Reset password')
    .replace("If you didn't create a VoidBox account, you can safely ignore this email.", "If you didn't request a password reset, you can safely ignore this email.");
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Someone shared a drop with this email. Without a VoidBox account they are invited to sign up. */
export async function sendShareInvite(to: string, opts: { fromName: string; fromEmail: string; fileName: string; slug: string; hasAccount?: boolean; message?: string; until?: Date | null }): Promise<void> {
  const link = `${APP_URL}/file/${encodeURIComponent(opts.slug)}`;
  const from = opts.fromName && opts.fromName !== opts.fromEmail ? `${opts.fromName} (${opts.fromEmail})` : opts.fromEmail;
  const who = escapeHtml(from);
  const name = escapeHtml(opts.fileName);
  const html = verifyEmailHtml(link, to)
    .replace('Verify your email — VoidBox', 'A file was shared with you — VoidBox')
    .replace('Confirm your email', () => `${escapeHtml(opts.fromName || opts.fromEmail)} shared a file with you`)
    // A function, so a "$" in someone's text is only a "$".
    .replace(/Click the button below to verify[\s\S]*?This link expires in&nbsp;24&nbsp;hours\./, () =>
      `<strong class="em-email" style="color:#222222;">${who}</strong> shared <strong class="em-email" style="color:#222222;">${name}</strong> with you on VoidBox. ` +
      (opts.message ? `<br><br>&ldquo;${escapeHtml(opts.message).replace(/\r?\n/g, '<br>')}&rdquo;<br><br>` : '') +
      `${opts.hasAccount ? 'Sign in as' : 'Create a free account with'} <strong class="em-email" style="color:#222222;">${escapeHtml(to)}</strong> to open it.` +
      (opts.until ? ` Your access ends on ${opts.until.toUTCString().slice(5, 16)}.` : '') + '<br><br>' +
      `VoidBox is a private vault for files and notes: big uploads, previews for almost any file, expiring links, and sharing you control.`)
    .replace(/Verify email &rarr;/, 'Open the file &rarr;')
    .replace("If you didn't create a VoidBox account, you can safely ignore this email.",
      "You got this because someone shared a file with this address. If you don't know them, you can ignore this email.");
  await send({
    from: FROM,
    to,
    replyTo: opts.fromEmail,
    subject: `${opts.fromName || opts.fromEmail} shared "${opts.fileName.slice(0, 80)}" with you on VoidBox`,
    html,
  }, `share invite for ${to} from ${opts.fromEmail}: ${link}`);
}
