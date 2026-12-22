import React, { useEffect, useRef, useState } from 'react';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel, focusSoon } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { LinkIcon } from './icons';
import { openTransfers, uploadFromLink } from '../lib/transfers';

interface Props {
  onClose: () => void;
  maxBytes: number;
  /** Where it goes, from the Upload page's settings: storage, folder, who can open it. */
  where: string[];
  options: { access?: string; expiry_at?: string; folder_id?: string; notes?: string };
  onTelegramNeeded: () => void;
}

/** "From a link": VoidBox's server fetches the file, so the page can be closed. */
export default function LinkUploadDialog({ onClose, maxBytes, where, options, onTelegramNeeded }: Props) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => focusSoon(() => input.current), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!url.trim()) { setError('Paste the link to a file.'); input.current?.focus(); return; }
    setBusy(true);
    setError('');
    try {
      await uploadFromLink(url.trim(), options);
      onClose();
      openTransfers();
    } catch (err) {
      setBusy(false);
      if ((err as { code?: string }).code === 'telegram_link_required') { onClose(); onTelegramNeeded(); return; }
      setError((err as Error).message);
      input.current?.focus();
    }
  };

  return (
    <Modal label="Upload from a link" onClose={onClose} className="vbm-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <h2 className="vbm-h pr-10">Upload from a link</h2>
        <form onSubmit={submit} noValidate className="mt-5">
          <label className="vbm-label" htmlFor="vb-link-url">Link to the file</label>
          <div className="vbm-field" data-invalid={Boolean(error)} data-busy={busy}>
            <LinkIcon size={16} />
            <input id="vb-link-url" ref={input} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} readOnly={busy}
              onChange={(e) => { setUrl(e.target.value); setError(''); }} placeholder="https://example.com/file.zip"
              aria-invalid={Boolean(error)} aria-describedby={error ? 'vb-link-err' : 'vb-link-help'} />
          </div>
          {error ? <FieldError id="vb-link-err">{error}</FieldError>
            : <p id="vb-link-help" className="vbm-hint">Use a direct link that starts the download, up to {Math.round(maxBytes / 1024 ** 3)} GB. Pages that need a sign-in won’t work.</p>}
          <p className="vbm-sub mt-4">Saves to <b>{where.join(', ')}</b>. You can close VoidBox while it downloads.</p>
          <PrimaryAction type="submit" className="vbm-primary mt-5" disabled={busy}>{busy ? 'Checking the link…' : 'Fetch file'}</PrimaryAction>
        </form>
      </ModalPanel>
    </Modal>
  );
}
