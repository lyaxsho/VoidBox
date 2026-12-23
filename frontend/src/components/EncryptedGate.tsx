import { useState, type FormEvent } from 'react';
import './modals.css';
import { PrimaryAction } from './approved/controls';
import { Lock } from './icons';
import { PassField } from './EncryptionDialogs';
import { engine, requireVault, useVault } from '../lib/vault';

/** Stands in for a locked file or folder: the owner unlocks, others need the file's passphrase. */
export default function EncryptedGate({ what, info, slug, compact, onOpen }: {
  what: 'file' | 'folder'; info?: any; slug?: string; compact?: boolean; onOpen?: () => void;
}) {
  const { status } = useVault();
  const [pass, setPass] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const mine = what === 'folder' || info?.role === 'owner';
  const unlock = async () => {
    setError(''); setBusy(true);
    try {
      if (!await requireVault()) return;
      if (info) await (await engine()).openRows([{ ...info, id: slug!, slug }]);
      onOpen?.();
    } catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); } finally { setBusy(false); }
  };
  const open = async (e: FormEvent) => {
    e.preventDefault();
    if (!pass || busy) return;
    setBusy(true); setError('');
    try { await (await engine()).openWithPassphrase(slug!, { enc: info.enc, enc_slot: info.enc_slot, size: info.stored_size }, pass); onOpen?.(); }
    catch (err) { setError(/^Wrong key/.test((err as Error)?.message) ? 'That passphrase doesn’t open this file. Check it and try again.' : (err as Error)?.message || 'Try again.'); }
    setBusy(false);
  };
  // Unlocked, and still not readable: its details don't belong to this key, or were damaged.
  const broken = mine && what === 'file' && status === 'open';
  return (
    <section className={compact ? 'flex justify-center rounded-[22px] border border-dashed border-black/15 px-5 py-12 dark:border-white/[0.14]' : 'flex min-h-[70vh] items-center justify-center px-6'}>
      <div className="vbm-inherit flex w-full max-w-[380px] flex-col items-center gap-3 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-[18px] border border-black/[0.08] bg-black/[0.05] dark:border-white/[0.08] dark:bg-white/[0.06]"><Lock size={24} /></span>
        <h1 className="font-serif text-[30px] font-normal leading-tight">{what === 'folder' ? 'This folder is locked' : 'This file is encrypted'}</h1>
        <p className="text-[14px] text-black/60 dark:text-white/60">{broken ? 'It can’t be opened with your key. Reload the page to try again.' : mine ? 'Your passphrase unlocks all your encrypted folders at once. Files are decrypted on this device only.'
          : info?.enc_slot ? 'Enter the passphrase its owner gave you. It’s decrypted on this device only.'
          : 'Its owner hasn’t set a passphrase for it yet, so nobody else can open it. Ask them for one.'}</p>
        {mine && !broken && <PrimaryAction type="button" className="mt-2" disabled={busy} onClick={() => void unlock()}>Unlock</PrimaryAction>}
        {mine && error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
        {!mine && info?.enc_slot && info?.enc && (
          <form className="mt-2 flex w-full flex-col gap-4 text-left" onSubmit={(e) => void open(e)}>
            <PassField id="enc-file-pass" label="File passphrase" value={pass} autoComplete="off" focus error={error} onChange={(v) => { setPass(v); setError(''); }} disabled={busy} />
            <PrimaryAction type="submit" className="vbm-primary" disabled={!pass || busy}>{busy ? 'Opening…' : 'Open file'}</PrimaryAction>
          </form>
        )}
      </div>
    </section>
  );
}
