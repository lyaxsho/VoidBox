import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Glass from './Glass';
import RenameNotes from './RenameNotes';
import { nameProblem, tidyName, typeChange } from '../lib/fileName';

interface Props {
  open: boolean;
  initialName?: string;
  onClose: () => void;
  onCreate: (name: string) => Promise<void> | void;
  /** Reused for renaming files: own title and button; checks the name and selects it without its extension. */
  title?: string;
  submitLabel?: string;
  selectBaseName?: boolean;
}

/** Small glass dialog for naming a new folder. Enter creates, Escape closes. */
const NewFolderDialog: React.FC<Props> = ({ open, initialName, onClose, onCreate, title, submitLabel, selectBaseName }) => {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const problem = selectBaseName ? nameProblem(name) : null;
  const newType = selectBaseName && !!name.trim() && !!typeChange(initialName ?? '', name);

  useEffect(() => {
    if (open) {
      setError('');
      setName(initialName ?? '');
      setTimeout(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        if (selectBaseName && initialName) {
          const dot = initialName.lastIndexOf('.');
          input.setSelectionRange(0, dot > 0 ? dot : initialName.length);
        } else input.select();
      }, 30);
    }
  }, [open, initialName, selectBaseName]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = selectBaseName ? tidyName(name) : name.trim();
    if (!n || busy || problem) return;
    setBusy(true);
    setError('');
    try {
      await onCreate(n);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save folder');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[9000] flex items-center justify-center p-6 vb-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="vb-new-folder-title"
            initial={{ opacity: 0, y: 12, scale: 0.98, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm"
          >
            <Glass radius={28} className="text-black dark:text-white">
              <form onSubmit={submit} className="p-7 flex flex-col gap-5">
                <h2 id="vb-new-folder-title" className="font-serif font-normal text-[28px] leading-none tracking-[-0.02em]">{title ?? (initialName === undefined ? 'New folder' : 'Rename folder')}</h2>
                <label className="flex flex-col gap-2 text-[13px] text-black/55 dark:text-white/55">
                  Name
                  <input
                    ref={inputRef}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={selectBaseName ? undefined : 60}
                    aria-describedby={selectBaseName ? 'vb-rename-dialog-notes' : undefined}
                    aria-invalid={!!problem}
                    placeholder={selectBaseName ? 'File name' : 'Semester 3'}
                    className="h-12 px-4 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/12 text-[15px] text-black dark:text-white placeholder-black/30 dark:placeholder-white/30 focus:border-black/30 dark:focus:border-white/35"
                  />
                </label>
                {selectBaseName && <RenameNotes from={initialName ?? ''} to={name} id="vb-rename-dialog-notes" />}
                {error && <p role="alert" className="text-danger text-sm">{error}</p>}
                <div className="flex gap-2.5">
                  <button type="button" onClick={onClose} className="flex-1 h-11 rounded-full border border-black/10 dark:border-white/15 text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
                    Cancel
                  </button>
                  <button type="submit" disabled={!name.trim() || busy || !!problem} className="flex-1 h-11 rounded-full bg-black text-white dark:bg-white dark:text-black text-sm font-semibold disabled:opacity-40">
                    {busy ? 'Saving…' : newType ? 'Rename anyway' : submitLabel ?? (initialName === undefined ? 'Create folder' : 'Save name')}
                  </button>
                </div>
              </form>
            </Glass>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default NewFolderDialog;
