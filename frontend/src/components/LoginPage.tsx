import { useEffect, useRef, useState, type FormEvent } from 'react';
import CodeForm from './CodeForm';
import { CloseButton, FieldError, ModalPanel, focusSoon, useIsDark } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import WaitingFiles, { type Waiting } from './WaitingFiles';
import { Eye, EyeOff, Lock, Mail } from './icons';

interface LoginPageProps {
  onSignIn: (email: string, password: string) => Promise<{ error: { message: string } | null }>;
  onRequestCode: (email: string) => Promise<{ message?: string; error?: string }>;
  onVerifyCode: (email: string, code: string) => Promise<{ error: { message: string } | null; isNew?: boolean }>;
  onFinish: (firstName: string, lastName: string, password: string) => Promise<{ error: { message: string } | null }>;
  onClose?: () => void;
  /** Files dropped on the Upload page before signing in. */
  waiting?: Waiting;
}

/** Every address goes the same way: a code by email, or the password, offered before any code is sent. A name is asked only once the code was right. */
type Step = 'email' | 'code' | 'password' | 'name';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function scorePassword(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string; hint: string } {
  if (!pw) return { score: 0, label: '', hint: '' };
  let score = 0;
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((re) => re.test(pw)).length;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (variety >= 2) score++;
  if (variety >= 3) score++;
  if (/^[a-zA-Z]+$/.test(pw) && pw.length < 12) score = Math.min(score, 1);
  if (/^(password|qwerty|12345|admin|letmein)/i.test(pw)) score = 0;
  if (pw.length < 8) return { score: Math.min(score, 1) as 0 | 1, label: 'Weak', hint: 'At least 8 characters.' };
  const presets = [
    { label: 'Weak', hint: 'Add length and variety.' },
    { label: 'Weak', hint: 'Mix letters, numbers and symbols.' },
    { label: 'Fair', hint: 'Make it 12+ characters or add symbols.' },
    { label: 'Strong', hint: 'Looks good.' },
    { label: 'Excellent', hint: 'Looks good.' },
  ];
  const s = Math.min(4, score) as 0 | 1 | 2 | 3 | 4;
  return { score: s, ...presets[s] };
}

