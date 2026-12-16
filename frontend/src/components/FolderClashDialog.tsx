import { useState } from 'react';
import Modal from './Modal';
import { CloseButton, ModalPanel } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { Check } from './icons';

export interface ClashChoice { mode: 'keep_both' | 'merge'; dup: 'skip' | 'keep_both'; applyAll: boolean }

interface Props {
  /** Folder being uploaded. */
  name: string;
  /** Where it goes ("My Drops", "Labs"). */
  where: string;
  /** "Trip 2026 (2)" from the server. */
  suggested: string;
  /** Other folders in the same upload whose names are taken too. */
  others: number;
  onDone: (choice: ClashChoice | null) => void;
}

/** "Trip 2026" already exists: Keep both (default) or Merge, then Skip / Keep both for same-named files. Bottom sheet on phones (modals.css). */
export default function FolderClashDialog({ name, where, suggested, others, onDone }: Props) {
  const [mode, setMode] = useState<'keep_both' | 'merge'>('keep_both');
  const [dup, setDup] = useState<'skip' | 'keep_both'>('skip');
  const [applyAll, setApplyAll] = useState(true);
  const opt = (on: boolean) => 'w-full text-left flex gap-3 items-start rounded-2xl px-3.5 py-[13px] mt-2.5 border transition-colors '
    + (on ? 'border-[var(--vbm-accent-edge)] bg-[var(--vbm-accent-tint)]' : 'border-[var(--vbm-field-edge)] hover:bg-[var(--vbm-chip)]');
  const rad = (on: boolean) => <span aria-hidden="true" className={'mt-px size-[18px] flex-none rounded-full border-[1.5px] grid place-items-center '
    + (on ? 'border-[var(--vbm-accent-ink)]' : 'border-[var(--vbm-field-edge)]')}>{on && <span className="size-2 rounded-full bg-[var(--vbm-accent-ink)]" />}</span>;
  const code = 'font-mono text-[12px] text-[var(--vbm-ink)]';

  return (
    <Modal label={`“${name}” already exists`} onClose={() => onDone(null)} className="vbm-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={() => onDone(null)} />
        <h2 className="vbm-h pr-10 [overflow-wrap:anywhere]">“{name}” already exists</h2>
        <p className="vbm-sub mt-1 [overflow-wrap:anywhere]">A folder named “{name}” already exists in {where}.</p>

        <div role="radiogroup" aria-label="What to do" className="mt-2">
          <button type="button" role="radio" aria-checked={mode === 'keep_both'} className={opt(mode === 'keep_both')} onClick={() => setMode('keep_both')}>
            {rad(mode === 'keep_both')}
            <span className="min-w-0"><b className="block font-medium text-[14px]">Keep both</b>
              <span className="block text-[12.5px] text-[var(--vbm-muted)]">Upload as a new folder, <code className={code}>{suggested}</code></span></span>
          </button>
          <div className={opt(mode === 'merge')}>
            <button type="button" role="radio" aria-checked={mode === 'merge'} className="contents" onClick={() => setMode('merge')}>
              {rad(mode === 'merge')}
            </button>
            <span className="min-w-0 flex-1">
              <button type="button" tabIndex={-1} className="text-left block w-full" onClick={() => setMode('merge')}>
                <b className="block font-medium text-[14px]">Merge into existing</b>
                <span className="block text-[12.5px] text-[var(--vbm-muted)]">Add the files to the folder that’s already there. Subfolders merge too.</span>
              </button>
              {mode === 'merge' && (<>
                <span className="block mt-3 text-[12.5px]">If a file with the same name is already there</span>
                <span role="radiogroup" aria-label="Same-named files" className="inline-flex p-[3px] gap-0.5 mt-2.5 rounded-[11px] border border-[var(--vbm-field-edge)]">
                  {([['skip', 'Skip it'], ['keep_both', 'Keep both']] as const).map(([v, label]) => (
                    <button key={v} type="button" role="radio" aria-checked={dup === v} onClick={() => setDup(v)}
                      className={'h-[30px] px-3 rounded-lg text-[12.5px] ' + (dup === v ? 'bg-[var(--vbm-surface)] text-[var(--vbm-ink)] shadow-[0_0_0_1px_var(--vbm-field-edge)]' : 'text-[var(--vbm-muted)] hover:text-[var(--vbm-ink)]')}>
                      {label}
                    </button>
                  ))}
                </span>
                <span className="block mt-1.5 text-[12.5px] text-[var(--vbm-muted)]">Keep both saves it as <code className={code}>DSC02113 (2).jpg</code>. Nothing is ever overwritten.</span>
              </>)}
            </span>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {others > 0 ? (
            <label className="inline-flex items-center gap-2 text-[13px] text-[var(--vbm-muted)] cursor-pointer select-none">
              <input type="checkbox" className="sr-only peer" checked={applyAll} onChange={(e) => setApplyAll(e.target.checked)} />
              <span aria-hidden="true" className={'size-[18px] rounded-[6px] border grid place-items-center peer-focus-visible:ring-2 peer-focus-visible:ring-[#a89de9] '
                + (applyAll ? 'bg-[var(--vbm-accent-ink)] border-[var(--vbm-accent-ink)] text-[var(--vbm-surface)]' : 'border-[var(--vbm-field-edge)]')}>
                {applyAll && <Check size={13} strokeWidth={2.4} />}
              </span>
              Same for the other {others} clash{others === 1 ? '' : 'es'}
            </label>
          ) : <span />}
          <span className="flex items-center gap-2.5 ml-auto">
            <button type="button" className="vbm-btn" onClick={() => onDone(null)}>Cancel</button>
            <PrimaryAction type="button" autoFocus className="vbm-primary-auto" onClick={() => onDone({ mode, dup, applyAll: others > 0 && applyAll })}>Upload</PrimaryAction>
          </span>
        </div>
      </ModalPanel>
    </Modal>
  );
}
