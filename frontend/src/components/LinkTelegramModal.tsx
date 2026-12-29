import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import Stepper, { Step as GuideStep } from './approved/Stepper/Stepper';
import CodeSlots, { type CodeSlotsStatus } from './approved/CodeSlots/CodeSlots';
import { CloseButton, FieldError, ModalPanel, codeSlotColors, focusSoon, formatCountdown, useCountdown, useIsDark } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { Check, Eye, EyeOff, Lock, Phone, QrCode, Send } from './icons';
import { QRCodeSVG } from 'qrcode.react';
import type { LinkQrState } from '../hooks/useAuth';

interface LinkTelegramModalProps {
  onSendCode: (phone: string) => Promise<{
    error: { message: string } | null;
    data: { phoneCodeHash: string; timeout: number; tempToken: string } | null;
  }>;
  onVerifyCode: (
    phone: string,
    code: string,
    hash: string,
    tempToken: string
  ) => Promise<{
    error: { message: string } | null;
    data: { requiresPassword?: boolean; tempToken?: string } | null;
  }>;
  onVerify2FA: (password: string, tempToken: string) => Promise<{ error: { message: string } | null }>;
  onQrStart: () => Promise<{ id: string; url: string } | { error: string }>;
  onQrWait: (id: string, url: string) => Promise<LinkQrState>;
  onQrCancel: (id: string) => void;
  onSuccess?: () => void;
  /** Linking again because Secure uploads wait on it: how many wait. Unset = a first link. */
  waiting?: number;
  onClose: () => void;
}

type Step = 'qr' | 'phone' | 'code' | '2fa' | 'done';

const validTelegramCode = (code: string) => /^\d{5,6}$/.test(code);
const digits = (s: string) => s.replace(/\D/g, '');

/** Splits a pasted full number ("+44 7700 900123") into country code and the rest. Best effort: 1–3 digit codes. */
function splitInternational(raw: string): { cc: string; num: string } | null {
  const trimmed = raw.trim();
  if (!/^(\+|00)/.test(trimmed)) return null;
  const all = digits(trimmed.replace(/^00/, ''));
  if (all.length < 8) return null;
  // A space or dash after the code is the most reliable separator.
  const spaced = trimmed.replace(/^(\+|00)/, '').match(/^(\d{1,3})[\s\-.)]/);
  const ccLen = spaced ? spaced[1].length : all.startsWith('1') || all.startsWith('7') ? 1 : all.length > 11 ? 3 : 2;
  return { cc: all.slice(0, ccLen), num: all.slice(ccLen) };
}

// Calling codes for the regions most visitors come from. Unknown region: India (most users).
const CALLING_CODES: Record<string, string> = {
  IN: '91', US: '1', CA: '1', GB: '44', IE: '353', AU: '61', NZ: '64', DE: '49', FR: '33', ES: '34', IT: '39', NL: '31',
  BE: '32', CH: '41', AT: '43', SE: '46', NO: '47', DK: '45', FI: '358', PL: '48', PT: '351', GR: '30', TR: '90', RU: '7',
  UA: '380', BR: '55', MX: '52', AR: '54', CO: '57', CL: '56', JP: '81', KR: '82', CN: '86', HK: '852', TW: '886',
  SG: '65', MY: '60', ID: '62', PH: '63', TH: '66', VN: '84', PK: '92', BD: '880', LK: '94', NP: '977', AE: '971',
  SA: '966', QA: '974', KW: '965', IL: '972', IR: '98', EG: '20', NG: '234', KE: '254', ZA: '27',
};
function guessCallingCode(): string {
  for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const region = tag?.split(/[-_]/)[1]?.toUpperCase();
    if (region && CALLING_CODES[region]) return CALLING_CODES[region];
  }
  return '91';
}

