import { VaultRows } from './VaultSurfaces';
import GradualBlur from './approved/GradualBlur/GradualBlur';
import { useRef } from 'react';
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Bell, CheckCheck, RefreshCw } from './icons';

interface Notification {
  _id: string;
  title: string;
  content: string;
  created_at: string;
  active: boolean;
}

interface NotificationPanelProps {
  open: boolean;
  onClose: () => void;
  notifications: Notification[];
  readIds: string[];
  onMarkAllRead: () => void;
  onMarkRead: (id: string) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

function formatRelativeTime(dateStr: string): string {
  const d = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function renderContentWithLinks(content: string) {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = content.split(urlRegex);
  return parts.map((part, i) => {
    if (part.match(urlRegex)) {
      const match = part.match(/^(.*?)([\.,\)\]:;\?!\s'"]*)$/);
      if (match) {
        const cleanUrl = match[1];
        const punctuation = match[2];
        return (
          <React.Fragment key={i}>
            <a
              href={cleanUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-neutral-500 hover:text-neutral-600 dark:text-neutral-400 dark:hover:text-neutral-300 font-semibold underline break-all"
            >
              {cleanUrl}
            </a>
            {punctuation}
          </React.Fragment>
        );
      }
    }
    return part;
  });
}

const NotificationPanel: React.FC<NotificationPanelProps> = ({
  open,
  onClose,
  notifications,
  readIds,
  onMarkAllRead,
  onMarkRead,
  onRefresh,
  refreshing = false,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [selectedNotif, setSelectedNotif] = useState<Notification | null>(null);
  const unreadCount = notifications.filter((n) => !readIds.includes(n._id)).length;

  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      setSelectedNotif(null);
      return;
    }
    // Remember what opened the panel (the bell) so focus goes back there on close.
    const opener = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => closeRef.current?.focus({ preventScroll: true }), 30);
    return () => {
      clearTimeout(focusTimer);
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    };
  }, [open]);

  // Esc closes the open announcement first, then the panel.
  const selectedRef = useRef(selectedNotif);
  selectedRef.current = selectedNotif;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      if (selectedRef.current) setSelectedNotif(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const handleNotifClick = (n: Notification) => {
    setSelectedNotif(n);
    if (!readIds.includes(n._id)) {
      onMarkRead(n._id);
    }
  };

  return (
    <>
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
            {/* Backdrop overlay with blur */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onClose}
              className="fixed inset-0 vb-scrim"
            />

            {/* Centered Modal - Borderless */}
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="Notifications"
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg outline-none bg-white dark:bg-black rounded-2xl shadow-2xl z-10 flex flex-col max-h-[80vh] overflow-hidden"
              style={{ fontFamily: 'Inter, sans-serif' }}
            >
              {/* Header - Borderless */}
              <div className="p-5 flex items-center justify-between pb-3">
                <div className="flex items-center gap-2">
                  <Bell size={20} className="text-neutral-900 dark:text-white" />
                  <h2 className="text-lg font-semibold text-neutral-900 dark:text-white">Notifications</h2>
                  {unreadCount > 0 && (
                    <span className="bg-neutral-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                      {unreadCount} new
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {onRefresh && (
                    <button
                      onClick={onRefresh}
                      disabled={refreshing}
                      className="p-2 rounded-lg text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors disabled:opacity-50"
                      title="Refresh"
                    >
                      <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
                    </button>
                  )}
                  <button
                    ref={closeRef}
                    type="button"
                    aria-label="Close notifications"
                    onClick={onClose}
                    className="p-2 rounded-lg text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors"
                    title="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* List - Card layout with modern spacing */}
              <div className="relative flex min-h-0 flex-1 flex-col">
              <div ref={scrollRef} className="overflow-y-auto p-5 pt-2">
                {notifications.length === 0 ? (
                  <div className="flex flex-col items-center justify-center p-12 text-center text-neutral-400 dark:text-neutral-600 min-h-[250px]">
                    <Bell size={40} className="stroke-[1.5] mb-4 text-neutral-300 dark:text-neutral-700" />
                    <p className="text-sm font-medium">All caught up!</p>
                    <p className="text-xs mt-1">No notifications from administrators right now.</p>
                  </div>
                ) : (
                  <VaultRows items={notifications} rowKey={n => n._id} grid="gap-3" render={n => {
                    const isUnread = !readIds.includes(n._id);
                    return (
                      <button type="button"
                        onClick={() => handleNotifClick(n)}
                        className={`w-full text-left p-4 rounded-xl transition-all relative flex gap-3 cursor-pointer hover:scale-[1.01] ${
                          isUnread
                            ? 'bg-neutral-500/10 hover:bg-neutral-500/15 text-neutral-950 dark:text-neutral-100'
                            : 'bg-neutral-50 dark:bg-white/5 hover:bg-neutral-100/80 dark:hover:bg-white/10'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className={`text-sm text-neutral-900 dark:text-white truncate ${
                              isUnread ? 'font-semibold' : 'font-medium'
                            }`}>
                              {n.title}
                            </h3>
                            <span className="text-[10px] text-neutral-400 dark:text-neutral-500 whitespace-nowrap pt-0.5">
                              {formatRelativeTime(n.created_at)}
                            </span>
                          </div>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1.5 leading-relaxed line-clamp-2">
                            {n.content}
                          </p>
                        </div>
                        {isUnread && (
                          <div className="w-2 h-2 rounded-full bg-neutral-500 shrink-0 mt-1.5" />
                        )}
                      </button>
                    )
                  }} />
                )}
              </div>
              {!!notifications.length && <GradualBlur position="bottom" height={16} strength={1.5} container={scrollRef} autoHide />}
              </div>

              {/* Actions footer - Borderless */}
              {unreadCount > 0 && (
                <div className="p-5 pt-2 bg-white dark:bg-black">
                  <button
                    onClick={onMarkAllRead}
                    className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-neutral-100 dark:bg-white/10 hover:bg-neutral-200 dark:hover:bg-white/15 text-neutral-900 dark:text-white text-xs font-semibold transition-colors"
                  >
                    <CheckCheck size={14} />
                    Mark all as read
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Expanded Nested Detail Modal - Borderless */}
      <AnimatePresence>
        {selectedNotif && (
          <div className="fixed inset-0 flex items-center justify-center p-4 z-[10001]">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedNotif(null)}
              className="fixed inset-0 bg-black"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 350, damping: 25 }}
              role="dialog"
              aria-modal="true"
              aria-label={selectedNotif.title || 'Announcement'}
              className="bg-white dark:bg-black w-full max-w-md rounded-2xl shadow-2xl p-6 z-10 flex flex-col relative max-h-[80vh]"
            >
              <button
                onClick={() => setSelectedNotif(null)}
                className="absolute right-4 top-4 p-1.5 rounded-lg text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors"
                title="Close"
              >
                <X size={16} />
              </button>

              <div className="mt-2">
                <span className="text-[10px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wider font-semibold">
                  Announcement Details
                </span>
                <h3 className="text-lg font-bold text-neutral-900 dark:text-white mt-1 leading-snug">
                  {selectedNotif.title}
                </h3>
                <span className="text-[11px] text-neutral-400 dark:text-neutral-500 block mt-1">
                  Sent {new Date(selectedNotif.created_at).toLocaleString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>

              <div className="mt-5 pt-4 overflow-y-auto max-h-[50vh] text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-wrap">
                {renderContentWithLinks(selectedNotif.content)}
              </div>

              <div className="mt-6 flex justify-end">
                <button
                  onClick={() => setSelectedNotif(null)}
                  className="px-5 py-2.5 rounded-xl bg-neutral-100 dark:bg-white/10 hover:bg-neutral-200 dark:hover:bg-white/15 text-xs font-semibold text-neutral-900 dark:text-white transition-colors"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};

export default NotificationPanel;
