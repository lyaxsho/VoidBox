import { useEffect, useState } from 'react';
import { Database, Download, RefreshCw } from './icons';
import { relativeTime } from './DropsList';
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
    <section className="vbm-group" aria-labelledby="vbm-g-tg">
      <h3 id="vbm-g-tg" className="vbm-group-label">Telegram files</h3>
      <div className="vbm-list">
        <div className="vbm-row">
          <span className="vbm-ic"><RefreshCw size={16} className={syncing ? 'animate-spin' : ''} /></span>
          <span className="vbm-row-t">
            <span className="vbm-row-t1">Sync your channel</span>
            <span className="vbm-row-t2">Files you post in VoidBox Drive show up here.{syncedAt ? ` Synced ${relativeTime(syncedAt).toLowerCase()}.` : ''}</span>
          </span>
          <button type="button" className="vbm-btn sm shrink-0" disabled={syncing || rebuilding} onClick={() => void sync()}>{syncing ? 'Syncing…' : 'Sync'}</button>
        </div>
        <div className="vbm-row">
          <span className="vbm-ic"><Download size={16} /></span>
          <span className="vbm-row-t">
            <span className="vbm-row-t1">Import from a chat</span>
            <span className="vbm-row-t2">Saved Messages, channels and groups</span>
          </span>
          <button type="button" className="vbm-btn sm shrink-0" onClick={() => setImporting(true)}>Choose</button>
        </div>
        <div className="vbm-row">
          <span className="vbm-ic"><Database size={16} /></span>
          <span className="vbm-row-t">
            <span className="vbm-row-t1">Rebuild from Telegram</span>
            <span className="vbm-row-t2" role="status">{rebuildText(rebuild)}</span>
          </span>
          <button type="button" className="vbm-btn sm shrink-0" disabled={rebuilding || starting || syncing} onClick={() => void runRebuild()}>{rebuilding || starting ? 'Working…' : 'Rebuild'}</button>
        </div>
      </div>
      {(error || rebuild?.state === 'failed') && <FieldError>{error || rebuild?.error || "Telegram didn't answer. Try again in a moment."}</FieldError>}
      {importing && <TelegramImportDialog folder={null} onClose={() => setImporting(false)} />}
    </section>
  );
}
