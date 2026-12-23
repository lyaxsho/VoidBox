import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel, focusSoon } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { AlertTriangle, Check, Copy, Download, Eye, EyeOff, KeyRound, Lock, Upload } from './icons';
import { useToast } from './Toast';
import { VAULT_DIALOG, engine, openVaultDialog, type VaultDialog } from '../lib/vault';
import type { Draft } from '../lib/vault/engine';
import { passStrength } from '../lib/vault/strength';

export const MIN_PASS = 10;
const message = (e: unknown, wrong: string) => {
  const m = e instanceof Error ? e.message : '';
  return /^Wrong key/.test(m) ? wrong : m || 'Something went wrong. Try again.';
};

export function PassField({ id, label, value, onChange, error, hint, autoComplete = 'new-password', focus, disabled }: {
  id: string; label: string; value: string; onChange: (v: string) => void; error?: string; hint?: ReactNode; autoComplete?: string; focus?: boolean; disabled?: boolean;
}) {
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => (focus ? focusSoon(() => ref.current) : undefined), [focus]);
  return (
    <div>
      <label className="vbm-label" htmlFor={id}>{label}</label>
      <div className="vbm-field" data-invalid={error ? 'true' : undefined}>
        <Lock size={16} />
        <input id={id} ref={ref} type={show ? 'text' : 'password'} value={value} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} disabled={disabled}
          aria-invalid={error ? true : undefined} aria-describedby={error || hint ? id + '-n' : undefined} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="vbm-eye" aria-label={show ? 'Hide passphrase' : 'Show passphrase'} aria-pressed={show} onClick={() => setShow((v) => !v)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      </div>
      {error ? <FieldError id={id + '-n'}>{error}</FieldError> : hint ? <p id={id + '-n'} className="vbm-hint">{hint}</p> : null}
    </div>
  );
}

const newPassError = (a: string, b: string) => (a.length < MIN_PASS ? `Use at least ${MIN_PASS} characters. A few random words work well.` : a !== b ? 'The two passphrases don’t match.' : '');

/** Says how strong the new passphrase is, in words as well as bars. */
function StrengthMeter({ pass }: { pass: string }) {
  const { level, label, tip } = passStrength(pass);
  if (!pass) return null;
  return (
    <div className="vbm-strength" data-level={level}>
      <span aria-hidden="true" className="vbm-strength-bars">{[0, 1, 2, 3].map((i) => <i key={i} className={i <= level ? 'on' : ''} />)}</span>
      <p role="status"><b>{label}</b>{tip && `. ${tip}`}</p>
    </div>
  );
}