const LoginPage: React.FC<LoginPageProps> = ({ onSignIn, onRequestCode, onVerifyCode, onFinish, onClose, waiting }) => {
  const dark = useIsDark();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState<'' | 'signin' | 'finish' | 'send'>('');
  const [error, setError] = useState('');
  const passwordRef = useRef<HTMLInputElement>(null);
  const firstNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(closeTimer.current), []);
  // Focus the step's first field once it has mounted and is visible (see focusSoon).
  useEffect(() => {
    if (step === 'code') return;
    return focusSoon(() => (step === 'email' ? emailRef.current : step === 'password' ? passwordRef.current : firstNameRef.current));
  }, [step]);

  const trimmedEmail = email.trim();
  const emailValid = EMAIL_RE.test(trimmedEmail);
  const emailError = emailTouched && trimmedEmail && !emailValid ? 'Enter a full email address, like name@example.com.' : '';
  const busy = loading !== '';
  const strength = scorePassword(password);

  const goTo = (next: Step) => { setStep(next); setError(''); setPassword(''); setShowPassword(false); };

  /** Mails a code and goes to its step. */
  const sendCode = async () => {
    if (busy) return;
    setLoading('send');
    setError('');
    const result = await onRequestCode(trimmedEmail);
    setLoading('');
    if (result.error) setError(result.error); else goTo('code');
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setEmailTouched(true);
    if (!emailValid) return;
    setEmail(trimmedEmail);
    await sendCode();
  };

  /** Password instead of a code: nothing is mailed. */
  const usePassword = () => {
    setEmailTouched(true);
    if (!emailValid) { if (!trimmedEmail) setError('Enter your email first.'); emailRef.current?.focus(); return; }
    setEmail(trimmedEmail);
    goTo('password');
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setLoading('signin');
    setError('');
    const { error: err } = await onSignIn(trimmedEmail, password);
    setLoading('');
    if (!err) { onClose?.(); return; }
    setError(/invalid email or password/i.test(err.message) ? 'That email and password don’t match. New to VoidBox? Get a sign-in code below to create your account.'
      : /verify your email/i.test(err.message) ? 'Confirm your email first: get a sign-in code.' : err.message);
  };

  const submitCode = async (code: string) => {
    const { error: err, isNew } = await onVerifyCode(trimmedEmail, code);
    if (err) return err.message;
    if (isNew) goTo('name');
    else closeTimer.current = setTimeout(() => onClose?.(), 650);
  };

  const handleFinish = async (e: FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || (password && password.length < 8) || busy) return;
    setLoading('finish');
    setError('');
    const { error: err } = await onFinish(firstName.trim(), lastName.trim(), password);
    setLoading('');
    if (err) setError(err.message); else onClose?.();
  };

  const emailChip = (
    <div className="vbm-chip">
      <Mail size={15} />
      <span title={trimmedEmail}>{trimmedEmail}</span>
      <button type="button" className="vbm-text" onClick={() => goTo('email')}>Change</button>
    </div>
  );

  const passwordField = (autoComplete: 'current-password' | 'new-password', invalid: boolean, describedBy?: string) => (
    <div className="vbm-field" data-invalid={invalid} data-busy={busy}>
      <Lock size={16} />
      <input
        id={`vbm-${autoComplete}`}
        ref={autoComplete === 'current-password' ? passwordRef : undefined}
        type={showPassword ? 'text' : 'password'}
        name="password"
        autoComplete={autoComplete}
        value={password}
        readOnly={busy}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }}
        placeholder={autoComplete === 'new-password' ? 'Or keep using codes' : 'Your password'}
        required={autoComplete === 'current-password'}
      />
      <button type="button" className="vbm-eye" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>
        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );

  const head = (title: string, sub?: string) => (
    <div className="flex flex-col items-center text-center mb-[22px]">
      <img src={dark ? '/darkpro.png' : '/lightpro.png'} alt="VoidBox" width={56} height={56} className="size-14 object-contain" />
      <h1 className="vbm-h mt-1.5">{title}</h1>
      {sub && <p className="vbm-sub mt-1.5">{sub}</p>}
    </div>
  );

  const spinner = <span className="vbm-spin" aria-hidden="true" />;

  return (
    <ModalPanel className="vbm">
      {onClose && <CloseButton onClick={onClose} />}

      {step === 'email' && (
        <form onSubmit={handleEmailSubmit} noValidate>
          {head('Welcome to VoidBox', 'Sign in or create an account with your email.')}
          {waiting && <WaitingFiles waiting={waiting} className="mb-[18px]" />}
          <div className="vbm-stack">
            <div>
              <label className="vbm-label" htmlFor="vbm-email">Email</label>
              <div className="vbm-field" data-invalid={!!emailError} data-busy={busy}>
                <Mail size={16} />
                <input
                  id="vbm-email"
                  ref={emailRef}
                  type="email"
                  name="email"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={email}
                  readOnly={busy}
                  aria-invalid={!!emailError}
                  aria-describedby={emailError || error ? 'vbm-email-err' : undefined}
                  onChange={(e) => { setEmail(e.target.value); if (error) setError(''); }}
                  onBlur={() => setEmailTouched(true)}
                  placeholder="you@example.com"
                />
              </div>
              {(emailError || error) && <FieldError id="vbm-email-err">{emailError || error}</FieldError>}
            </div>
            <PrimaryAction type="submit" className="vbm-primary" disabled={!trimmedEmail || busy}>
              {loading === 'send' ? <>{spinner}Sending code…</> : 'Continue'}
            </PrimaryAction>
            <p className="vbm-sub text-center">Have a password? <button type="button" className="vbm-text vbm-link !px-1" disabled={busy} onClick={usePassword}>Sign in</button></p>
          </div>
          <p className="vbm-legal">By continuing you agree to the <a href="/policies">Terms</a> and <a href="/policies">Privacy Policy</a>.</p>
        </form>
      )}

      {step === 'code' && (<>
        <div className="flex flex-col items-center text-center mb-[22px]">
          <span className="vbm-mark"><Mail size={22} /></span>
          <h1 className="vbm-h mt-2.5">Check your email</h1>
          <p className="vbm-sub mt-1.5 [overflow-wrap:anywhere]">We sent a 6-digit code to <b>{trimmedEmail}</b></p>
        </div>
        <CodeForm submit="Continue" done="Signed in" onSubmit={submitCode} onResend={async () => (await onRequestCode(trimmedEmail)).error}
          back={<button type="button" className="vbm-text" onClick={() => goTo('password')}>Use my password</button>} />
      </>)}

      {step === 'password' && (
        <form onSubmit={handleSignIn}>
          {head('Enter your password')}
          <div className="vbm-stack">
            {emailChip}
            <input type="hidden" name="email" value={trimmedEmail} autoComplete="username" />
            <div>
              <label className="vbm-label" htmlFor="vbm-current-password">Password</label>
              {passwordField('current-password', !!error, error ? 'vbm-signin-err' : undefined)}
              {error && <FieldError id="vbm-signin-err">{error}</FieldError>}
            </div>
            <PrimaryAction type="submit" className="vbm-primary" disabled={!password || busy}>
              {loading === 'signin' ? <>{spinner}Signing in…</> : 'Sign in'}
            </PrimaryAction>
            <div className="vbm-or">or</div>
            <button type="button" className="vbm-btn full" disabled={busy} onClick={() => void sendCode()}>
              {loading === 'send' ? <>{spinner}Sending code…</> : <><Mail size={16} />New here? Email me a sign-in code</>}
            </button>
          </div>
        </form>
      )}

      {step === 'name' && (
        <form onSubmit={handleFinish}>
          {head('One last thing', 'Your email is confirmed. What should we call you?')}
          <div className="vbm-stack">
            <input type="hidden" name="email" value={trimmedEmail} autoComplete="username" />
            <div className="vbm-two">
              <div>
                <label className="vbm-label" htmlFor="vbm-first">First name</label>
                <div className="vbm-field" data-busy={busy}>
                  <input id="vbm-first" ref={firstNameRef} name="given-name" autoComplete="given-name" value={firstName} readOnly={busy}
                    onChange={(e) => setFirstName(e.target.value)} required />
                </div>
              </div>
              <div>
                <label className="vbm-label" htmlFor="vbm-last">Last name <span className="vbm-faint">(optional)</span></label>
                <div className="vbm-field" data-busy={busy}>
                  <input id="vbm-last" name="family-name" autoComplete="family-name" value={lastName} readOnly={busy}
                    onChange={(e) => setLastName(e.target.value)} />
                </div>
              </div>
            </div>
            <div>
              <label className="vbm-label" htmlFor="vbm-new-password">Password <span className="vbm-faint">(optional)</span></label>
              {passwordField('new-password', false, 'vbm-strength')}
              {password && (
                <div id="vbm-strength" aria-live="polite">
                  <div className="flex gap-1 mt-2.5" aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <i key={i} className="vbm-meter" data-on={i < Math.max(1, strength.score)} />
                    ))}
                  </div>
                  <div className="vbm-meta mt-[7px]"><span>{strength.label}</span><span className="vbm-faint">{strength.hint}</span></div>
                </div>
              )}
            </div>
            {error && <FieldError>{error}</FieldError>}
            <PrimaryAction type="submit" className="vbm-primary" disabled={(!!password && password.length < 8) || !firstName.trim() || busy}>
              {loading === 'finish' ? <>{spinner}Saving…</> : 'Open my vault'}
            </PrimaryAction>
          </div>
        </form>
      )}
    </ModalPanel>
  );
};

export default LoginPage;
