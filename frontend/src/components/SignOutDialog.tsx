import { useState } from 'react';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { Check, Copy, FileText } from './icons';
import { copyText } from './ShareLinks';
import type { UnsavedNote } from '../lib/signOutGuard';

/** Before a sign-out that would delete a note for a locked encrypted folder. */
export default function SignOutDialog({ note, onSignOut, onClose }: { note: UnsavedNote; onSignOut: () => void; onClose: () => void }) {
  const [state, setState] = useState<'ask' | 'saving' | 'saved'>('ask');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const busy = state === 'saving';
  const save = async () => {
    setState('saving'); setError('');
    const wrong = await note.save().catch((e: Error) => e.message || 'The note wasn’t saved. Try again, or copy the text.');
    setState(wrong === '' ? 'saved' : 'ask');
    if (wrong) setError(wrong);
  };
  const saved = state === 'saved';
  return (
    <Modal label={saved ? `Saved in ${note.folder}` : 'Your note isn’t saved'} onClose={() => { if (!busy) onClose(); }} className="vbm-dialog vbm-narrow">
      <ModalPanel className="vbm">
        {!busy && <CloseButton onClick={onClose} />}
        <div className="flex flex-col items-center text-center mb-[22px]" role={saved ? 'status' : undefined}>
          <span className={saved ? 'vbm-ok' : 'vbm-mark'}>{saved ? <Check size={22} /> : <FileText size={22} />}</span>
          <h2 className="vbm-h mt-2.5 [overflow-wrap:anywhere]">{saved ? `Saved in ${note.folder}` : 'Your note isn’t saved'}</h2>
          <p className="vbm-sub mt-1.5 [overflow-wrap:anywhere]">
            {saved ? 'Your note is encrypted and in your vault.'
              : <>{note.title ? <b>“{note.title.length > 80 ? `${note.title.slice(0, 80)}…` : note.title}”</b> : 'It'} is for your encrypted folder <b>{note.folder}</b>, {note.locked ? 'which is locked, so it can’t be kept for later' : 'and couldn’t be kept for later'}. Signing out deletes it.</>}
          </p>
        </div>
        <div className="vbm-stack !gap-2.5">
          {saved ? (<>
            <PrimaryAction type="button" className="vbm-primary" onClick={onSignOut}>Sign out</PrimaryAction>
            <button type="button" className="vbm-btn full" onClick={onClose}>Stay signed in</button>
          </>) : (<>
            <PrimaryAction type="button" className="vbm-primary" disabled={busy} onClick={() => void save()}>
              {busy ? <><span className="vbm-spin" aria-hidden="true" />Saving…</> : <span className="truncate">{note.locked ? `Unlock ${note.folder} and save` : `Save in ${note.folder}`}</span>}
            </PrimaryAction>
            {error && <FieldError>{error}</FieldError>}
            <button type="button" className="vbm-btn full" disabled={busy} onClick={async () => { if (await copyText(note.text)) setCopied(true); else setError('Couldn’t copy the text. Go back to the note and copy it there.'); }}>
              {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Text copied' : 'Copy the text'}
            </button>
            <button type="button" className="vbm-btn full danger" disabled={busy} onClick={onSignOut}>Sign out and delete it</button>
          </>)}
        </div>
      </ModalPanel>
    </Modal>
  );
}
