import './modals.css';
import DropActionsPopup, { dropActionClass } from './DropActionsPopup';
import ThemeChoice from './ThemeChoice';
import { initials, personName } from '../lib/personName';
import { LogOut, Moon, Settings, Sun, Zap } from './icons';

interface AccountUser { first_name?: string; last_name?: string; email?: string; photo_url?: string }

/** Your picture, or your initials. */
export function Avatar({ user, className = '' }: { user: AccountUser; className?: string }) {
  return <span className={`vbm-avatar ${className}`}>{user.photo_url ? <img src={user.photo_url} alt="" className="size-full object-cover" /> : initials(user)}</span>;
}

const row = `${dropActionClass} !h-11 lg:!h-10 !text-[13.5px]`;
const Line = () => <div role="separator" className="mx-1 my-1 h-px bg-black/[0.09] dark:bg-white/[0.11]" />;

/** What your picture opens: the account window, the theme and signing out, one press away. */
export default function AccountMenu({ anchor, user, theme, onToggleTheme, onClose, onOpen, onShortcuts, onSignOut }: {
  anchor: HTMLButtonElement;
  user: AccountUser;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onClose: () => void;
  onOpen: () => void;
  onShortcuts: () => void;
  onSignOut: () => void;
}) {
  const keyboard = window.matchMedia('(min-width: 1024px)').matches;
  // Focus goes back to the picture first, so a window opened from here returns it there when it closes.
  const go = (run: () => void) => () => { anchor.focus({ preventScroll: true }); onClose(); run(); };
  return (
    <DropActionsPopup anchor={anchor} close={onClose} label="Account">
      <div className="flex w-[246px] items-center gap-2.5 px-2 pb-2 pt-1.5">
        <Avatar user={user} className="!size-[38px] !text-[13.5px] !shadow-none" />
        <span className="flex min-w-0 flex-1 flex-col">
          <b className="truncate text-[13.5px] font-medium">{personName(user)}</b>
          <small className="truncate text-[12px] text-black/60 dark:text-white/60">{user.email}</small>
        </span>
      </div>
      <Line />
      <button type="button" role="menuitem" className={row} onClick={go(onOpen)}><Settings size={15} />Account settings</button>
      {/* They need a keyboard: phones go without. */}
      {keyboard && <button type="button" role="menuitem" className={row} onClick={go(onShortcuts)}><Zap size={15} />Keyboard shortcuts
        <kbd aria-hidden="true" className="ml-auto min-w-[22px] rounded-md border border-black/10 px-1.5 text-center font-sans text-[11px] leading-5 text-black/60 dark:border-white/[0.11] dark:text-white/60">?</kbd></button>}
      <div className={`${row} !cursor-default hover:!bg-transparent`}>{theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}Theme<span className="ml-auto"><ThemeChoice menu theme={theme} onToggle={onToggleTheme} /></span></div>
      <Line />
      <button type="button" role="menuitem" className={`${row} !text-danger`} onClick={go(onSignOut)}><LogOut size={15} />Sign out</button>
    </DropActionsPopup>
  );
}
