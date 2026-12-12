import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Glass from './Glass';
import { Check, FolderOpen, FolderPlus, Home } from './icons';

interface Props {
  open: boolean;
  /** How many items are moving (for the title). */
  count: number;
  folders: string[];
  /** Folder all moving items are already in ('' = My Drops), if they share one. */
  current?: string;
  onClose: () => void;
  /** '' = out of any folder (My Drops). Resolve to close, throw to show the error. */
  onMove: (folder: string) => Promise<void>;
}

/** Drive-style "Move to…" picker: My Drops, every folder, or a new folder made right here. */
const MoveDialog: React.FC<Props> = ({ open, count, folders, current, onClose, onMove }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => { if (open) { setError(''); setBusy(null); setCreating(false); setDraft(''); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const pick = async (folder: string) => {
    if (busy !== null) return;
    setBusy(folder); setError('');
    try { await onMove(folder); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not move'); }
    finally { setBusy(null); }
  };

  const row = 'w-full min-h-11 flex items-center gap-3 rounded-2xl px-3.5 text-left text-[14.5px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-50';

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[9000] flex items-end sm:items-center justify-center sm:p-6 vb-scrim"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={onClose}>
          <motion.div role="dialog" aria-modal="true" aria-labelledby="vb-move-title"
            initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()} className="w-full sm:max-w-sm">
            <Glass radius={28} className="text-black dark:text-white max-sm:!rounded-b-none">
              <div className="p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] flex flex-col gap-3">
                <h2 id="vb-move-title" className="font-serif font-normal text-[26px] leading-none tracking-[-0.02em] px-1">
                  Move {count === 1 ? '1 item' : `${count} items`}
                </h2>
                <div className="max-h-[50dvh] overflow-y-auto flex flex-col gap-0.5 -mx-1 px-1">
                  <button type="button" className={row} disabled={busy !== null || current === ''} onClick={() => void pick('')}>
                    <Home size={18} className="opacity-70" /><span className="flex-1 truncate">My Drops <span className="text-black/45 dark:text-white/45">(no folder)</span></span>
                    {current === '' && <Check size={16} className="opacity-60" aria-label="Current" />}
                  </button>
                  {folders.map((name) => (
                    <button key={name} type="button" className={row} disabled={busy !== null || current === name} onClick={() => void pick(name)}>
                      <FolderOpen size={18} className="opacity-70" /><span className="flex-1 truncate">{name}</span>
                      {current === name ? <Check size={16} className="opacity-60" aria-label="Current" /> : busy === name && <span className="text-[12px] opacity-60">Moving…</span>}
                    </button>
                  ))}
                </div>
                {creating ? (
                  <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const n = draft.trim(); if (!n) return; if (folders.includes(n)) { setError('A folder with that name already exists.'); return; } void pick(n); }}>
                    <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} placeholder="New folder name" aria-label="New folder name"
                      className="flex-1 min-w-0 h-11 px-4 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/12 text-[15px]" />
                    <button type="submit" disabled={!draft.trim() || busy !== null} className="h-11 px-4 rounded-full bg-black text-white dark:bg-white dark:text-black text-sm font-semibold disabled:opacity-40">Move</button>
                  </form>
                ) : (
                  <button type="button" className={row} onClick={() => setCreating(true)}><FolderPlus size={18} className="opacity-70" />New folder…</button>
                )}
                {error && <p role="alert" className="text-danger text-sm px-1">{error}</p>}
                <button type="button" onClick={onClose} className="h-11 rounded-full border border-black/10 dark:border-white/15 text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">Cancel</button>
              </div>
            </Glass>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default MoveDialog;