export default function LinkTelegramModal({ onSendCode, onVerifyCode, onVerify2FA, onQrStart, onQrWait, onQrCancel, onSuccess, waiting, onClose }: LinkTelegramModalProps) {
  const again = waiting !== undefined;
  const waitingFiles = waiting === 1 ? '1 file is' : `${(waiting ?? 0).toLocaleString()} files are`;
  const dark = useIsDark();
  // A phone can't scan its own screen: it starts with the number, everything else with the code.
  const [step, setStep] = useState<Step>(() => (window.matchMedia?.('(pointer: coarse)').matches ? 'phone' : 'qr'));
  const [byQr, setByQr] = useState(step === 'qr');
  const [qrUrl, setQrUrl] = useState('');
  const [qrScanned, setQrScanned] = useState(false);
  const [qrTry, setQrTry] = useState(0);
  const [needs2FA, setNeeds2FA] = useState(false);
  const [cc, setCc] = useState(guessCallingCode);
  const [num, setNum] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [codeStatus, setCodeStatus] = useState<CodeSlotsStatus>('idle');
  const [phoneCodeHash, setPhoneCodeHash] = useState('');
  const [tempToken, setTempToken] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resendLeft, setResendLeft] = useCountdown();
  const ccRef = useRef<HTMLInputElement>(null);
  const numRef = useRef<HTMLInputElement>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout>>();

  // First render only (see focusSoon).
  useEffect(() => (step === 'phone' ? focusSoon(() => (cc ? numRef : ccRef).current) : undefined), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(doneTimer.current), []);

  const phone = `+${cc}${digits(num)}`;
  const phoneValid = !!cc && cc.length + digits(num).length >= 8;
  const prettyPhone = `+${cc} ${num.trim()}`;
  const labels = byQr ? ['Scan', 'Password'] : needs2FA ? ['Phone', 'Code', 'Password'] : ['Phone', 'Code'];
  const stepNumber = step === 'phone' ? 1 : step === 'code' ? 2 : step === '2fa' ? labels.length : labels.length + 1;

  const finish = () => {
    setStep('done');
    setError('');
    onSuccess?.();
    doneTimer.current = setTimeout(onClose, 1500);
  };

  // Keep a fresh code on screen until it is scanned, the dialog closes or the number is used instead.
  useEffect(() => {
    if (step !== 'qr') return;
    let live = true, id = '';
    setQrUrl(''); setQrScanned(false); setError('');
    const run = async () => {
      const started = await onQrStart();
      if ('error' in started) { if (live) setError(started.error); return; }
      id = started.id;
      if (!live) { onQrCancel(id); return; }
      let url = started.url;
      setQrUrl(url);
      for (let offline = 0; live && offline < 6;) {
        const r = await onQrWait(id, url);
        if (!live) return;
        if (r.state === 'offline') { offline++; await new Promise((ok) => setTimeout(ok, 2500)); continue; }
        offline = 0;
        if (r.state === 'waiting') { url = r.url; setQrUrl(url); }
        else if (r.state === 'linking') setQrScanned(true);
        else if (r.state === 'linked') { finish(); return; }
        else if (r.state === 'password') { setTempToken(r.tempToken); setNeeds2FA(true); setStep('2fa'); return; }
        else { setQrUrl(''); setQrScanned(false); setError(r.state === 'failed' ? r.error : 'That code expired. Get a new one to go on.'); return; }
      }
      if (live) { setQrUrl(''); setError("Couldn't reach VoidBox. Check your connection and get a new code."); }
    };
    // A moment's delay: switching back and forth must not leave two attempts racing.
    const timer = setTimeout(() => void run(), 60);
    return () => { live = false; clearTimeout(timer); if (id) onQrCancel(id); };
  }, [step, qrTry]); // eslint-disable-line react-hooks/exhaustive-deps

  const switchTo = (next: 'qr' | 'phone') => {
    setByQr(next === 'qr');
    setNeeds2FA(false);
    setError('');
    setStep(next);
    if (next === 'phone') focusSoon(() => (cc ? numRef : ccRef).current);
  };

  const onPhonePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const split = splitInternational(e.clipboardData.getData('text'));
    if (!split) return;
    e.preventDefault();
    setCc(split.cc);
    setNum(split.num);
    setError('');
    numRef.current?.focus();
  };

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    if (loading) return;
    if (!cc) { setError('Add your country code, like 44 or 91.'); ccRef.current?.focus(); return; }
    if (cc.length + digits(num).length < 8) { setError('That number looks too short. Check it and include the country code.'); numRef.current?.focus(); return; }
    setLoading(true);
    setError('');
    const { error: err, data } = await onSendCode(phone);
    setLoading(false);
    if (err || !data) { setError(err?.message || "Couldn't send the code. Try again."); return; }
    setPhoneCodeHash(data.phoneCodeHash);
    setTempToken(data.tempToken);
    setResendLeft(data.timeout > 0 ? Math.min(data.timeout, 180) : 60);
    setPhoneCode('');
    setCodeStatus('idle');
    setStep('code');
  };

  const verifyCode = async (value = phoneCode) => {
    if (!validTelegramCode(value) || loading) return;
    setLoading(true);
    setError('');
    const { error: err, data } = await onVerifyCode(phone, value, phoneCodeHash, tempToken);
    setLoading(false);
    if (err) {
      setError(/invalid|wrong|incorrect/i.test(err.message) ? "That code didn't match. Check Telegram and try again." : err.message);
      setCodeStatus('error');
      return;
    }
    if (data?.requiresPassword) {
      setTempToken(data.tempToken || tempToken);
      setNeeds2FA(true);
      setStep('2fa');
      return;
    }
    setCodeStatus('success');
    finish();
  };

  const verifyPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || loading) return;
    setLoading(true);
    setError('');
    const { error: err } = await onVerify2FA(password, tempToken);
    setLoading(false);
    if (err) { setError(err.message); return; }
    finish();
  };

  const changeNumber = () => {
    setStep('phone');
    setPhoneCode('');
    setCodeStatus('idle');
    setPhoneCodeHash('');
    setTempToken('');
    setResendLeft(0);
    setError('');
    setNeeds2FA(false);
    focusSoon(() => numRef.current);
  };

  const spinner = <span className="vbm-spin" aria-hidden="true" />;

  const steps = byQr && !needs2FA ? null : (
    <Stepper step={stepNumber} showFooter={false} frame={false} width="100%" linear transition="none" disableStepIndicators theme={dark ? 'dark' : 'light'} className="vbm-steps">
      {labels.map((label) => <GuideStep key={label} title={label} />)}
    </Stepper>
  );

  if (step === 'done') {
    return (
      <ModalPanel className="vbm">
        <div className="flex flex-col items-center text-center pt-5 pb-2" role="status">
          <span className="vbm-ok"><Check size={24} /></span>
          <h2 className="vbm-h mt-3.5">{again ? 'Telegram reconnected' : 'Telegram linked'}</h2>
          <p className="vbm-sub mt-1.5">{!again ? 'Secure uploads are on. Choose Secure when you upload.' : waiting ? `Your ${waiting === 1 ? 'waiting file is' : `${waiting.toLocaleString()} waiting files are`} on ${waiting === 1 ? 'its' : 'their'} way.` : 'Secure uploads work again.'}</p>
        </div>
        {steps}
        <PrimaryAction type="button" className="vbm-primary mt-5" onClick={onClose} autoFocus>Done</PrimaryAction>
      </ModalPanel>
    );
  }

  return (
    <ModalPanel className="vbm">
      <CloseButton onClick={onClose} />
      <span className="vbm-tg"><Send size={22} /></span>
      <div className="mt-3.5 pr-8">
        <h2 className="vbm-h">{again ? 'Reconnect Telegram' : 'Link Telegram'}</h2>
        <p className="vbm-sub mt-1.5">{!again ? "Secure uploads are kept in a private channel in your own Telegram account. Files pass through VoidBox's server on the way there." : waiting ? `${waitingFiles} waiting to be saved to your private channel. Sign in to Telegram again and ${waiting === 1 ? 'it’ll go on by itself' : 'they’ll go on by themselves'}.` : 'Sign in to Telegram again so Secure uploads can go to your private channel.'}</p>
      </div>
      {steps}
      <div className="vbm-sep" />

      {step === 'qr' && (
        <div className="vbm-stack">
          <div className="vbm-qr" aria-busy={!qrUrl && !error}>
            <div className="vbm-qr-code">
              {qrUrl && <QRCodeSVG value={qrUrl} size={188} level="M" bgColor="#ffffff" fgColor="#111111" title="Telegram login code" style={{ opacity: qrScanned ? .12 : 1 }} />}
              {(qrScanned || (!qrUrl && !error)) && <span className="vbm-qr-busy">{spinner}</span>}
              {!qrUrl && error && <button type="button" className="vbm-btn vbm-qr-new" onClick={() => setQrTry((n) => n + 1)}>New code</button>}
            </div>
            <ol className="vbm-qr-how">
              <li>Open Telegram on your phone</li>
              <li>Go to <b>Settings</b>, then <b>Devices</b></li>
              <li>Tap <b>Link Desktop Device</b> and point it at this code</li>
            </ol>
          </div>
          <div role="status" className="empty:hidden">{qrScanned && <p className="vbm-sub text-center">Scanned. Linking your account…</p>}</div>
          {error && <FieldError center>{error}</FieldError>}
          <button type="button" className="vbm-btn full" onClick={() => switchTo('phone')} disabled={qrScanned}><Phone size={15} />Use my phone number</button>
        </div>
      )}

      {step === 'phone' && (
        <form className="vbm-stack" onSubmit={(e) => void sendCode(e)} noValidate>
          <div>
            <label className="vbm-label" htmlFor="vbm-tg-num">Telegram phone number</label>
            <div className="vbm-phone" data-invalid={!!error} data-busy={loading}>
              <label>
                <span aria-hidden="true">+</span>
                <input
                  ref={ccRef}
                  aria-label="Country code"
                  inputMode="numeric"
                  autoComplete="tel-country-code"
                  placeholder="44"
                  value={cc}
                  readOnly={loading}
                  onPaste={onPhonePaste}
                  onChange={(e) => {
                    // A space/dash ends the code; past 3 digits the rest belongs to the number.
                    const raw = e.target.value.replace(/^\+|^00/, '');
                    const sep = raw.match(/^(\d{1,3})[\s\-.)]+(.*)$/);
                    const code = sep ? sep[1] : digits(raw).slice(0, 3);
                    const rest = sep ? sep[2] : digits(raw).slice(3);
                    setCc(code);
                    setError('');
                    if (rest) setNum((n) => rest.replace(/[^\d\s-]/g, '') + n);
                    if (code && (sep || code.length === 3)) numRef.current?.focus();
                  }}
                />
              </label>
              <input
                id="vbm-tg-num"
                ref={numRef}
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                placeholder="7700 900123"
                value={num}
                readOnly={loading}
                aria-invalid={!!error}
                aria-describedby={error ? 'vbm-tg-err' : 'vbm-tg-hint'}
                onPaste={onPhonePaste}
                onKeyDown={(e) => { if (e.key === 'Backspace' && !num) ccRef.current?.focus(); }}
                onChange={(e) => { setNum(e.target.value.replace(/[^\d\s-]/g, '')); setError(''); }}
              />
            </div>
            {error ? <FieldError id="vbm-tg-err">{error}</FieldError> : (
              <p id="vbm-tg-hint" className="vbm-hint">
                {phoneValid ? 'Telegram will send a login code to this number.' : 'Enter your phone number with country code.'}
              </p>
            )}
          </div>
          <PrimaryAction type="submit" className="vbm-primary" disabled={loading || !phoneValid}>
            {loading ? <>{spinner}Sending code…</> : 'Send code'}
          </PrimaryAction>
          <button type="button" className="vbm-btn full" onClick={() => switchTo('qr')} disabled={loading}><QrCode size={15} />Scan a QR code instead</button>
        </form>
      )}

      {step === 'code' && (
        <form className="vbm-stack" onSubmit={(e) => { e.preventDefault(); void verifyCode(); }}>
          <p className="vbm-sub">
            Enter the 5- or 6-digit code Telegram sent to <b>{prettyPhone}</b>{' '}
            <button type="button" className="vbm-link" onClick={changeNumber}>Change</button>
          </p>
          <div>
            <div className="vbm-code">
              <CodeSlots
                length={6}
                value={phoneCode}
                autoFocus
                slotSize={40}
                gap={6}
                ariaLabel="Telegram verification code"
                status={codeStatus}
                {...codeSlotColors(dark)}
                onChange={(next) => { setPhoneCode(next); if (next) { setError(''); if (codeStatus === 'error') setCodeStatus('idle'); } }}
                onComplete={(full) => void verifyCode(full)}
              />
            </div>
            {error && <FieldError center>{error}</FieldError>}
          </div>
          <PrimaryAction type="submit" className="vbm-primary" disabled={!validTelegramCode(phoneCode) || loading}>
            {loading ? <>{spinner}Verifying…</> : 'Verify and link'}
          </PrimaryAction>
          <div className="vbm-meta justify-center">
            {resendLeft > 0
              ? <span className="vbm-faint">Resend code in {formatCountdown(resendLeft)}</span>
              : <button type="button" className="vbm-btn sm" disabled={loading} onClick={() => void sendCode()}>Resend code</button>}
          </div>
        </form>
      )}

      {step === '2fa' && (
        <form className="vbm-stack" onSubmit={(e) => void verifyPassword(e)}>
          <div>
            <label className="vbm-label" htmlFor="vbm-tg-pw">Telegram password</label>
            <div className="vbm-field" data-invalid={!!error} data-busy={loading}>
              <Lock size={16} />
              <input
                id="vbm-tg-pw"
                autoFocus
                type={showPassword ? 'text' : 'password'}
                autoComplete="off"
                value={password}
                readOnly={loading}
                aria-invalid={!!error}
                aria-describedby={error ? 'vbm-tg-pw-err' : 'vbm-tg-pw-hint'}
                onChange={(e) => { setPassword(e.target.value); setError(''); }}
              />
              <button type="button" className="vbm-eye" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {error
              ? <FieldError id="vbm-tg-pw-err">{error}</FieldError>
              : <p id="vbm-tg-pw-hint" className="vbm-hint">Your account has Two-Step Verification. This is your Telegram cloud password, not your VoidBox one.</p>}
          </div>
          <PrimaryAction type="submit" className="vbm-primary" disabled={!password || loading}>
            {loading ? <>{spinner}Confirming…</> : 'Confirm'}
          </PrimaryAction>
        </form>
      )}
    </ModalPanel>
  );
}
