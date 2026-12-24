import { useState, type FormEvent } from 'react';
import { KeyRound } from './icons';
import { PassField } from './EncryptionDialogs';
import { newPassProblem } from '../lib/vault/strength';
import { FieldError } from './ModalKit';
import { engine, requireVault, useVaultEntry } from '../lib/vault';

/** Share dialog, encrypted drops: a passphrase for this one file, so others can open it. */
export default function FilePassphrase({ slug, initial }: { slug: string; initial: boolean }) {
  const open = useVaultEntry(slug);
  const [has, setHas] = useState(initial), [editing, setEditing] = useState(false), [pass, setPass] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const save = async (value: string | null) => {
    setBusy(true); setError('');
    try { await (await engine()).setFilePassphrase(slug, value); setHas(!!value); setEditing(false); setPass(''); window.dispatchEvent(new CustomEvent('vb-files-changed')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); }
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = newPassProblem(pass);
    if (problem) return setError(problem);
    void save(pass);
  };
  return (
    <div className="mt-[18px]">
      <span className="vbm-label">File passphrase</span>
      {editing ? (
        <form className="vbm-stack" onSubmit={submit}>
          <PassField id="enc-share-pass" label="New passphrase for this file" value={pass} focus autoComplete="off" error={error} hint="Send it separately from the link. It opens this file only." onChange={(v) => { setPass(v); setError(''); }} disabled={busy} />
          <div className="flex justify-end gap-2">
            <button type="button" className="vbm-btn sm" disabled={busy} onClick={() => { setEditing(false); setError(''); setPass(''); }}>Cancel</button>
            <button type="submit" className="vbm-btn sm vbm-btn-ok" disabled={!pass || busy}>{busy ? 'Saving…' : 'Save passphrase'}</button>
          </div>
        </form>
      ) : (
        <div className="vbm-ga">
          <span className={'vbm-ga-ic' + (has ? ' on' : '')}><KeyRound size={17} /></span>
          <span className="min-w-0 flex-1">
            <span className="vbm-row-t1 block">{has ? 'Set' : 'Not set'}</span>
            <span className="vbm-row-t2 block">{has ? 'People you share this with need it to open the file' : 'This file is encrypted: people you share it with can’t open it without one'}</span>
          </span>
          {has && <button type="button" className="vbm-text" disabled={busy} onClick={() => void save(null)}>Remove</button>}
          <button type="button" className="vbm-btn sm shrink-0" onClick={() => void (open ? Promise.resolve(true) : requireVault()).then((ok) => ok && setEditing(true))}>{has ? 'Change' : 'Set'}</button>
        </div>
      )}
      {!editing && error && <FieldError>{error}</FieldError>}
      {!editing && has && <p className="vbm-hint">Removing it stops new people. Someone who already opened the file may have kept a copy.</p>}
    </div>
  );
}
