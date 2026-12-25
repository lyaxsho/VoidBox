import React from 'react';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import { Bell, ChevronRight, Code, FolderOpen, KeyRound, Lock, LogOut, Moon, Send, Sun } from './icons';
import { Avatar } from './AccountMenu';
import { AccountCard, AccountRow } from './AccountParts';
import StorageSplit from './StorageSplit';
import Switch from './Switch';
import ThemeChoice from './ThemeChoice';
import TelegramFilesGroup from './TelegramFilesGroup';
import EncryptionGroup from './EncryptionGroup';
import OrganisationDialog from './OrganisationDialog';
import { Link as RouterLink } from 'react-router-dom';
import { useToast } from './Toast';
import { personName } from '../lib/personName';
import { fullDate } from '../lib/dates';
import { useFolders } from '../lib/folders';
import { isLive } from '../lib/folderCopy';
import { useVault, withoutLocked } from '../lib/vault';
import type { FileItem } from '../types';

interface AccountDialogProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onClose: () => void;
  user: {
    firstName: string;
    lastName: string;
    username: string;
    email: string;
    photoUrl: string;
    createdAt: string;
    telegramLinked?: boolean;
  };
  onSignOut: () => void;
  onUnlinkTelegram?: () => Promise<void>;
  onLinkTelegram?: () => void;
  onChangeName?: (firstName: string, lastName?: string) => Promise<{ error: { message: string } | null; user?: unknown }>;
  onRequestPasswordChange?: () => Promise<{ error: { message: string } | null; message?: string }>;
  /** For the storage totals. */
  files: FileItem[];
}

const joinedOn = (d: string) => (Number.isNaN(new Date(d).getTime()) ? '' : fullDate(d));

