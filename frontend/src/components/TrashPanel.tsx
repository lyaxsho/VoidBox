import { Trash2, RefreshCw, X, FileText } from './icons';
import { useEffect, useState } from 'react';
import { trashRequest } from '../lib/trash';
import { useVaultRows } from '../lib/vault';
import type { FileItem } from '../types';
import Modal from './Modal';
import { DeleteHold } from './approved/controls';

type Entry = { slug: string; name: string; trashed_at: string };

const NONE: Entry[] = [];

export default function TrashPanel({ close, restore }: {
  close: () => void;
  restore: (selection: { slug: string }) => Promise<void>;
}) {
  const [rows, setEntries] = useState<Entry[]>();
  const named = useVaultRows((rows ?? NONE) as unknown as FileItem[]) as unknown as Entry[];
  const entries = rows && named;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  useEffect(() => {
    let live = true;
    trashRequest<{ files: Entry[] }>('?lite=1').then(data => { if (live) setEntries(data.files); })
      .catch(err => { if (live) setError(err.message); });
    return () => { live = false; };
  }, []);
  async function update(slug: string, permanent = false) {
    setBusy(true);
    setError('');
    try {
      if (permanent) await trashRequest('/' + encodeURIComponent(slug), undefined, 'DELETE');
      else await restore({ slug });
      setEntries(items => items?.filter(item => item.slug !== slug));
      setConfirm('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Trash request failed');
    } finally { setBusy(false); }
  }
  const ago = (iso: string) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
  };
  return <Modal label="Trash" onClose={close} wide>
    <section className="w-full rounded-3xl border border-black/[0.08] dark:border-white/[0.09] bg-white p-5 text-neutral-900 dark:bg-[#0c0c0e] dark:text-neutral-100 sm:p-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="font-serif font-normal text-[30px] leading-none">Trash</h2>
          <p className="text-[13.5px] text-black/52 dark:text-white/52">{entries?.length ? `${entries.length} file${entries.length === 1 ? '' : 's'}. Restore or delete permanently.` : 'Files you remove land here first.'}</p>
        </div>
        <button type="button" aria-label="Close Trash" className="grid size-9 flex-none place-items-center rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/[0.07] dark:hover:bg-white/[0.12]" onClick={close}><X size={16} /></button>
      </div>
      {error && <p role="alert" className="mb-3 text-[13.5px] text-danger">{error}</p>}
      {!entries && !error && <p className="py-8 text-center text-[14px] text-black/52 dark:text-white/52">Loading Trash…</p>}
      {entries?.length === 0 && <div className="grid justify-items-center gap-2 rounded-2xl border border-dashed border-black/15 py-10 text-[14px] text-black/52 dark:border-white/15 dark:text-white/52"><Trash2 size={22} />Trash is empty</div>}
      <ul className="max-h-[55vh] space-y-2 overflow-y-auto">
        {entries?.map(entry => <li key={entry.slug} className="rounded-2xl border border-black/[0.08] bg-black/[0.02] px-3.5 py-3 dark:border-white/[0.08] dark:bg-white/[0.035]">
          <div className="flex items-center gap-3">
            <span className="grid size-9 flex-none place-items-center rounded-xl bg-black/[0.05] dark:bg-white/[0.06]"><FileText size={16} /></span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-medium" title={entry.name}>{entry.name}</span>
              <span className="text-[12.5px] text-black/52 dark:text-white/52">Removed {ago(entry.trashed_at)}</span>
            </span>
            <button type="button" className="inline-flex h-9 flex-none items-center gap-1.5 rounded-xl bg-black/[0.05] px-3 text-[13px] font-medium hover:bg-black/[0.09] dark:bg-white/[0.07] dark:hover:bg-white/[0.12]" disabled={busy} onClick={() => void update(entry.slug)}><RefreshCw size={14} />Restore</button>
            <button type="button" aria-label={`Delete ${entry.name} permanently`} title="Delete permanently" aria-expanded={confirm === entry.slug}
              className="grid size-9 flex-none place-items-center rounded-xl text-danger hover:bg-red-500/10" disabled={busy} onClick={() => setConfirm(confirm === entry.slug ? '' : entry.slug)}><Trash2 size={16} /></button>
          </div>
          {confirm === entry.slug && <div className="mt-3 flex items-center gap-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
            <p className="flex-1 text-[13px] text-black/65 dark:text-white/65">Deletes the file and its share link for good.</p>
            <button type="button" className="h-9 rounded-xl px-3 text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]" disabled={busy} onClick={() => setConfirm('')}>Cancel</button>
            <DeleteHold disabled={busy} doneLabel="Deleted" onHold={() => void update(entry.slug, true)}>Hold to delete</DeleteHold>
          </div>}
        </li>)}
      </ul>
    </section>
  </Modal>;
}
