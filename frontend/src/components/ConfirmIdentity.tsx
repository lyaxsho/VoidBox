import { useEffect, useRef, useState, type FormEvent } from 'react';
import Modal from './Modal';
import CodeForm from './CodeForm';
import { CloseButton, FieldError, ModalPanel, focusSoon } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { Eye, EyeOff, KeyRound, Lock, Mail } from './icons';
import { confirmIdentity, sendConfirmCode } from '../lib/api';

/** "Confirm it's you": the password, or a code for whoever has none or can't think of it. The server remembers it for 15 minutes. */
export default function ConfirmIdentity({ why, submit, email, hasPassword, onConfirmed, onClose }: {
  why: string; submit: string; email: string; hasPassword: boolean; onConfirmed: () => void; onClose: () => void;
}) {
  const [step, setStep] = useState<'password' | 'code'>(hasPassword ? 'password' : 'code');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<'' | 'password' | 'send'>('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (step === 'password') return focusSoon(() => input.current); }, [step]);

  // Closed while it was checking: nothing goes on.
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const confirmed = () => { if (live.current) onConfirmed(); };
  const send = () => sendConfirmCode().then(() => undefined, (e: Error) => e.message);
  const asked = useRef(hasPassword);
  useEffect(() => { if (!asked.current) { asked.current = true; void send().then((e) => { if (e) setError(e); }); } }, []);

  const check = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy('password'); setError('');
    try { await confirmIdentity({ password }); confirmed(); }
    catch (err: any) { setError(err.message); setBusy(''); input.current?.select(); }
  };
  const useCode = async () => {
    setBusy('send'); setError('');
    const wrong = await send();
    setBusy('');
    if (wrong) setError(wrong); else setStep('code');
  };

  return (
    <Modal label="Confirm it’s you" onClose={onClose} className="vbm-dialog vbm-narrow">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <div className="flex flex-col items-center text-center mb-[22px]">
          <span className="vbm-mark">{step === 'password' ? <KeyRound size={22} /> : <Mail size={22} />}</span>
          <h2 className="vbm-h mt-2.5">{step === 'password' ? 'Confirm it’s you' : 'Check your email'}</h2>
          <p className="vbm-sub mt-1.5 [overflow-wrap:anywhere]">{step === 'password' ? why : <>We sent a 6-digit code to <b>{email}</b></>}</p>
        </div>
        {step === 'password' ? (
          <form className="vbm-stack" onSubmit={check}>
            <input type="hidden" name="email" value={email} autoComplete="username" />
            <div>
              <label className="vbm-label" htmlFor="vbc-password">Your VoidBox password</label>
              <div className="vbm-field" data-invalid={!!error} data-busy={!!busy}>
                <Lock size={16} />
                <input id="vbc-password" ref={input} type={show ? 'text' : 'password'} name="password" autoComplete="current-password" value={password} readOnly={!!busy}
                  aria-invalid={!!error} aria-describedby={error ? 'vbc-err' : undefined} onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }} />
                <button type="button" className="vbm-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
              {error && <FieldError id="vbc-err">{error}</FieldError>}
            </div>
            <PrimaryAction type="submit" className="vbm-primary" disabled={!password || !!busy}>
              {busy === 'password' ? <><span className="vbm-spin" aria-hidden="true" />Checking…</> : submit}
            </PrimaryAction>
            <button type="button" className="vbm-btn full" disabled={!!busy} onClick={() => void useCode()}>
              {busy === 'send' ? <><span className="vbm-spin" aria-hidden="true" />Sending code…</> : <><Mail size={16} />Email me a code instead</>}
            </button>
          </form>
        ) : (
          <CodeForm submit={submit} sendError={error}
            back={hasPassword ? <button type="button" className="vbm-text" onClick={() => { setError(''); setStep('password'); }}>Use my password</button> : <button type="button" className="vbm-text" onClick={onClose}>Not now</button>}
            onResend={send}
            onSubmit={(code) => confirmIdentity({ code }).then(confirmed, (e: Error) => e.message)} />
        )}
      </ModalPanel>
    </Modal>
  );
}
