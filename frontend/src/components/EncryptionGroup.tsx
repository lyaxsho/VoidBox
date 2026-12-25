import { useEffect, useState } from 'react';
import { ChevronDown, Clock, EyeOff, KeyRound, Lock, ShieldCheck, Trash2 } from './icons';
import { AccountCard, AccountRow } from './AccountParts';
import { FieldError } from './ModalKit';
import Switch from './Switch';
import { useToast } from './Toast';
import { engine, loadVault, lockSettings, openVaultDialog, saveLockSettings, useVault } from '../lib/vault';

/** Account → Encrypted folders: set up, lock and unlock, auto-lock, passphrase, recovery file. */
export default function EncryptionGroup() {
  const toast = useToast();
  const { status } = useVault();
  const [settings, setSettings] = useState(lockSettings);
  const [error, setError] = useState('');
  useEffect(() => { loadVault().catch((e) => setError(e.message)); }, []);
  const change = (next: typeof settings) => { setSettings(next); saveLockSettings(next); };
  const remove = async () => {
    setError('');
    try { await (await engine()).removeVault(); toast.success('Encryption turned off'); } catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); }
  };
  const on = status === 'open' || status === 'locked';
  return (
    <AccountCard title="Encrypted folders">
      <AccountRow icon={status === 'open' ? ShieldCheck : Lock} title={status === 'open' ? 'Unlocked' : status === 'locked' ? 'Locked' : 'Not set up'}
        text={status === 'open' ? 'Readable in this tab until it locks' : status === 'locked' ? 'Your passphrase opens them on this device' : 'Files only you can read, not even VoidBox'}>
        {on
          ? <button type="button" className="vbm-btn sm" onClick={() => (status === 'open' ? void engine().then((e) => e.lock()) : void openVaultDialog('unlock'))}>{status === 'open' ? 'Lock now' : 'Unlock'}</button>
          : <button type="button" className="vbm-btn sm" disabled={status === 'unknown'} onClick={() => void openVaultDialog('setup')}>Set up</button>}
      </AccountRow>
      {on && <>
        <AccountRow icon={Clock} title="Lock when idle" text="Transfers and playback count as use" htmlFor="enc-lock">
          <span className="vba-select">
            <select id="enc-lock" value={settings.minutes} onChange={(e) => change({ ...settings, minutes: Number(e.target.value) })}>
              <option value={5}>5 minutes</option><option value={15}>15 minutes</option><option value={60}>1 hour</option>
            </select>
            <ChevronDown size={14} />
          </span>
        </AccountRow>
        <AccountRow icon={EyeOff} title="Lock when I leave the tab" text="Also when you switch apps on a phone">
          <Switch label="Lock when I leave the tab" on={settings.onHide} onChange={(onHide) => change({ ...settings, onHide })} />
        </AccountRow>
        <AccountRow icon={KeyRound} title="Passphrase" text="Files don’t need to be uploaded again">
          <button type="button" className="vbm-btn sm" aria-label="Change passphrase" onClick={() => void openVaultDialog('change')}>Change</button>
        </AccountRow>
        <AccountRow icon={ShieldCheck} title="Recovery file" text="Without it, a forgotten passphrase means lost files">
          <button type="button" className="vbm-btn sm" aria-label="Make a new recovery file" onClick={() => void openVaultDialog('recovery')}>Make new</button>
        </AccountRow>
        <AccountRow icon={Trash2} title="Turn off" text="Only once no encrypted folder or file is left">
          <button type="button" className="vbm-btn sm" aria-label="Turn off encryption" onClick={() => void remove()}>Turn off</button>
        </AccountRow>
      </>}
      {error && <FieldError>{error}</FieldError>}
    </AccountCard>
  );
}
