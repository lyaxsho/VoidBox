import { useEffect, useState } from 'react';
import { Clock, EyeOff, KeyRound, Lock, ShieldCheck, Trash2 } from './icons';
import { FieldError } from './ModalKit';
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
    <section className="vbm-group" aria-labelledby="vbm-g-enc">
      <h3 id="vbm-g-enc" className="vbm-group-label">Encrypted folders</h3>
      <div className="vbm-list">
        <div className="vbm-row">
          <span className="vbm-ic">{status === 'open' ? <ShieldCheck size={16} /> : <Lock size={16} />}</span>
          <span className="vbm-row-t">
            <span className="vbm-row-t1">{status === 'open' ? 'Unlocked' : status === 'locked' ? 'Locked' : 'Not set up'}</span>
            <span className="vbm-row-t2">{status === 'open' ? 'Readable in this tab until it locks' : status === 'locked' ? 'Your passphrase opens them on this device' : 'Files only you can read, not even VoidBox'}</span>
          </span>
          {on
            ? <button type="button" className="vbm-btn sm shrink-0" onClick={() => (status === 'open' ? void engine().then((e) => e.lock()) : void openVaultDialog('unlock'))}>{status === 'open' ? 'Lock now' : 'Unlock'}</button>
            : <button type="button" className="vbm-btn sm shrink-0" disabled={status === 'unknown'} onClick={() => void openVaultDialog('setup')}>Set up</button>}
        </div>
        {on && <>
          <div className="vbm-row">
            <span className="vbm-ic"><Clock size={16} /></span>
            <span className="vbm-row-t"><label className="vbm-row-t1" htmlFor="enc-lock">Lock when idle</label><span className="vbm-row-t2">Transfers and playback count as use</span></span>
            <select id="enc-lock" className="vbm-select shrink-0" value={settings.minutes} onChange={(e) => change({ ...settings, minutes: Number(e.target.value) })}>
              <option value={5}>5 minutes</option><option value={15}>15 minutes</option><option value={60}>1 hour</option>
            </select>
          </div>
          <div className="vbm-row">
            <span className="vbm-ic"><EyeOff size={16} /></span>
            <span className="vbm-row-t"><span className="vbm-row-t1">Lock when I leave the tab</span><span className="vbm-row-t2">Also when you switch apps on a phone</span></span>
            <button type="button" role="switch" aria-checked={settings.onHide} aria-label="Lock when I leave the tab" className="vbm-btn sm shrink-0" onClick={() => change({ ...settings, onHide: !settings.onHide })}>{settings.onHide ? 'On' : 'Off'}</button>
          </div>
          <div className="vbm-row">
            <span className="vbm-ic"><KeyRound size={16} /></span>
            <span className="vbm-row-t"><span className="vbm-row-t1">Passphrase</span><span className="vbm-row-t2">Files don’t need to be uploaded again</span></span>
            <button type="button" className="vbm-btn sm shrink-0" onClick={() => void openVaultDialog('change')}>Change</button>
          </div>
          <div className="vbm-row">
            <span className="vbm-ic"><ShieldCheck size={16} /></span>
            <span className="vbm-row-t"><span className="vbm-row-t1">Recovery file</span><span className="vbm-row-t2">Without it, a forgotten passphrase means lost files</span></span>
            <button type="button" className="vbm-btn sm shrink-0" onClick={() => void openVaultDialog('recovery')}>Make new</button>
          </div>
          <div className="vbm-row">
            <span className="vbm-ic"><Trash2 size={16} /></span>
            <span className="vbm-row-t"><span className="vbm-row-t1">Turn off</span><span className="vbm-row-t2">Only once no encrypted folder or file is left</span></span>
            <button type="button" className="vbm-btn sm shrink-0" onClick={() => void remove()}>Turn off</button>
          </div>
        </>}
      </div>
      {error && <FieldError>{error}</FieldError>}
    </section>
  );
}
