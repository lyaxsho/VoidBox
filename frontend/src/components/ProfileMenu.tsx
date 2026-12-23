import React from 'react';
import BellToggle from './approved/BellToggle/BellToggle';
import JellyRadio from './approved/JellyRadio/JellyRadio';
import Modal from './Modal';
import { PrimaryAction } from './approved/controls';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import { Bell, Calendar, Code, KeyRound, LogOut, Moon, Send, Sun, FolderOpen } from './icons';
import TelegramFilesGroup from './TelegramFilesGroup';
import EncryptionGroup from './EncryptionGroup';
import OrganisationDialog from './OrganisationDialog';
import { Link as RouterLink } from 'react-router-dom';
import { useToast } from './Toast';

interface ProfileMenuProps {
  open: boolean;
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
  /** Vault totals shown in the panel. */
  stats?: { usedBytes: number; secureBytes: number; drops: number };
}

function formatDateWithOrdinal(dateString: string) {
  if (!dateString) return '';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.getDate();
  const suffix = day > 3 && day < 21 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] ?? 'th';
  return `${day}${suffix} ${date.toLocaleString('default', { month: 'long' })} ${date.getFullYear()}`;
}

const formatBytes = (n: number) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(n >= 100 * 1024 ** 2 ? 0 : 1)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`;

const ProfileMenu: React.FC<ProfileMenuProps> = ({
  open, theme, onToggleTheme, onClose, user, onSignOut, onUnlinkTelegram, onLinkTelegram, onChangeName, onRequestPasswordChange, stats,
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
    if (!open) return;
    setEditing(false);
    setConfirmUnlink(false);
    setNameError('');
    setFirstName(user.firstName);
    setLastName(user.lastName);
  }, [open, user.firstName, user.lastName]);

  if (!open) return null;

  const fullName = `${user.firstName} ${user.lastName ?? ''}`.trim() || 'Your account';
  const initials = ((user.firstName?.[0] || '') + (user.lastName?.[0] || '')).toUpperCase() || (user.email?.[0] || '?').toUpperCase();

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

  const used = stats?.usedBytes ?? 0;
  const secure = Math.min(used, stats?.secureBytes ?? 0);
  const standard = Math.max(0, used - secure);
  const securePct = used ? Math.round((secure / used) * 100) : 0;

  return (
    <Modal label="Account" onClose={onClose} className="vbm-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />

        {editing ? (
          <form
            onSubmit={handleSaveName}
            className="vbm-stack pr-10"
            // Esc cancels the edit only; the next Esc closes the sheet.
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || savingName) return;
              e.preventDefault();
              e.stopPropagation();
              cancelEdit();
            }}
          >
            <div className="flex items-center gap-3.5">
              <span className="vbm-avatar">{user.photoUrl ? <img src={user.photoUrl} alt="" className="size-full object-cover" /> : initials}</span>
              <div className="min-w-0 flex flex-col">
                <span className="vbm-label !mb-0">Edit your name</span>
                <span className="vbm-sub truncate">{user.email}</span>
              </div>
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
            <div className="flex gap-2 justify-end">
              <button type="button" className="vbm-btn sm" onClick={cancelEdit} disabled={savingName}>Cancel</button>
              <PrimaryAction type="submit" className="vbm-primary-sm" disabled={savingName || !firstName.trim()}>{savingName ? 'Saving…' : 'Save name'}</PrimaryAction>
            </div>
          </form>
        ) : (
          <div className="flex items-center gap-3.5 pr-10">
            <span className="vbm-avatar">{user.photoUrl ? <img src={user.photoUrl} alt="" className="size-full object-cover" /> : initials}</span>
            <div className="flex-1 min-w-0 flex flex-col">
              <h2 className="vbm-name truncate">{fullName}</h2>
              <span className="vbm-sub truncate">{user.email}</span>
            </div>
            {onChangeName && <button ref={editBtnRef} type="button" className="vbm-btn sm" onClick={() => setEditing(true)}>Edit</button>}
          </div>
        )}

        {stats && (
          <div className="vbm-store">
            <div className="flex items-baseline justify-between gap-3">
              <span className="vbm-store-big">{formatBytes(used)}</span>
              <span className="vbm-sub">stored in {stats.drops} {stats.drops === 1 ? 'drop' : 'drops'}</span>
            </div>
            <div className="vbm-bar" role="img" aria-label={used ? `${securePct}% Secure, ${100 - securePct}% Standard` : 'Nothing stored yet'}>
              {used ? <>
                {secure > 0 && <i className="s" style={{ flexGrow: secure }} />}
                {standard > 0 && <i className="d" style={{ flexGrow: standard }} />}
              </> : <i className="e" />}
            </div>
            <div className="vbm-legend">
              <span><i className="vbm-dot" style={{ background: '#a89de9' }} />Secure <b>{formatBytes(secure)}</b></span>
              <span><i className="vbm-dot" style={{ background: 'var(--vbm-seg)' }} />Standard <b>{formatBytes(standard)}</b></span>
            </div>
          </div>
        )}

        <section className="vbm-group" aria-labelledby="vbm-g-account">
          <h3 id="vbm-g-account" className="vbm-group-label">Account</h3>
          <div className="vbm-list">
            <div className="vbm-row">
              <span className="vbm-ic"><Send size={16} /></span>
              <span className="vbm-row-t">
                <span className="vbm-row-t1">Telegram</span>
                {user.telegramLinked
                  ? <span className="vbm-status on"><span className="vbm-dot" />{user.username ? `Connected as @${user.username}` : 'Connected'}</span>
                  : <span className="vbm-status off"><span className="vbm-dot" />Not connected · needed for Secure uploads</span>}
              </span>
              {!user.telegramLinked && onLinkTelegram && (
                <PrimaryAction type="button" className="vbm-primary-sm" onClick={() => { onClose(); onLinkTelegram(); }}>Link</PrimaryAction>
              )}
              {user.telegramLinked && onUnlinkTelegram && !confirmUnlink && (
                <button type="button" className="vbm-btn sm" onClick={() => setConfirmUnlink(true)}>Unlink</button>
              )}
            </div>
            {confirmUnlink && (
              <div className="vbm-confirm" role="alert">
                <span>Unlink Telegram? Secure uploads stop, and your Secure files can't be opened until you link again.</span>
                <div className="flex gap-2 justify-end">
                  <button type="button" className="vbm-btn sm" autoFocus onClick={() => setConfirmUnlink(false)} disabled={unlinking}>Keep linked</button>
                  <button type="button" className="vbm-btn sm danger" onClick={() => void handleUnlink()} disabled={unlinking}>{unlinking ? 'Unlinking…' : 'Unlink'}</button>
                </div>
              </div>
            )}
            {user.createdAt && formatDateWithOrdinal(user.createdAt) && (
              <div className="vbm-row">
                <span className="vbm-ic"><Calendar size={16} /></span>
                <span className="vbm-row-t"><span className="vbm-row-t1">Member since</span></span>
                <span className="vbm-sub">{formatDateWithOrdinal(user.createdAt)}</span>
              </div>
            )}
          </div>
        </section>

        {user.telegramLinked && <TelegramFilesGroup />}
        <EncryptionGroup />

        <section className="vbm-group" aria-labelledby="vbm-g-prefs">
          <h3 id="vbm-g-prefs" className="vbm-group-label">Preferences</h3>
          <div className="vbm-list">
            <div className="vbm-row">
              <span className="vbm-ic"><Bell size={16} /></span>
              <span className="vbm-row-t">
                <span className="vbm-row-t1">Upload alerts</span>
                <span className="vbm-row-t2">Notify me when a long upload finishes</span>
              </span>
              <BellToggle badge={false} offLabel="Off" onLabel="On" label="Upload alerts" size="sm" color="var(--vbm-muted)" background="var(--vbm-chip)"
                onColor="var(--vbm-accent-ink)" onBackground="var(--vbm-accent-tint)" pressed={uploadAlerts} onChange={(pressed) => {
                setUploadAlerts(pressed);
                localStorage.setItem('vb-upload-alerts', pressed ? 'on' : 'off');
              }} />
            </div>
            <div className="vbm-row">
              <span className="vbm-ic">{theme === 'dark' ? <Moon size={16} /> : <Sun size={16} />}</span>
              <span className="vbm-row-t"><span className="vbm-row-t1">Appearance</span></span>
              <JellyRadio
                ariaLabel="Appearance"
                className="vbm-theme"
                size="sm"
                gap={2}
                radius={9}
                swell={0.012} shrink={0.008} barge={0} jelly={0.45} bounce={0.12}
                chipColor="transparent"
                activeColor="var(--vbm-surface)"
                textColor="var(--vbm-muted)"
                activeTextColor="var(--vbm-ink)"
                value={theme}
                onChange={(value) => { if (value !== theme) onToggleTheme(); }}
                items={[
                  { value: 'dark', label: 'Dark', icon: <Moon size={14} /> },
                  { value: 'light', label: 'Light', icon: <Sun size={14} /> },
                ]}
              />
            </div>
          </div>
        </section>

        {onRequestPasswordChange && (
          <section className="vbm-group" aria-labelledby="vbm-g-sec">
            <h3 id="vbm-g-sec" className="vbm-group-label">Security</h3>
            <div className="vbm-list">
              <div className="vbm-row">
                <span className="vbm-ic"><KeyRound size={16} /></span>
                <span className="vbm-row-t">
                  <span className="vbm-row-t1">Password</span>
                  {passwordState === 'sent'
                    ? <span className="vbm-row-t2" style={{ color: 'var(--vbm-accent-ink)' }} role="status">Link sent to {user.email}</span>
                    : <span className="vbm-row-t2">We email you a link to set a new one</span>}
                </span>
                <button type="button" className="vbm-btn sm" onClick={() => void handleChangePassword()} disabled={passwordState !== 'idle'}>
                  {passwordState === 'sending' ? 'Sending…' : passwordState === 'sent' ? 'Sent' : 'Change'}
                </button>
              </div>
            </div>
          </section>
        )}

        <button type="button" onClick={() => setOrgOpen(true)} className="vbm-chip mt-4 !h-12 w-full text-left">
          <FolderOpen size={16} /><span>Organisation<small className="block vbm-row-t2 leading-tight">Export or import folders, stars, tags, saved searches</small></span>
        </button>
        {orgOpen && <OrganisationDialog onClose={() => setOrgOpen(false)} onImported={() => window.dispatchEvent(new Event('vb-files-changed'))} />}
        <RouterLink to="/settings/developer" onClick={onClose} className="vbm-chip mt-2 !h-12 no-underline text-inherit">
          <Code size={16} /><span>Developer<small className="block vbm-row-t2 leading-tight">Access tokens and API docs</small></span>
        </RouterLink>

        <div className="vbm-signout">
          <span className="vbm-sub">Signed in on this device</span>
          <button type="button" className="vbm-btn" onClick={onSignOut}><LogOut size={16} />Sign out</button>
        </div>
      </ModalPanel>
    </Modal>
  );
};

export default ProfileMenu;
