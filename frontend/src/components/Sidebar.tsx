import MetallicPaint from './approved/MetallicPaint/MetallicPaint';
import { useReducedMotion } from 'framer-motion';
import { IconAction } from './approved/controls';
import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import Glass from './Glass';
import { motion } from 'framer-motion';
import { Home, Upload, FileText, FolderOpen, LogOut, Bell, Info, Plus, User as UserIcon, ChevronLeft, ChevronRight, ChevronDown , Image as ImageIcon } from './icons';
import { useFolders } from '../lib/folders';
import type { FileItem } from '../types';
import { User } from '../hooks/useAuth';
import { PageType } from '../types';
import ThemeToggle from './ThemeToggle';
import { usePendingPage } from '../hooks/usePendingPage';
import { useState } from 'react';

// Upstream Liquid preset; sizing and playback stay tuned for the sidebar.
const liquidLogo = { density: 2.6, softness: 0.1, edgeBend: 0.92, distortion: 0.22, dispersion: 0.45, angle: 70 };

interface SidebarProps {
  currentPage: PageType;
  onPageChange: (page: PageType) => void;
  onSignOut?: () => void;
  isMobile?: boolean;
  isOpen?: boolean;
  onClose?: () => void;
  theme: 'dark' | 'light';
  user?: User | null;
  triggerLoginModal?: () => void;
  toggleTheme?: () => void;
  toggleRef?: React.RefObject<HTMLButtonElement>;
  setProfileOpen?: (open: boolean) => void;
  profileOpen?: boolean;
  onLinkTelegram?: () => void;
  unreadNotificationsCount?: number;
  onNotificationClick?: () => void;
  files?: FileItem[];
  /** @deprecated unused: the folder tree comes from lib/folders.ts. */
  folders?: string[];
  /** Folder id being viewed in My Drops. */
  activeFolder?: string | null;
  /** Folder id. */
  onOpenFolder?: (id: string) => void;
  onNewFolder?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

function formatStored(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onPageChange,
  onSignOut,
  isMobile = false,
  isOpen = true,
  onClose,
  theme,
  user,
  triggerLoginModal,
  toggleTheme,
  toggleRef,
  setProfileOpen,
  profileOpen: propProfileOpen,
  onLinkTelegram,
  unreadNotificationsCount = 0,
  onNotificationClick,
  files = [],
  activeFolder = null,
  onOpenFolder,
  onNewFolder,
  collapsed: railMode = false,
  onToggleCollapse,
}) => {
  const [shownPage, setPending] = usePendingPage(currentPage);
  const reduce = useReducedMotion();
  const tree = useFolders();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!activeFolder) return;
    const up = tree.pathTo(activeFolder).slice(0, -1).map((f) => f.id);
    if (up.some((id) => !expanded.has(id))) setExpanded((s) => new Set([...s, ...up]));
  }, [activeFolder, tree.folders]); // eslint-disable-line react-hooks/exhaustive-deps
  // The logo is rendered with MetallicPaint wherever WebGL2 runs; the plain wordmark is the fallback.
  const [metal] = useState(() => !reduce && typeof document !== 'undefined' && !!document.createElement('canvas').getContext('webgl2'));
  // Rail mode (not pinned): hover or keyboard focus slides the full sidebar over the page.
  // The page keeps its rail margin, so nothing reflows while it is open.
  const [hoverOpen, setHoverOpen] = useState(false);
  // The liquid logo is a WebGL shader: it only moves while the logo is hovered or focused.
  const [logoLive, setLogoLive] = useState(false);
  const hoverTimer = useRef<number>();
  const openSoon = (delay: number) => { window.clearTimeout(hoverTimer.current); hoverTimer.current = window.setTimeout(() => setHoverOpen(true), delay); };
  const closeSoon = (delay: number) => { window.clearTimeout(hoverTimer.current); hoverTimer.current = window.setTimeout(() => setHoverOpen(false), delay); };
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useEffect(() => { if (!railMode) setHoverOpen(false); }, [railMode]);
  const overlay = railMode && (hoverOpen || !!propProfileOpen);
  const collapsed = railMode && !overlay;
  const navItems = [
    { id: 'home' as PageType, icon: Home, label: 'Home' },
    { id: 'upload' as PageType, icon: Upload, label: 'Upload' },
    { id: 'text' as PageType, icon: FileText, label: 'Text' },
    { id: 'library' as PageType, icon: FolderOpen, label: 'My Drops' },
    { id: 'policies' as PageType, icon: Info, label: 'About' },
  ];

  const handleNavClick = (page: PageType) => {
    setPending(page);
    onPageChange(page);
    if (isMobile && onClose) {
      onClose();
    }
  };

  const [, setInternalProfileOpen] = useState(false);
  const setProfileOpenProp = setProfileOpen || setInternalProfileOpen;

  if (isMobile) {
    return (
      <>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 vb-scrim z-40 lg:hidden"
            onClick={onClose}
          />
        )}
        <motion.div
          initial={{ x: -256 }}
          animate={{ x: isOpen ? 0 : -256 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className="fixed left-0 top-0 h-full w-64 bg-white dark:bg-black border-r border-neutral-200 dark:border-neutral-800 z-50 lg:hidden"
        >
          <div className="p-6">
            <button
              type="button"
              onClick={() => handleNavClick('home')}
              className="mb-8 w-10 h-10 rounded-xl flex items-center justify-center"
              aria-label="Go to Home"
            >
              {theme === 'dark' ? (
                <img src="/dark.png" alt="VoidBox" className="w-8 h-8" />
              ) : (
                <img src="/light.png" alt="VoidBox" className="w-8 h-8" />
              )}
            </button>
            <nav className="space-y-2">
              {navItems.map((item, index) => {
                const Icon = item.icon;
                return (
                  <motion.button
                    key={item.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.1 }}
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full flex items-center space-x-3 px-4 py-3 rounded-xl transition-colors ${shownPage === item.id
                      ? 'bg-neutral-900 dark:bg-white text-white dark:text-black'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
                      }`}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <Icon size={20} />
                    <span className="font-medium">{item.label}</span>
                  </motion.button>
                );
              })}
            </nav>
          </div>
          <div className="absolute bottom-6 left-6 right-6">
            {user && onSignOut && (
              <motion.button
                onClick={onSignOut}
                className="w-full flex items-center space-x-3 px-4 py-3 rounded-xl text-neutral-600 dark:text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900/20 transition-colors"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                <LogOut size={20} />
                <span className="font-medium">Sign Out</span>
              </motion.button>
            )}
          </div>
        </motion.div>
      </>
    );
  }

  // Folder tree: top level, each expandable. The path to the open folder starts expanded.
  const folderRows = (parentId: string | null, depth: number): React.ReactNode[] => tree.children(parentId).flatMap((f) => {
    const active = activeFolder === f.id;
    const kids = tree.children(f.id).length > 0;
    const open = expanded.has(f.id);
    const row = (
      <div key={f.id} className="relative flex shrink-0 items-center">
        {kids ? (
          <button type="button" aria-label={open ? `Collapse ${f.name}` : `Expand ${f.name}`} aria-expanded={open}
            onClick={() => setExpanded((s) => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; })}
            className="absolute z-[1] grid size-6 place-items-center rounded-md text-black/45 hover:text-black dark:text-white/45 dark:hover:text-white" style={{ left: 6 + depth * 14 }}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        ) : null}
        <button type="button" data-drop-folder={f.id} data-drop-label={f.name} onClick={() => onOpenFolder?.(f.id)}
          aria-current={active ? 'page' : undefined} title={tree.pathString(f.id).slice(1)}
          className={`vb-side-folder relative flex min-w-0 flex-1 items-center gap-2.5 h-9 pr-3.5 rounded-xl text-[14px] ${active ? 'text-black dark:text-white' : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'}`}
          style={{ paddingLeft: 32 + depth * 14 }}>
          {active && (
            <motion.span layoutId="vb-side-lens" className="absolute inset-0 rounded-xl bg-black/[0.06] dark:bg-white/[0.09]" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />
          )}
          <span className="relative w-2 h-2 shrink-0 rounded-[3px] border border-current opacity-70" />
          <span className="relative truncate">{f.name}</span>
          <span className="relative ml-auto text-xs tabular text-neutral-600 dark:text-neutral-400">{f.drops || ''}</span>
        </button>
      </div>
    );
    return [row, ...(kids && open ? folderRows(f.id, depth + 1) : [])];
  });
  const initials = `${(user?.first_name?.[0] ?? '').toUpperCase()}${(user?.last_name?.[0] ?? '').toUpperCase()}` || 'V';

  function navRow(id: PageType, href: string, Icon: typeof Home, label: string, hint?: string) {
    const active = shownPage === id && !activeFolder;
    return (
      <Link
        to={href}
        onClick={() => setPending(id)}
        aria-current={active ? 'page' : undefined}
        title={collapsed ? label : undefined}
        aria-label={collapsed ? label : undefined}
        className={`vb-rail-link group relative flex items-center gap-3.5 h-[46px] px-[18px] rounded-[15px] text-[14.5px] ${
          active ? 'text-black dark:text-white' : 'text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white'
        }`}
      >
        {active && (
          <motion.span
            layoutId="vb-side-lens"
            className="absolute inset-0 rounded-[15px] bg-gradient-to-b from-black/[0.08] to-black/[0.03] dark:from-white/[0.12] dark:to-white/[0.05] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_0_0_1px_rgba(255,255,255,0.08)]"
            transition={{ type: 'spring', stiffness: 520, damping: 42, mass: 0.8 }}
          />
        )}
        <Icon size={19} className="relative shrink-0" />
        <span aria-hidden={collapsed} className={`vb-sidebar-label relative ${collapsed ? 'opacity-0 -translate-x-2' : 'opacity-100 translate-x-0'}`}>{label}</span>
        {active && !collapsed && <span aria-hidden="true" className={`relative ${hint ? 'order-last ml-2' : 'ml-auto'} w-1.5 h-1.5 rounded-full bg-black dark:bg-white`} />}
        {hint && !collapsed && (
          <kbd className="relative ml-auto text-[11px] font-sans text-black/40 dark:text-white/40 border border-black/10 dark:border-white/15 rounded-md px-1.5 leading-[18px]">
            {hint}
          </kbd>
        )}
      </Link>
    );
  }

  return (
    <div
      onMouseEnter={(e) => { if (railMode && e.nativeEvent instanceof MouseEvent && matchMedia('(hover: hover)').matches) openSoon(140); }}
      onMouseLeave={() => { if (railMode) closeSoon(300); }}
      onFocus={() => { if (railMode) openSoon(0); }}
      onBlur={(e) => { if (railMode && !e.currentTarget.contains(e.relatedTarget as Node)) closeSoon(0); }}
    >
    {/* The hover-opened panel floats over the page: dim the page under it so the covered edge
        reads as "behind the panel", not as clipped text. Clicks pass through; leaving closes it. */}
    {railMode && (
      <span aria-hidden="true" className={`pointer-events-none fixed inset-0 z-30 bg-black/25 dark:bg-black/55 transition-opacity duration-300 ${hoverOpen ? 'opacity-100' : 'opacity-0'}`} />
    )}
    <Glass as="aside" radius={28} bezel={26} strength={56} className={`vb-sidebar fixed left-4 top-4 bottom-4 overflow-hidden whitespace-nowrap ${collapsed ? 'w-[76px]' : 'w-[248px]'} ${overlay ? 'vb-sidebar-open z-40 shadow-[0_30px_90px_-20px_rgba(0,0,0,0.85)]' : 'z-20'}`}>
      {/* Opening: the solid surface appears at once (and the glass blur switches off, see index.css),
          so nothing has to re-blur the page on every frame of the width animation. */}
      <span aria-hidden="true" className={`pointer-events-none absolute inset-0 rounded-[28px] bg-white dark:bg-[#0b0b0d] transition-opacity ${overlay ? 'opacity-100 duration-0' : 'opacity-0 duration-200'}`} />
      <div className="relative h-full flex flex-col py-6 px-2.5 overflow-y-auto overflow-x-hidden [scrollbar-width:none]">
        <div className="relative h-[112px] shrink-0 mb-4">
          <Link to={user ? '/dashboard' : '/'} aria-label="VoidBox home" onPointerEnter={() => setLogoLive(true)} onPointerLeave={() => setLogoLive(false)} onFocus={() => setLogoLive(true)} onBlur={() => setLogoLive(false)} className={`absolute top-0 ${collapsed ? 'left-2 w-10 h-10' : 'left-[42px] w-36 h-28'}`}>
            <span aria-hidden={!collapsed} className={`absolute left-0 top-0 vb-sidebar-label ${collapsed ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
            {(
              // Both logos stay mounted and just fade: re-creating a WebGL canvas on every hover
              // (shader compile + image decode) made the sidebar stutter as it opened and closed.
              metal ? (
                <span role="img" aria-label="VoidBox" className="vb-sidebar-metal block w-10 h-10">
                  <MetallicPaint {...liquidLogo} text="vb" scale={1} intro={false} paused={!logoLive || !collapsed} fontFamily="'Playfair Display', serif" fontWeight={500} lightMode={theme !== 'dark'} speed={0.25} dpr={1} />
                </span>
              ) : <span className="block font-serif italic text-[26px] leading-none text-black dark:text-white">vb</span>
            )}
            </span>
              <span aria-hidden={collapsed} className={`absolute left-0 -top-5 block w-36 h-36 vb-sidebar-label ${collapsed ? 'opacity-0 -translate-x-2 pointer-events-none' : 'opacity-100 translate-x-0'}`}>
                <img src={theme === 'dark' ? '/voidbox-wordmark-dark.png' : '/voidbox-wordmark-light.png'} alt="VoidBox" width={384} height={384}
                  className={`h-auto w-full object-contain ${metal ? 'opacity-30' : ''}`} />
                {metal && <span className="vb-sidebar-metal pointer-events-none absolute inset-0" aria-hidden="true">
                  <MetallicPaint {...liquidLogo} paused={!logoLive || collapsed} scale={1} intro={false} imageSrc="/voidbox-wordmark-dark.png" lightMode={theme !== 'dark'} speed={0.25} dpr={1} />
                </span>}
              </span>
          </Link>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={railMode ? 'Keep sidebar open' : 'Auto-hide sidebar'}
              aria-pressed={!railMode}
              title={`${railMode ? 'Keep sidebar open' : 'Auto-hide sidebar'} ( [ )`}
              style={{ transform: collapsed ? 'translate(12px, 58px)' : 'translate(190px, 0px)' }}
              className="vb-sidebar-toggle absolute left-0 top-0 w-8 h-8 rounded-full flex items-center justify-center text-black/45 dark:text-white/45 hover:text-black dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
            >
              {railMode ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          )}
        </div>

        <nav aria-label="Main" className="flex shrink-0 flex-col gap-1">
          {navRow('home', user ? '/dashboard' : '/', Home, user ? 'Dashboard' : 'Home')}
          {navRow('upload', '/upload', Upload, 'Upload', 'U')}
          {navRow('text', '/text', FileText, 'Notes', 'N')}
          {navRow('library', '/library', FolderOpen, 'My Drops')}
          {user && navRow('media', '/media', ImageIcon, 'Media', 'M')}
          {navRow('policies', '/policies', Info, 'About')}
        </nav>

        {user && (
          // Takes the leftover height and scrolls inside it, so many folders never push the storage
          // card, Notifications or the account out of the sidebar.
          <div {...(collapsed ? { inert: '' } : {})} aria-hidden={collapsed} className={`vb-sidebar-label w-[220px] flex-1 min-h-[148px] overflow-hidden flex flex-col ${collapsed ? 'opacity-0 pointer-events-none -translate-x-2' : 'opacity-100 translate-x-0'}`}>
            <div className="h-px shrink-0 bg-black/[0.07] dark:bg-white/[0.08] mx-3 my-4" />
            <div className="flex shrink-0 items-center px-3.5 pb-1.5">
              <span className="text-xs text-black/45 dark:text-white/40">Folders</span>
              <IconAction
                type="button"
                onClick={onNewFolder}
                aria-label="New folder"
                className="ml-auto w-6 h-6 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <Plus size={14} />
              </IconAction>
            </div>
            <div className="flex flex-col gap-0.5 overflow-y-auto overscroll-contain min-h-0 flex-1 -mx-1 px-1 pb-2 [scrollbar-width:thin]">
              {tree.loaded && tree.children(null).length === 0 && (
                <button type="button" onClick={onNewFolder} className="text-left text-[13px] text-black/45 dark:text-white/40 px-3.5 py-2 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.05]">
                  Group drops into folders
                </button>
              )}
              {folderRows(null, 0)}
            </div>
          </div>
        )}

        {!user && <div className="flex-1" />}

        {user && (() => {
          const total = files.reduce((n, f) => n + (f.size || 0), 0);
          const secure = files.filter((f) => f.storage_mode === 'secure').reduce((n, f) => n + (f.size || 0), 0);
          const pct = total ? Math.round((secure / total) * 100) : 0;
          const C = 2 * Math.PI * 16;
          return (
            <div {...(collapsed ? { inert: '' } : {})} aria-hidden={collapsed} className={`vb-sidebar-label w-[220px] shrink-0 rounded-[18px] border border-black/[0.08] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] p-3.5 mb-2.5 flex items-center gap-3 ${collapsed ? 'opacity-0 pointer-events-none -translate-x-2' : 'opacity-100 translate-x-0'}`}>
              <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" className="flex-none">
                <circle cx="20" cy="20" r="16" fill="none" className="stroke-black/10 dark:stroke-white/10" strokeWidth="4" />
                <circle cx="20" cy="20" r="16" fill="none" stroke="#b9b1f5" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(pct / 100) * C} ${C}`} transform="rotate(-90 20 20)" />
              </svg>
              <span className="flex flex-col min-w-0 text-[13px]">
                <strong className="font-semibold text-black dark:text-white tabular">{formatStored(total)} stored</strong>
                {user.telegram_linked ? (
                  <span className="text-xs text-black/50 dark:text-white/50">{pct}% in Secure</span>
                ) : (
                  <button type="button" onClick={onLinkTelegram} className="whitespace-normal text-left text-xs text-black/55 dark:text-white/55 underline underline-offset-2 hover:text-black dark:hover:text-white">Link Telegram for private storage</button>
                )}
              </span>
            </div>
          );
        })()}

        {user ? (
          <div className="shrink-0 flex flex-col gap-1 border-t border-black/[0.07] dark:border-white/[0.08] pt-2">
            {onNotificationClick && (
              <button type="button" onClick={onNotificationClick} aria-label="Notifications" title={collapsed ? 'Notifications' : undefined}
                className="relative flex h-11 items-center gap-3.5 rounded-[14px] px-[18px] text-black/60 dark:text-white/60 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
                <span className="relative shrink-0"><Bell size={19} />
                  {unreadNotificationsCount > 0 && <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-[#cfc9ff]" />}
                </span>
                <span aria-hidden={collapsed} className={`vb-sidebar-label ${collapsed ? 'opacity-0 -translate-x-2' : 'opacity-100 translate-x-0'}`}>Notifications</span>
              </button>
            )}
            <button type="button" onClick={() => setProfileOpenProp(true)} aria-label="Account and settings" aria-haspopup="dialog"
              title={collapsed ? 'Account and settings' : undefined}
              className="relative flex h-12 items-center gap-3 rounded-[14px] px-[13.5px] text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
              {user.photo_url ? <img src={user.photo_url} alt="" className="size-7 shrink-0 rounded-full object-cover" /> : (
                <span className="size-7 shrink-0 grid place-items-center rounded-full bg-black/[0.07] dark:bg-white/10 text-[11px] font-semibold">{initials}</span>
              )}
              <span aria-hidden={collapsed} className={`vb-sidebar-label flex min-w-0 flex-col ${collapsed ? 'opacity-0 -translate-x-2' : 'opacity-100 translate-x-0'}`}>
                <span className="truncate text-[13.5px] text-black dark:text-white">{[user.first_name, user.last_name].filter(Boolean).join(' ') || user.email}</span>
                <span className="truncate text-xs text-black/45 dark:text-white/45">Account &amp; settings</span>
              </span>
            </button>
          </div>
        ) : (
          <button type="button" onClick={triggerLoginModal} aria-label="Sign in"
            className="h-12 shrink-0 rounded-full flex items-center justify-center gap-2 bg-gradient-to-b from-white to-neutral-300 text-black font-semibold text-sm ring-1 ring-black/10">
            <UserIcon size={19} />{!collapsed && 'Sign in'}
          </button>
        )}
        {!user && toggleTheme && <div className="flex justify-center mt-2"><ThemeToggle theme={theme} onToggle={toggleTheme} ref={toggleRef} /></div>}
        {user && (
          <Link to="/policies" tabIndex={collapsed ? -1 : undefined} aria-hidden={collapsed} className={`vb-sidebar-label mt-2.5 px-2 text-[12px] text-black/40 dark:text-white/40 hover:text-black dark:hover:text-white ${collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>About &amp; privacy</Link>
        )}
      </div>
    </Glass>
    </div>
  );
};

export default Sidebar;
