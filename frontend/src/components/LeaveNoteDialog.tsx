import { useState } from 'react';
import Modal from './Modal';
import { FieldError, ModalPanel } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { copyText } from './ShareLinks';
import { Check, Copy } from './icons';

/** Going to another page would lose the text: only when no draft of it could be kept. */
export default function LeaveNoteDialog({ text, locked, onLeave, onStay }: { text: string; /** Its encrypted folder is locked, so a draft can't be sealed. */ locked?: boolean; onLeave: () => void; onStay: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <Modal label="Leave without saving?" onClose={onStay} className="vbm-dialog vbm-narrow">
      <ModalPanel className="vbm">
        <h2 className="vbm-h">Leave without saving?</h2>
        <p className="vbm-sub mt-2 mb-5">This note isn’t saved, and {locked ? 'its folder is locked, so no draft of it was kept' : 'this browser can’t keep a draft of it'}. If you leave, the text is gone.</p>
        <div className="vbm-stack !gap-2.5">
          <PrimaryAction type="button" className="vbm-primary" autoFocus onClick={onStay}>Keep writing</PrimaryAction>
          <button type="button" className="vbm-btn full" onClick={async () => setCopied(await copyText(text))}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Text copied' : 'Copy the text'}</button>
          {copied === false && <FieldError>Couldn’t copy the text. Select it in the note and copy it there.</FieldError>}
          <button type="button" className="vbm-btn full danger" onClick={onLeave}>Leave</button>
        </div>
      </ModalPanel>
    </Modal>
  );
}
