import { useEffect, useRef, useState, type FormEvent } from 'react';
import CodeSlots, { type CodeSlotsStatus } from './approved/CodeSlots/CodeSlots';
import { CloseButton, FieldError, ModalPanel, codeSlotColors, focusSoon, formatCountdown, useCountdown, useIsDark } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { ArrowLeft, Eye, EyeOff, Lock, Mail, AlertTriangle } from './icons';

interface LoginPageProps {
  onSignIn: (email: string, password: string) => Promise<{ error: { message: string } | null }>;
  onSignUp: (
    email: string,
    password: string,
    firstName?: string,
    lastName?: string
  ) => Promise<{ error: { message: string } | null; data?: { message?: string; token?: string; verify?: string } }>;
  onCheckEmail: (email: string) => Promise<{ exists: boolean } | { error: string }>;
  onResendVerification: (email: string) => Promise<{ message?: string; error?: string }>;
  onRequestMagicLink?: (email: string) => Promise<{ message?: string; error?: string }>;
  onVerifyEmailCode?: (email: string, code: string) => Promise<{ error: { message: string } | null }>;
  onClose?: () => void;
}

type Step = 'email' | 'signin' | 'signup' | 'code';
type CodeMode = 'verify' | 'signin';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;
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

/** Code slot size that fits six slots on narrow phones (mockup: 48 px, shrinks below ~370 px). */
function useSlotSize() {
  const read = () => Math.max(38, Math.min(48, Math.floor((window.innerWidth - 40 - 8 * (CODE_LENGTH - 1)) / CODE_LENGTH)));
  const [size, setSize] = useState(read);
  useEffect(() => {
    const onResize = () => setSize(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

const LoginPage: React.FC<LoginPageProps> = ({
  onSignIn, onSignUp, onCheckEmail, onResendVerification, onRequestMagicLink, onVerifyEmailCode, onClose,
}) => {
  const dark = useIsDark();
  const slotSize = useSlotSize();
  const [step, setStep] = useState<Step>('email');
  const [codeMode, setCodeMode] = useState<CodeMode>('verify');
  const [email, setEmail] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState<'' | 'email' | 'signin' | 'signup' | 'send' | 'code'>('');
  const [error, setError] = useState('');
  const [unverified, setUnverified] = useState(false);
  const [code, setCode] = useState('');
  const [codeStatus, setCodeStatus] = useState<CodeSlotsStatus>('idle');
  const [resendLeft, setResendLeft] = useCountdown();
  const passwordRef = useRef<HTMLInputElement>(null);
  const firstNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(closeTimer.current), []);
  // Focus the step's first field once it has mounted and is visible (see focusSoon).
  useEffect(() => {
    if (step === 'code') return;
    return focusSoon(() => (step === 'email' ? emailRef.current : step === 'signin' ? passwordRef.current : firstNameRef.current));
  }, [step]);

  const trimmedEmail = email.trim();
  const emailValid = EMAIL_RE.test(trimmedEmail);
  const emailError = emailTouched && trimmedEmail && !emailValid ? 'Enter a full email address, like name@example.com.' : '';
  const busy = loading !== '';
  const strength = scorePassword(password);

  const resetTo = (next: Step) => {
    setStep(next);
    setError('');
    setUnverified(false);
    setCode('');
    setCodeStatus('idle');
  };

  const goToEmail = () => {
    resetTo('email');
    setPassword('');
    setShowPassword(false);
    setResendLeft(0);
  };

  const openCodeStep = (mode: CodeMode) => {
    setCodeMode(mode);
    resetTo('code');
    setResendLeft(RESEND_SECONDS);
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setEmailTouched(true);
    if (!emailValid || busy) return;
    setLoading('email');
    setError('');
    const result = await onCheckEmail(trimmedEmail);
    setLoading('');
    if ('error' in result) { setError(result.error); return; }
    setEmail(trimmedEmail);
    resetTo(result.exists ? 'signin' : 'signup');
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setLoading('signin');
    setError('');
    setUnverified(false);
    const { error: err } = await onSignIn(trimmedEmail, password);
    setLoading('');
    if (!err) { onClose?.(); return; }
    if (/verify your email/i.test(err.message)) setUnverified(true);
    else setError(/invalid email or password/i.test(err.message) ? 'Incorrect password. Try again or use a sign-in code.' : err.message);
  };

  const handleSignUp = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8 || !firstName.trim() || busy) return;
    setLoading('signup');
    setError('');
    const { error: err, data } = await onSignUp(trimmedEmail, password, firstName.trim(), lastName.trim());
    setLoading('');
    if (err) { setError(err.message); return; }
    if (data?.token) onClose?.();
    else openCodeStep('verify');
  };

  /** Sends (or resends) the code for the current mode. */
  const sendCode = async (mode: CodeMode) => {
    if (busy) return;
    setLoading('send');
    setError('');
    const send = mode === 'signin' ? onRequestMagicLink : onResendVerification;
    const result = send ? await send(trimmedEmail) : { error: 'Codes are unavailable right now.' };
    setLoading('');
    if (result.error) { setError(result.error); return; }
    if (step !== 'code' || mode !== codeMode) openCodeStep(mode);
    else { setResendLeft(RESEND_SECONDS); setCode(''); setCodeStatus('idle'); }
  };

  const submitCode = async (value = code) => {
    if (value.length !== CODE_LENGTH || loading === 'code' || !onVerifyEmailCode) return;
    setLoading('code');
    setError('');
    const { error: err } = await onVerifyEmailCode(trimmedEmail, value);
    setLoading('');
    if (err) {
      setError(err.message);
      setCodeStatus('error');
      return;
    }
    setCodeStatus('success');
    closeTimer.current = setTimeout(() => onClose?.(), 650);
  };

  const emailChip = (
    <div className="vbm-chip">
      <Mail size={15} />
      <span title={trimmedEmail}>{trimmedEmail}</span>
      <button type="button" className="vbm-text" onClick={goToEmail}>Change</button>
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
        placeholder={autoComplete === 'new-password' ? 'At least 8 characters' : 'Your password'}
        required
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
              {loading === 'email' ? <>{spinner}Checking…</> : 'Continue'}
            </PrimaryAction>
          </div>
          <p className="vbm-legal">By continuing you agree to the <a href="/policies">Terms</a> and <a href="/policies">Privacy Policy</a>.</p>
        </form>
      )}

      {step === 'signin' && (
        <form onSubmit={handleSignIn}>
          {head('Welcome back')}
          <div className="vbm-stack">
            {emailChip}
            <input type="hidden" name="email" value={trimmedEmail} autoComplete="username" />
            <div>
              <label className="vbm-label" htmlFor="vbm-current-password">Password</label>
              {passwordField('current-password', !!error, error ? 'vbm-signin-err' : undefined)}
              {error && <FieldError id="vbm-signin-err">{error}</FieldError>}
            </div>
            {unverified && (
              <div className="vbm-note bad" role="alert">
                <AlertTriangle size={15} />
                <span>
                  Verify your email before signing in.{' '}
                  <button type="button" className="vbm-link" disabled={busy} onClick={() => void sendCode('verify')}>
                    {loading === 'send' ? 'Sending…' : 'Send a verification code'}
                  </button>
                </span>
              </div>
            )}
            <PrimaryAction type="submit" className="vbm-primary" disabled={!password || busy}>
              {loading === 'signin' ? <>{spinner}Signing in…</> : 'Sign in'}
            </PrimaryAction>
            {onRequestMagicLink && onVerifyEmailCode && (
              <>
                <div className="vbm-or">or</div>
                <button type="button" className="vbm-btn full" disabled={busy} onClick={() => void sendCode('signin')}>
                  {loading === 'send' && !unverified ? <>{spinner}Sending code…</> : <><Mail size={16} />Email me a sign-in code</>}
                </button>
              </>
            )}
          </div>
        </form>
      )}

      {step === 'signup' && (
        <form onSubmit={handleSignUp}>
          {head('Create your account')}
          <div className="vbm-stack">
            {emailChip}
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
              <label className="vbm-label" htmlFor="vbm-new-password">Password</label>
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
            <PrimaryAction type="submit" className="vbm-primary" disabled={password.length < 8 || !firstName.trim() || busy}>
              {loading === 'signup' ? <>{spinner}Creating account…</> : 'Create account'}
            </PrimaryAction>
          </div>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={(e) => { e.preventDefault(); void submitCode(); }}>
          <div className="flex flex-col items-center text-center mb-[22px]">
            <span className="vbm-mark"><Mail size={22} /></span>
            <h1 className="vbm-h mt-2.5">{codeMode === 'verify' ? 'Verify your email' : 'Check your email'}</h1>
            <p className="vbm-sub mt-1.5">
              {codeMode === 'verify' ? 'Enter the 6-digit code we sent to' : 'We sent a 6-digit sign-in code to'} <b>{trimmedEmail}</b>
            </p>
          </div>
          <div className="vbm-stack">
            <div>
              <div className="vbm-code">
                <CodeSlots
                  length={CODE_LENGTH}
                  value={code}
                  autoFocus
                  slotSize={slotSize}
                  gap={8}
                  ariaLabel="Email code"
                  status={codeStatus}
                  {...codeSlotColors(dark)}
                  onChange={(next) => { setCode(next); if (next) { setError(''); if (codeStatus === 'error') setCodeStatus('idle'); } }}
                  onComplete={(full) => void submitCode(full)}
                />
              </div>
              {error && <FieldError center>{error}</FieldError>}
            </div>
            <PrimaryAction type="submit" className="vbm-primary" disabled={code.length !== CODE_LENGTH || busy || codeStatus === 'success'}>
              {loading === 'code' ? <>{spinner}Checking…</> : codeStatus === 'success' ? 'Signed in' : 'Continue'}
            </PrimaryAction>
            <div className="vbm-meta">
              <button type="button" className="vbm-text" onClick={goToEmail}><ArrowLeft size={14} />Different email</button>
              {resendLeft > 0
                ? <span className="vbm-faint" aria-live="off">Resend code in {formatCountdown(resendLeft)}</span>
                : <button type="button" className="vbm-text" disabled={busy} onClick={() => void sendCode(codeMode)}>{loading === 'send' ? 'Sending…' : 'Resend code'}</button>}
            </div>
            <p className="vbm-hint text-center !mt-0">Codes last 10 minutes. Not there? Check spam.</p>
          </div>
        </form>
      )}
    </ModalPanel>
  );
};

export default LoginPage;
