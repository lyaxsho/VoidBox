import { useState, type ReactNode } from 'react';
import './modals.css';
import CodeForm from './CodeForm';
import { FieldError } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { Mail, Users } from './icons';
import { confirmIdentity, sendConfirmCode } from '../lib/api';

const Panel = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => (
  <div className="vbm vbm-dashed">
    <span className="vbm-mark">{icon}</span>
    <h3 className="font-serif text-[26px] font-normal leading-tight mt-3">{title}</h3>
    {children}
  </div>
);

/** "Shared with me" before the address is confirmed: why the list is empty, and the code to change that. */
export default function SharedEmailGate({ email, onConfirmed }: { email: string; onConfirmed: () => void }) {
  const [step, setStep] = useState<'ask' | 'code'>('ask');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = () => sendConfirmCode().then(() => undefined, (e: Error) => e.message);
  const ask = async () => {
    setBusy(true); setError('');
    const wrong = await send();
    setBusy(false);
    if (wrong) setError(wrong); else setStep('code');
  };
  return step === 'ask' ? (
    <Panel icon={<Users size={22} />} title="Confirm your email to see shared drops">
      <p className="vbm-sub mt-1.5 max-w-[340px]">What people share with <b className="[overflow-wrap:anywhere]">{email}</b> shows up here once you’ve confirmed it’s yours.</p>
      <PrimaryAction type="button" className="mt-5" disabled={busy} onClick={() => void ask()}>{busy ? 'Sending code…' : 'Email me a code'}</PrimaryAction>
      {error && <FieldError center>{error}</FieldError>}
    </Panel>
  ) : (
    <Panel icon={<Mail size={22} />} title="Check your email">
      <p className="vbm-sub mt-1.5 mb-5">Enter the 6-digit code we sent to <b className="[overflow-wrap:anywhere]">{email}</b></p>
      <div className="w-full max-w-[340px]">
        <CodeForm submit="Confirm" slot={42} onResend={send}
          back={<button type="button" className="vbm-text" onClick={() => setStep('ask')}>Not now</button>}
          onSubmit={(code) => confirmIdentity({ code }).then(() => { onConfirmed(); }, (e: Error) => e.message)} />
      </div>
    </Panel>
  );
}

export const NothingShared = ({ email }: { email: string }) => (
  <Panel icon={<Users size={22} />} title="Nothing shared with you yet">
    <p className="vbm-sub mt-1.5 max-w-[340px]">When someone shares a drop with <b className="[overflow-wrap:anywhere]">{email}</b>, it shows up here.</p>
  </Panel>
);
