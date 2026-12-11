import BellToggle from './approved/BellToggle/BellToggle';
import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { LogOut, Calendar, LinkIcon, Lock } from './icons';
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
  onChangeName?: (firstName: string, lastName?: string) => Promise<{ error: { message: string } | null; user?: any }>;
  onRequestPasswordChange?: () => Promise<{ error: { message: string } | null; message?: string }>;
  /** Vault totals shown in the panel. */
  stats?: { usedBytes: number; securePct: number; drops: number };
}

function formatDateWithOrdinal(dateString: string) {
  if (!dateString) return '';
  const date = new Date(dateString);
  const day = date.getDate();
  const month = date.toLocaleString('default', { month: 'long' });
  const year = date.getFullYear();
  const getOrdinal = (n: number) => {
    if (n > 3 && n < 21) return 'th';
    switch (n % 10) {
      case 1: return 'st';
      case 2: return 'nd';
      case 3: return 'rd';
      default: return 'th';
    }
  };
  return `${day}${getOrdinal(day)} ${month} ${year}`;
}

const ProfileMenu: React.FC<ProfileMenuProps> = ({ open, theme, onToggleTheme, onClose, user, onSignOut, onUnlinkTelegram, onLinkTelegram, onChangeName, onRequestPasswordChange, stats }) => {
  const [confirmUnlink, setConfirmUnlink] = React.useState(false);
  const toast = useToast();
  const [uploadAlerts, setUploadAlerts] = React.useState(() => localStorage.getItem('vb-upload-alerts') !== 'off');
  const [unlinking, setUnlinking] = React.useState(false);
  const [isEditingName, setIsEditingName] = React.useState(false);
  const [firstName, setFirstName] = React.useState(user.firstName);
  const [lastName, setLastName] = React.useState(user.lastName);
  const [savingName, setSavingName] = React.useState(false);
  const [requestingPasswordChange, setRequestingPasswordChange] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setIsEditingName(false); // Reset on open
      setFirstName(user.firstName);
      setLastName(user.lastName);
    }
  }, [open, user.email, user.firstName, user.lastName]);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !onChangeName) return;
    setSavingName(true);
    const { error } = await onChangeName(firstName.trim(), lastName.trim());
    setSavingName(false);
    if (error) {
      toast.error(error.message || 'Failed to update name');
    } else {
      toast.success('Profile name updated');
      setIsEditingName(false);
    }
  };

  const handleChangePassword = async () => {
    if (!onRequestPasswordChange) return;
    setRequestingPasswordChange(true);
    const { error, message } = await onRequestPasswordChange();
    setRequestingPasswordChange(false);
    if (error) {
      toast.error(error.message || 'Failed to request password change');
    } else {
      toast.success(message || 'Verification email sent. Check your inbox.');
    }
  };

  React.useEffect(() => {
    if (open) {
      document.body.classList.add('modal-open', 'overflow-hidden');
    } else {
      document.body.classList.remove('modal-open', 'overflow-hidden');
    }
    return () => {
      document.body.classList.remove('modal-open', 'overflow-hidden');
    };
  }, [open]);


  const initials = ((user.firstName?.[0] || '') + (user.lastName?.[0] || '')).toUpperCase() || (user.email?.[0] || '?').toUpperCase();
  const gb = (n: number) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`;
  const row = 'flex items-center gap-3 px-5 py-3.5';
  const ghost = 'h-9 px-3.5 rounded-[11px] border border-black/10 dark:border-white/12 text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-50';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/45 backdrop-blur-[10px]"
          onClick={onClose}
          role="dialog" aria-modal="true" aria-label="Account and settings"
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.97, opacity: 0, y: 6 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="relative w-full max-w-[420px] max-h-[90dvh] overflow-y-auto vb-drop-surface rounded-[24px] border border-black/[0.1] dark:border-white/[0.14] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] text-black dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Identity */}
            <div className="flex items-center gap-3.5 px-5 pt-5 pb-4">
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-gradient-to-b from-[#2a2a31] to-[#141418] border border-white/10 text-[15px] font-semibold text-white">
                {user.photoUrl ? <img src={user.photoUrl} alt="" className="size-full rounded-full object-cover" /> : initials}
              </span>
              {isEditingName ? (
                <form onSubmit={handleSaveName} className="flex-1 min-w-0 flex flex-col gap-2">
                  <div className="flex gap-2">
                    <input aria-label="First name" autoFocus value={firstName} onChange={(e) => setFirstName(e.target.value)} required placeholder="First name"
                      className="min-w-0 flex-1 h-9 rounded-[10px] border border-black/10 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.05] px-2.5 text-[14px]" />
                    <input aria-label="Last name" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Last name"
                      className="min-w-0 flex-1 h-9 rounded-[10px] border border-black/10 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.05] px-2.5 text-[14px]" />
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" disabled={savingName || !firstName.trim()} className="h-8 px-3 rounded-[10px] bg-[#cfc9ff] text-[#0b0a14] text-[12.5px] font-semibold disabled:opacity-50">{savingName ? 'Saving…' : 'Save'}</button>
                    <button type="button" onClick={() => { setIsEditingName(false); setFirstName(user.firstName); setLastName(user.lastName); }} className="h-8 px-3 rounded-[10px] text-[12.5px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]">Cancel</button>
                  </div>
                </form>
              ) : (
                <div className="flex-1 min-w-0 flex flex-col">
                  <span className="flex items-center gap-2 min-w-0">
                    <strong className="font-medium text-[16px] truncate">{`${user.firstName} ${user.lastName ?? ''}`.trim() || 'Your account'}</strong>
                    {onChangeName && <button type="button" onClick={() => setIsEditingName(true)} className="shrink-0 text-[12px] text-[#8f86e6] dark:text-[#cfc9ff] hover:underline">Edit</button>}
                  </span>
                  <span className="text-[13px] text-black/55 dark:text-white/55 truncate">{user.email}</span>
                </div>
              )}
              <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 shrink-0 place-items-center self-start rounded-[9px] bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.1] dark:hover:bg-white/[0.12]">×</button>
            </div>

            {/* Vault */}
            {stats && (
              <div className="mx-5 mb-4 rounded-2xl border border-black/[0.08] dark:border-white/[0.09] p-4 flex flex-col gap-2.5">
                <div className="flex items-baseline justify-between"><strong className="font-medium text-[14px]">{gb(stats.usedBytes)} stored</strong><span className="text-[12.5px] text-black/50 dark:text-white/50">{stats.drops} drops · no limit</span></div>
                <div className="h-2 rounded-full bg-black/[0.08] dark:bg-white/[0.08] overflow-hidden" role="img" aria-label={`${Math.round(stats.securePct)}% in Secure`}>
                  <div className="h-full rounded-full bg-gradient-to-r from-[#8f86e6] to-[#e2deff]" style={{ width: `${Math.min(100, Math.max(0, stats.securePct))}%` }} />
                </div>
                <span className="text-[12.5px] text-black/55 dark:text-white/55">{Math.round(stats.securePct)}% in Secure, the rest in Standard</span>
              </div>
            )}

            <div className="border-t border-black/[0.07] dark:border-white/[0.07] divide-y divide-black/[0.07] dark:divide-white/[0.07]">
              {/* Telegram */}
              <div className={row}>
                <LinkIcon size={16} className="shrink-0 opacity-60" />
                <span className="flex-1 min-w-0 flex flex-col">
                  <span className="text-[14px]">Telegram</span>
                  <span className="text-[12.5px] text-black/50 dark:text-white/50 truncate">{user.telegramLinked ? (user.username ? `Linked as @${user.username}` : 'Linked, Secure uploads on') : 'Link for private Secure storage'}</span>
                </span>
                {!user.telegramLinked && onLinkTelegram && (
                  <button type="button" onClick={() => { onClose(); setTimeout(onLinkTelegram, 150); }} className="h-9 px-3.5 rounded-[11px] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] text-[#0b0a14] text-[13px] font-semibold">Link</button>
                )}
                {user.telegramLinked && onUnlinkTelegram && (confirmUnlink ? (
                  <span className="flex gap-1.5">
                    <button type="button" className={ghost} onClick={() => setConfirmUnlink(false)}>Keep</button>
                    <button type="button" disabled={unlinking} className="h-9 px-3.5 rounded-[11px] text-[13px] text-danger hover:bg-red-500/10 disabled:opacity-50"
                      onClick={async () => { setUnlinking(true); await onUnlinkTelegram(); setUnlinking(false); setConfirmUnlink(false); onClose(); }}>{unlinking ? 'Unlinking…' : 'Unlink'}</button>
                  </span>
                ) : <button type="button" className={ghost} onClick={() => setConfirmUnlink(true)}>Unlink</button>)}
              </div>
              {confirmUnlink && <p className="px-5 py-3 text-[12.5px] text-black/60 dark:text-white/60">Secure uploads stop, and your Secure files stay unavailable until you link again.</p>}

              {/* Alerts */}
              <div className={row}>
                <span className="flex-1 flex flex-col">
                  <span className="text-[14px]">Upload completion alerts</span>
                  <span className="text-[12.5px] text-black/50 dark:text-white/50">A notification when a long upload finishes</span>
                </span>
                <BellToggle badge={false} offLabel="Off" onLabel="On" label="Upload completion alerts" size="sm" pressed={uploadAlerts} onChange={(pressed) => {
                  setUploadAlerts(pressed);
                  localStorage.setItem('vb-upload-alerts', pressed ? 'on' : 'off');
                }} />
              </div>

              {/* Account */}
              <div className={row}>
                <span className="flex-1 text-[14px]">Appearance · {theme === 'dark' ? 'Dark' : 'Light'}</span>
                <button type="button" aria-label="Change theme" onClick={onToggleTheme} className={ghost}>Use {theme === 'dark' ? 'light' : 'dark'}</button>
              </div>
              {user.createdAt && (
                <div className={row}>
                  <Calendar size={16} className="shrink-0 opacity-60" />
                  <span className="flex-1 text-[14px]">Member since</span>
                  <span className="text-[13px] text-black/55 dark:text-white/55">{formatDateWithOrdinal(user.createdAt)}</span>
                </div>
              )}
              {onRequestPasswordChange && (
                <div className={row}>
                  <Lock size={16} className="shrink-0 opacity-60" />
                  <span className="flex-1 text-[14px]">Password</span>
                  <button type="button" onClick={handleChangePassword} disabled={requestingPasswordChange} className={ghost}>{requestingPasswordChange ? 'Sending link…' : 'Change'}</button>
                </div>
              )}
              <div className={row}>
                <LogOut size={16} className="shrink-0 opacity-60" />
                <span className="flex-1 text-[14px]">Sign out of VoidBox</span>
                <button type="button" onClick={onSignOut} className={ghost}>Sign out</button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default ProfileMenu;
