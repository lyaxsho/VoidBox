import { useEffect, useState } from 'react';
import { Database, Download, RefreshCw } from './icons';
import { relativeTime } from './DropsList';
import { AccountCard, AccountRow } from './AccountParts';
import { FieldError } from './ModalKit';
import { useToast } from './Toast';
import TelegramImportDialog from './TelegramImportDialog';
import { loadTelegramStatus, rebuildFromTelegram, syncTelegram, useTelegramFiles, type Rebuild } from '../lib/telegramFiles';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
function rebuildText(r: Rebuild | null) {
  if (!r) return 'Bring back drops missing here but still in your channel';
  if (r.state === 'running') return `Reading your channel… ${n(r.scanned, 'message')} so far`;
  if (r.state === 'failed') return 'Stopped before the end. You can run it again.';
  const found = r.restored + r.added;
  return `${found ? `${n(found, 'drop')} brought back` : 'Nothing was missing'}${r.incomplete ? ` · ${n(r.incomplete, 'file')} had parts missing` : ''}${r.unlabelled ? ` · ${n(r.unlabelled, 'old upload')} without a name left alone` : ''}`;
}

/** Account → Telegram files: sync the VoidBox channel, import from other chats, rebuild lost drops. */
export default function TelegramFilesGroup() {
  const toast = useToast();
  const { syncing, syncedAt, rebuild } = useTelegramFiles();
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [starting, setStarting] = useState(false);
  useEffect(() => { loadTelegramStatus().catch(() => {}); }, []);

  const sync = async () => {
    setError('');
    try {
      const r = await syncTelegram(true);
      const parts = [r.added && `${n(r.added, 'new file')}`, r.missing && `${n(r.missing, 'drop')} deleted in Telegram`].filter(Boolean);
      toast.success(parts.length ? parts.join(' · ') : 'Up to date with Telegram');
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't sync. Try again."); }
  };
  const runRebuild = async () => {
    setError(''); setStarting(true);
    try { await rebuildFromTelegram(); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't start. Try again."); } finally { setStarting(false); }
  };
  const rebuilding = rebuild?.state === 'running';

  return (
    <AccountCard title="Telegram files">
      <AccountRow icon={RefreshCw} title="Sync your channel" text={`Files you post in VoidBox Drive show up here.${syncedAt ? ` Synced ${relativeTime(syncedAt).toLowerCase()}.` : ''}`}>
        <button type="button" className="vbm-btn sm" disabled={syncing || rebuilding} onClick={() => void sync()}>{syncing ? 'Syncing…' : 'Sync'}</button>
      </AccountRow>
      <AccountRow icon={Download} title="Import from a chat" text="Saved Messages, channels and groups">
        <button type="button" className="vbm-btn sm" aria-label="Choose a chat to import from" onClick={() => setImporting(true)}>Choose</button>
      </AccountRow>
      <AccountRow icon={Database} title="Rebuild from Telegram" text={<span role="status">{rebuildText(rebuild)}</span>}>
        <button type="button" className="vbm-btn sm" disabled={rebuilding || starting || syncing} onClick={() => void runRebuild()}>{rebuilding || starting ? 'Working…' : 'Rebuild'}</button>
      </AccountRow>
      {(error || rebuild?.state === 'failed') && <FieldError>{error || rebuild?.error || "Telegram didn't answer. Try again in a moment."}</FieldError>}
      {importing && <TelegramImportDialog folder={null} onClose={() => setImporting(false)} />}
    </AccountCard>
  );
}
