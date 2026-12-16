import React from 'react';
import { motion } from 'framer-motion';
import Glass from './Glass';
import { Home, Upload, FileText, FolderOpen, LogIn, Info , Image as ImageIcon } from './icons';
import { PageType } from '../types';
import { usePendingPage } from '../hooks/usePendingPage';

interface Props {
  currentPage: PageType;
  onPageChange: (page: PageType) => void;
  isSignedIn: boolean;
  onSignIn?: () => void;
}

const TABS: Array<{ id: PageType; icon: React.ComponentType<any>; label: string }> = [
  { id: 'home', icon: Home, label: 'Home' },
  { id: 'library', icon: FolderOpen, label: 'Drops' },
  { id: 'media', icon: ImageIcon, label: 'Media' },
  { id: 'upload', icon: Upload, label: 'Upload' },
  { id: 'text', icon: FileText, label: 'Notes' },
  { id: 'policies', icon: LogIn, label: 'Sign in' },
];

const MobileBottomNav: React.FC<Props> = ({ currentPage: routePage, onPageChange, isSignedIn, onSignIn }) => {
  const [currentPage, setPending] = usePendingPage(routePage);
  return (
    <Glass
      as="nav"
      aria-label="Main"
      radius={30}
      bezel={26}
      strength={60}
      className="vb-mobile-nav lg:hidden fixed left-3 right-3 z-40"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 10px)' }}
    >
      <div className="flex items-stretch justify-around px-1.5 py-1.5">
        {TABS.filter((tab) => isSignedIn || tab.id !== 'media').map((tab) => {
          const isAuthSlot = tab.id === 'policies';
          const Icon = isAuthSlot ? (isSignedIn ? Info : LogIn) : tab.icon;
          const label = isAuthSlot ? (isSignedIn ? 'Info' : 'Sign in') : tab.label;
          const active = isSignedIn ? currentPage === tab.id : !isAuthSlot && currentPage === tab.id;
          return (
            <motion.button
              key={tab.id}
              onClick={() => {
                if (!isSignedIn && tab.id === 'policies') {
                  onSignIn?.();
                  return;
                }
                setPending(tab.id);
                onPageChange(tab.id);
              }}
              whileTap={{ scale: 0.94 }}
              aria-current={active ? 'page' : undefined}
              className="relative flex flex-col items-center justify-center flex-1 h-14 rounded-[22px]"
            >
              {active && (
                <motion.span
                  layoutId="vb-nav-lens"
                  className="absolute inset-0 rounded-[22px] bg-black/[0.06] dark:bg-white/[0.1] shadow-[inset_0_1px_0_rgba(255,255,255,0.7),inset_0_-1px_0_rgba(0,0,0,0.04)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 40, mass: 0.8 }}
                />
              )}
              <Icon
                size={21}
                strokeWidth={active ? 1.9 : 1.6}
                className={`relative ${active ? 'text-black dark:text-white' : 'text-black/45 dark:text-white/45'}`}
              />
              <span
                className={`relative text-[10.5px] mt-0.5 font-medium tracking-[0.01em] ${
                  active ? 'text-black dark:text-white' : 'text-black/45 dark:text-white/45'
                }`}
              >
                {label}
              </span>
            </motion.button>
          );
        })}
      </div>
    </Glass>
  );
};

export default MobileBottomNav;