/** The words and the file: one opens nothing without the other. */
function RecoveryStep({ phrase, file, done, busy, error, onDone }: { phrase: string; file: Draft['file']; done: string; busy?: boolean; error?: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false), [sure, setSure] = useState(false), [copied, setCopied] = useState(false);
  const save = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `voidbox-recovery-${file.created.slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setSaved(true);
  };
  return (
    <div className="vbm-stack">
      <div>
        <span className="vbm-label">Recovery words</span>
        <ol className="vbm-words" translate="no">{phrase.split(' ').map((w, i) => <li key={i}>{w}</li>)}</ol>
        <button type="button" className="vbm-text mt-1" onClick={() => void navigator.clipboard.writeText(phrase).then(() => setCopied(true), () => {})}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy words'}</button>
      </div>
      <button type="button" className="vbm-btn full" onClick={save}>{saved ? <Check size={16} /> : <Download size={16} />}{saved ? 'Recovery file saved' : 'Save recovery file'}</button>
      <p className="vbm-hint !mt-0">Keep the words and the file in different places. Getting back in takes both.</p>
      <p className="vbm-note bad"><AlertTriangle size={16} /><span>If you lose your passphrase and either of these, your encrypted files are gone for good. VoidBox can’t open them or reset this.</span></p>
      <label className="vbm-check"><input type="checkbox" checked={sure} disabled={!saved} onChange={(e) => setSure(e.target.checked)} /><span>I saved the words and the file</span></label>
      {error && <FieldError>{error}</FieldError>}
      <PrimaryAction type="button" className="vbm-primary" disabled={!saved || !sure || busy} onClick={onDone}>{busy ? 'Saving…' : done}</PrimaryAction>
    </div>
  );
}

const TITLE: Record<VaultDialog, string> = { setup: 'Set up encrypted folders', unlock: 'Unlock all encrypted folders', recover: 'Get back in', change: 'Change passphrase', recovery: 'New recovery file' };

function EncryptionDialog({ mode: first, onClose }: { mode: VaultDialog; onClose: (ok: boolean) => void }) {
  const toast = useToast();
  const [mode, setMode] = useState(first);
  const [pass, setPass] = useState(''), [next, setNext] = useState(''), [again, setAgain] = useState('');
  const [error, setError] = useState<{ at: 'pass' | 'next' | 'file' | 'form'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ phrase: string; file: Draft['file']; whole?: Draft } | null>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null), [words, setWords] = useState('');
  const pick = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const run = async (work: () => Promise<void>, at: 'pass' | 'form', wrong: string) => {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { if (alive.current) { const text = message(e, wrong); setError({ at: text === wrong ? at : 'form', text }); } }
    if (alive.current) setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (mode === 'setup' || mode === 'change' || mode === 'recover') { const bad = newPassError(next, again); if (bad) return setError({ at: 'next', text: bad }); }
    if (mode === 'setup') void run(async () => { const d = await (await engine()).draftVault(next); if (alive.current) setDraft({ phrase: d.phrase, file: d.file, whole: d }); }, 'form', '');
    if (mode === 'unlock') void run(async () => { await (await engine()).unlock(pass); onClose(true); }, 'pass', 'That passphrase isn’t right. Try as often as you need: nothing gets locked out or deleted.');
    if (mode === 'change') void run(async () => { await (await engine()).changePassphrase(pass, next); toast.success('Passphrase changed'); onClose(true); }, 'pass', 'Your current passphrase isn’t right. Check it and try again.');
    if (mode === 'recovery') void run(async () => { const r = await (await engine()).newRecovery(pass); if (alive.current) setDraft(r); }, 'pass', 'That passphrase isn’t right. Check it and try again.');
    if (mode === 'recover') {
      if (!file) return setError({ at: 'file', text: 'Choose your recovery file first.' });
      void run(async () => {
        try { await (await engine()).recover(file.text, words, next); }
        catch (err: any) { throw err?.code === 'wrong_vault' ? new Error('This recovery file belongs to a different account.') : err; }
        toast.success('You’re back in. Use the new passphrase from now on.'); onClose(true);
      }, 'form', 'These words don’t open this file. Check the spelling and the order.');
    }
  };
  const finish = () => {
    if (!draft?.whole) { toast.success('New recovery file saved'); return onClose(true); }
    void run(async () => { await (await engine()).finishSetup(draft.whole!); toast.success('Encrypted folders are ready'); onClose(true); }, 'form', '');
  };
  const err = (at: string) => (error?.at === at ? error.text : undefined);
  const go = { setup: 'Continue', unlock: 'Unlock', recover: 'Set new passphrase', change: 'Change passphrase', recovery: 'Continue' }[mode];

  return (
    <Modal label={TITLE[mode]} onClose={() => { if (!busy) onClose(false); }} className="vbm-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={() => onClose(false)} />
        <h2 className="vbm-h pr-10">{draft ? 'Save your way back in' : TITLE[mode]}</h2>
        {draft ? (
          <><p className="vbm-sub mt-1 mb-4">{mode === 'setup' ? 'For the day you forget your passphrase.' : 'Your older recovery file keeps working too.'}</p>
            <RecoveryStep phrase={draft.phrase} file={draft.file} done={mode === 'setup' ? 'Turn on encryption' : 'Done'} busy={busy} error={err('form')} onDone={finish} /></>
        ) : (
          <form className="vbm-stack mt-1" onSubmit={submit} noValidate>
            <p className="vbm-sub">{{
              setup: 'Files you put in an encrypted folder are locked on this device before they’re sent. VoidBox and Telegram only ever hold scrambled data.',
              unlock: 'One passphrase opens every encrypted folder on your account. Files are decrypted on this device only.',
              recover: 'Use your recovery file and its 12 words to choose a new passphrase. Your files stay as they are.',
              change: 'Your files stay as they are; only the passphrase changes.',
              recovery: 'Makes new recovery words and a new file for the same encrypted folders.',
            }[mode]}</p>
            {mode === 'setup' && <p className="vbm-note"><KeyRound size={16} /><span><b>Before you start:</b> next you’ll save 12 recovery words and a recovery file. If you forget your passphrase, you need both to get back in. Lose either one and your files are gone for good.</span></p>}
            {mode === 'setup' && <ul className="vbm-facts">
              <li>One passphrase opens all your encrypted folders, now and later. Folders don’t get their own.</li>
              <li>File names, notes and previews are encrypted too. Folder names, tags, dates and sizes are not.</li>
              <li>These folders can’t be downloaded as a ZIP, and videos play as they are, with no converting.</li>
            </ul>}
            {(mode === 'unlock' || mode === 'change' || mode === 'recovery') && <PassField id="enc-pass" label={mode === 'change' ? 'Current passphrase' : 'Passphrase'} value={pass} autoComplete="current-password" focus
              error={err('pass')} onChange={(v) => { setPass(v); setError(null); }} disabled={busy} />}
            {mode === 'recover' && <>
              <div>
                <span className="vbm-label">Recovery file</span>
                <input ref={pick} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label="Recovery file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.slice(0, 20_000).text().then((text) => { setFile({ name: f.name, text }); setError(null); }); }} />
                <button type="button" className="vbm-btn full" onClick={() => pick.current?.click()}>{file ? <Check size={16} /> : <Upload size={16} />}<span className="truncate">{file?.name ?? 'Choose file'}</span></button>
                {err('file') && <FieldError>{err('file')}</FieldError>}
              </div>
              <div>
                <label className="vbm-label" htmlFor="enc-words">Recovery words</label>
                <textarea id="enc-words" className="vbm-area" rows={2} value={words} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="12 words, in order" onChange={(e) => { setWords(e.target.value); setError(null); }} />
              </div>
            </>}
            {mode !== 'unlock' && mode !== 'recovery' && <>
              <PassField id="enc-new" label={mode === 'setup' ? 'Passphrase' : 'New passphrase'} value={next} focus={mode === 'setup'} error={err('next')} hint={`At least ${MIN_PASS} characters. Not your VoidBox password.`} onChange={(v) => { setNext(v); setError(null); }} disabled={busy} />
              <StrengthMeter pass={next} />
              <PassField id="enc-again" label="Repeat it" value={again} onChange={(v) => { setAgain(v); setError(null); }} disabled={busy} />
            </>}
            {err('form') && <FieldError>{err('form')}</FieldError>}
            <PrimaryAction type="submit" className="vbm-primary" disabled={busy || ((mode === 'unlock' || mode === 'recovery' || mode === 'change') && !pass)}>{busy ? (mode === 'unlock' ? 'Unlocking…' : 'Working…') : go}</PrimaryAction>
            {mode === 'unlock' && <button type="button" className="vbm-text self-center" onClick={() => { setMode('recover'); setError(null); }}><KeyRound size={14} />Forgot your passphrase?</button>}
          </form>
        )}
      </ModalPanel>
    </Modal>
  );
}

/** Mounted once in App: openVaultDialog() / requireVault() open it from anywhere. */
export default function EncryptionDialogHost() {
  const [ask, setAsk] = useState<{ mode: VaultDialog; resolve: (ok: boolean) => void } | null>(null);
  useEffect(() => {
    const open = (e: Event) => setAsk((prev) => { prev?.resolve(false); return (e as CustomEvent).detail; });
    window.addEventListener(VAULT_DIALOG, open);
    return () => window.removeEventListener(VAULT_DIALOG, open);
  }, []);
  return ask && <EncryptionDialog key={ask.mode} mode={ask.mode} onClose={(ok) => { setAsk(null); ask.resolve(ok); }} />;
}
export { openVaultDialog };