/** Account, opened from the account menu: who you are, what you store, and how VoidBox behaves. */
const AccountDialog: React.FC<AccountDialogProps> = ({
  theme, onToggleTheme, onClose, user, onSignOut, onUnlinkTelegram, onLinkTelegram, onChangeName, onRequestPasswordChange, files,
}) => {
  const toast = useToast();
  const [confirmUnlink, setConfirmUnlink] = React.useState(false);
  const [unlinking, setUnlinking] = React.useState(false);
  const [orgOpen, setOrgOpen] = React.useState(false);
  const [uploadAlerts, setUploadAlerts] = React.useState(() => localStorage.getItem('vb-upload-alerts') !== 'off');
  const [editing, setEditing] = React.useState(false);
  const [firstName, setFirstName] = React.useState(user.firstName);
  const [lastName, setLastName] = React.useState(user.lastName);
  const [savingName, setSavingName] = React.useState(false);
  const [nameError, setNameError] = React.useState('');
  const [passwordState, setPasswordState] = React.useState<'idle' | 'sending' | 'sent'>('idle');
  const editBtnRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    setEditing(false);
    setConfirmUnlink(false);
    setNameError('');
    setFirstName(user.firstName);
    setLastName(user.lastName);
  }, [user.firstName, user.lastName]);

  // Like the Dashboard: what sits in a locked folder is not counted, and the line below says so.
  const tree = useFolders();
  const { status } = useVault();
  const all = React.useMemo(() => files.filter(isLive), [files]);
  const counted = React.useMemo(() => withoutLocked(all, tree.byId, status), [all, tree.byId, status]);
  const bytes = (secure: boolean) => counted.filter((f) => (f.storage_mode === 'secure') === secure).reduce((n, f) => n + (f.size || 0), 0);

  const person = { first_name: user.firstName, last_name: user.lastName, email: user.email, photo_url: user.photoUrl };

  const cancelEdit = () => {
    setEditing(false);
    setNameError('');
    setFirstName(user.firstName);
    setLastName(user.lastName);
    // The form is gone: put focus back on Edit instead of losing it.
    setTimeout(() => editBtnRef.current?.focus(), 0);
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !onChangeName) { setNameError('Enter a first name.'); return; }
    setSavingName(true);
    setNameError('');
    const { error } = await onChangeName(firstName.trim(), lastName.trim());
    setSavingName(false);
    if (error) { setNameError(error.message || "Couldn't save your name. Try again."); return; }
    toast.success('Name updated');
    setEditing(false);
  };

  const handleChangePassword = async () => {
    if (!onRequestPasswordChange || passwordState !== 'idle') return;
    setPasswordState('sending');
    const { error, message } = await onRequestPasswordChange();
    if (error) {
      setPasswordState('idle');
      toast.error(error.message || "Couldn't send the link. Try again.");
      return;
    }
    setPasswordState('sent');
    toast.success(message || 'Check your inbox for the link.');
  };

  const handleUnlink = async () => {
    if (!onUnlinkTelegram) return;
    setUnlinking(true);
    await onUnlinkTelegram();
    setUnlinking(false);
    setConfirmUnlink(false);
  };

  const joined = user.createdAt && joinedOn(user.createdAt);

  return (
    <Modal label="Account" onClose={onClose} className="vbm-dialog vba-dialog">
      <ModalPanel className="vbm">
        <header className="vba-head"><h2 className="vbm-h">Account</h2><CloseButton onClick={onClose} /></header>
        <div className="vba-body">
          <AccountCard>
            {editing ? (
              <form
                onSubmit={handleSaveName}
                className="vbm-stack vba-you"
                // Esc cancels the edit only; the next Esc closes the window.
                onKeyDown={(e) => {
                  if (e.key !== 'Escape' || savingName) return;
                  e.preventDefault();
                  e.stopPropagation();
                  cancelEdit();
                }}
              >
                <div className="flex items-center gap-4">
                  <Avatar user={person} />
                  <span className="vba-t"><b>Edit your name</b><small>{user.email}</small></span>
                </div>
                <div className="vbm-two">
                  <div>
                    <label className="vbm-label" htmlFor="vbm-acc-first">First name</label>
                    <div className="vbm-field" data-invalid={!!nameError && !firstName.trim()} data-busy={savingName}>
                      <input id="vbm-acc-first" autoFocus autoComplete="given-name" value={firstName} readOnly={savingName} onChange={(e) => setFirstName(e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <label className="vbm-label" htmlFor="vbm-acc-last">Last name</label>
                    <div className="vbm-field" data-busy={savingName}>
                      <input id="vbm-acc-last" autoComplete="family-name" value={lastName} readOnly={savingName} onChange={(e) => setLastName(e.target.value)} />
                    </div>
                  </div>
                </div>
                {nameError && <FieldError>{nameError}</FieldError>}
                <div className="flex justify-end gap-2">
                  <button type="button" className="vbm-btn sm" onClick={cancelEdit} disabled={savingName}>Cancel</button>
                  <button type="submit" className="vbm-btn sm vbl-go" disabled={savingName || !firstName.trim()}>{savingName ? 'Saving…' : 'Save name'}</button>
                </div>
              </form>
            ) : (
              <div className="vba-you flex items-center gap-4">
                <Avatar user={person} />
                <span className="vba-t">
                  <b className="!text-[20px] leading-tight">{personName(person)}</b>
                  <small>{user.email}</small>
                  {joined && <small>Member since {joined}</small>}
                </span>
                {onChangeName && <button ref={editBtnRef} type="button" className="vbm-btn sm" aria-label="Edit your name" onClick={() => setEditing(true)}>Edit</button>}
              </div>
            )}
            <AccountRow icon={Send} title="Telegram" text={user.telegramLinked ? (user.username ? `Connected as @${user.username}` : 'Connected') : 'Not connected. Needed for Secure uploads.'}>
              {!user.telegramLinked && onLinkTelegram && <button type="button" className="vbm-btn sm vbl-go" aria-label="Link Telegram" onClick={() => { onClose(); onLinkTelegram(); }}>Link</button>}
              {user.telegramLinked && onUnlinkTelegram && !confirmUnlink && <button type="button" className="vbm-btn sm" aria-label="Unlink Telegram" onClick={() => setConfirmUnlink(true)}>Unlink</button>}
            </AccountRow>
            {confirmUnlink && (
              <div className="vba-confirm" role="alert">
                <span>Unlink Telegram? Secure uploads stop, and your Secure files can't be opened until you link again.</span>
                <div className="flex justify-end gap-2">
                  <button type="button" className="vbm-btn sm" autoFocus onClick={() => setConfirmUnlink(false)} disabled={unlinking}>Keep linked</button>
                  <button type="button" className="vbm-btn sm danger" onClick={() => void handleUnlink()} disabled={unlinking}>{unlinking ? 'Unlinking…' : 'Unlink'}</button>
                </div>
              </div>
            )}
            {onRequestPasswordChange && (
              <AccountRow icon={KeyRound} title="Password" text={passwordState === 'sent' ? <span role="status" style={{ color: 'var(--vbm-accent-ink)' }}>Link sent to {user.email}</span> : 'We email you a link to set a new one'}>
                <button type="button" className="vbm-btn sm" aria-label={passwordState === 'idle' ? 'Change password' : undefined} onClick={() => void handleChangePassword()} disabled={passwordState !== 'idle'}>
                  {passwordState === 'sending' ? 'Sending…' : passwordState === 'sent' ? 'Sent' : 'Change'}
                </button>
              </AccountRow>
            )}
          </AccountCard>

          <AccountCard title="Storage" side="No limit">
            <StorageSplit small drops={counted.length} parts={[{ label: 'Secure', bytes: bytes(true), color: 'var(--vb-part-2)' }, { label: 'Standard', bytes: bytes(false), color: 'var(--vb-part-4)' }]} />
            {counted.length < all.length && <p className="vbm-sub mt-4 flex items-center gap-2 !text-[13px]"><Lock size={14} aria-hidden="true" />Locked folders aren’t counted.</p>}
          </AccountCard>

          {user.telegramLinked && <TelegramFilesGroup />}
          <EncryptionGroup />

          <AccountCard title="Preferences">
            <AccountRow icon={Bell} title="Upload alerts" text="Notify me when a long upload finishes">
              <Switch label="Upload alerts" on={uploadAlerts} onChange={(on) => { setUploadAlerts(on); localStorage.setItem('vb-upload-alerts', on ? 'on' : 'off'); }} />
            </AccountRow>
            <AccountRow icon={theme === 'dark' ? Moon : Sun} title="Theme" text="Dark or light, on this device"><ThemeChoice theme={theme} onToggle={onToggleTheme} /></AccountRow>
          </AccountCard>

          <AccountCard title="More">
            <button type="button" onClick={() => setOrgOpen(true)} className="vba-row">
              <span className="vba-ic"><FolderOpen size={18} /></span>
              <span className="vba-t"><b>Organisation</b><small>Export or import folders, stars, tags, saved searches</small></span>
              <ChevronRight size={18} />
            </button>
            <RouterLink to="/settings/developer" onClick={onClose} className="vba-row">
              <span className="vba-ic"><Code size={18} /></span>
              <span className="vba-t"><b>Developer</b><small>Command line, access tokens and API docs</small></span>
              <ChevronRight size={18} />
            </RouterLink>
          </AccountCard>
        </div>
        <footer className="vba-foot">
          <span className="vbm-sub">Signed in on this device</span>
          <button type="button" className="vbm-btn" onClick={onSignOut}><LogOut size={16} />Sign out</button>
        </footer>
        {orgOpen && <OrganisationDialog onClose={() => setOrgOpen(false)} onImported={() => window.dispatchEvent(new Event('vb-files-changed'))} />}
      </ModalPanel>
    </Modal>
  );
};

export default AccountDialog;
