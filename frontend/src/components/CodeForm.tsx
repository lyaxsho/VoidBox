import { useEffect, useRef, useState, type ReactNode } from 'react';
import CodeSlots, { type CodeSlotsStatus } from './approved/CodeSlots/CodeSlots';
import { FieldError, codeSlotColors, formatCountdown, useCountdown, useIsDark } from './ModalKit';
import { PrimaryAction } from './approved/controls';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

/** Code slot size that fits six slots on narrow phones (mockup: 48 px, shrinks below ~370 px). */
function useSlotSize(most: number) {
  const read = () => Math.max(38, Math.min(most, Math.floor((window.innerWidth - 40 - 8 * (CODE_LENGTH - 1)) / CODE_LENGTH)));
  const [size, setSize] = useState(read);
  useEffect(() => {
    const onResize = () => setSize(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return size;
}

/** The boxes for a 6-digit emailed code, with resend. One was just sent when this appears. `onSubmit` and `onResend` answer with an error text, or nothing. */
export default function CodeForm({ submit, done, back, slot = 48, sendError, onSubmit, onResend }: {
  submit: string; done?: string; back?: ReactNode; slot?: number;
  /** Why the first code could not be sent. */
  sendError?: string;
  onSubmit: (code: string) => Promise<string | void>;
  onResend: () => Promise<string | void>;
}) {
  const dark = useIsDark();
  const slotSize = useSlotSize(slot);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<CodeSlotsStatus>('idle');
  const [busy, setBusy] = useState<'' | 'send' | 'code'>('');
  const [error, setError] = useState('');
  const [left, setLeft] = useCountdown();
  const live = useRef(true);
  useEffect(() => { live.current = true; setLeft(RESEND_SECONDS); return () => { live.current = false; }; }, [setLeft]);
  useEffect(() => { if (sendError) { setError(sendError); setLeft(0); } }, [sendError, setLeft]);

  const check = async (value = code) => {
    if (value.length !== CODE_LENGTH || busy || status === 'success') return;
    setBusy('code'); setError('');
    const wrong = await onSubmit(value);
    if (!live.current) return;
    setBusy('');
    if (wrong) { setError(wrong); setStatus('error'); } else setStatus('success');
  };
  const resend = async () => {
    if (busy) return;
    setBusy('send'); setError('');
    const wrong = await onResend();
    if (!live.current) return;
    setBusy('');
    if (wrong) { setError(wrong); return; }
    setLeft(RESEND_SECONDS); setCode(''); setStatus('idle');
  };

  return (
    <form className="vbm-stack w-full" onSubmit={(e) => { e.preventDefault(); void check(); }}>
      <div>
        <div className="vbm-code">
          <CodeSlots length={CODE_LENGTH} value={code} autoFocus slotSize={slotSize} gap={8} ariaLabel="Email code" status={status} {...codeSlotColors(dark)}
            onChange={(next) => { setCode(next); if (next) { setError(''); if (status === 'error') setStatus('idle'); } }}
            onComplete={(full) => void check(full)} />
        </div>
        {error && <FieldError center>{error}</FieldError>}
      </div>
      <PrimaryAction type="submit" className="vbm-primary" disabled={code.length !== CODE_LENGTH || !!busy || status === 'success'}>
        {busy === 'code' ? <><span className="vbm-spin" aria-hidden="true" />Checking…</> : status === 'success' ? done ?? submit : submit}
      </PrimaryAction>
      <div className="vbm-meta">
        {back ?? <span />}
        {left > 0
          ? <span className="vbm-faint" aria-live="off">Resend code in {formatCountdown(left)}</span>
          : <button type="button" className="vbm-text" disabled={!!busy || status === 'success'} onClick={() => void resend()}>{busy === 'send' ? 'Sending…' : 'Resend code'}</button>}
      </div>
      <p className="vbm-hint text-center !mt-0">Codes last 10 minutes. Not there? Check spam.</p>
    </form>
  );
}
