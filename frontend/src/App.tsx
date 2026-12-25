import { Atmosphere } from './components/approved/atmosphere';
import { useState, useCallback, useMemo, useRef, useEffect, lazy, Suspense, type ComponentProps } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import Sidebar from './components/Sidebar';
import Glass from './components/Glass';
// Loaded on demand: only the page or dialog in view is downloaded and kept in memory.
const HomePage = lazy(() => import('./components/HomePage'));
const DashboardPage = lazy(() => import('./components/DashboardPage'));
// Lazy, but never unmounted once loaded (uploads keep running while you browse).
const UploadPage = lazy(() => import('./components/UploadPage'));
const TextDropPage = lazy(() => import('./components/TextDropPage'));
const LibraryPage = lazy(() => import('./components/LibraryPage'));
const LinksPage = lazy(() => import('./components/LinksPage'));
const DeveloperPage = lazy(() => import('./components/DeveloperPage'));
const PublicLinkPage = lazy(() => import('./components/PublicLinkPage'));
const MediaPage = lazy(() => import('./components/MediaPage'));
const LoginPage = lazy(() => import('./components/LoginPage'));
// Link Telegram: preloaded once the account is known to be unlinked, and rendered directly (no
// Suspense round, which held the dialog back ~200 ms) when its code is already here.
type LinkTelegramType = typeof import('./components/LinkTelegramModal').default;
let LinkTelegramLoaded: LinkTelegramType | null = null;
const loadLinkTelegram = () => import('./components/LinkTelegramModal').then((m) => { LinkTelegramLoaded = m.default; return m; });
const LinkTelegramLazy = lazy(loadLinkTelegram);
function LinkTelegramModal(props: ComponentProps<LinkTelegramType>) {
  const [Comp] = useState(() => LinkTelegramLoaded ?? LinkTelegramLazy);
  return <Comp {...props} />;
}
import ThemeToggle from './components/ThemeToggle';
import { onLeaveAccount } from './lib/account';
import { setTransferUser } from './lib/transfers';
import { useUserFiles } from './hooks/useLocalStorage';
import { useAuth } from './hooks/useAuth';
import { useTheme } from './hooks/useTheme';
import { PageType, FileItem } from './types';
const loadAccountMenu = () => import('./components/AccountMenu');
const AccountMenu = lazy(loadAccountMenu);
const AccountDialog = lazy(() => import('./components/AccountDialog'));
import { dialogOpen, isTyping } from './lib/keys';
import { openTransfers } from './lib/transfers';
import type { SearchAction } from './components/SearchWindow';
import GlobalDropOverlay from './components/GlobalDropOverlay';
import type { Waiting } from './components/WaitingFiles';
import MobileBottomNav from './components/MobileBottomNav';
import { Link, Routes, Route, useNavigate, useParams, useLocation } from 'react-router-dom';
import { useToast } from './components/Toast';
// Only needed after a tap: loaded on first open, then kept (so their close animations still play).
const TransferCenter = lazy(() => import('./components/TransferCenter'));
const NotificationPanel = lazy(() => import('./components/NotificationPanel'));
const NewFolderDialog = lazy(() => import('./components/NewFolderDialog'));
const TrashPage = lazy(() => import('./components/TrashPage'));
import { ShareHost } from './components/ShareDialog';
import EncryptionDialogHost from './components/EncryptionDialogs';
import { resetVault } from './lib/vault';
import PreviewSkeleton from './components/PreviewSkeleton';
import BootSplash from './components/BootSplash';
import { Bell, Search } from './components/icons';
import { BASE_URL } from './lib/api';
import { syncTelegram } from './lib/telegramFiles';
import RouteMetadata from './components/RouteMetadata';
import { useFolders, createFolder, refreshFolders, getUploadFolder } from './lib/folders';
import { folderErrorMessage, isLive } from './lib/folderCopy';
import { isPhoto } from './lib/mediaList';
import { knownTags } from './lib/tags';
import { placeOf, rootOf, startTrail, trailFor } from './lib/trail';
import { useVault, withoutLocked } from './lib/vault';
import { noteAddress } from './lib/listPlace';
import { runAt } from './lib/runAt';
import Modal from './components/Modal';
import { unsavedNote, type UnsavedNote } from './lib/signOutGuard';
const SignOutDialog = lazy(() => import('./components/SignOutDialog'));

const DocsPage = lazy(() => import('./components/DocsPage'));
const PoliciesPage = lazy(() => import('./components/PoliciesPage'));
const IntoTheVoid = lazy(() => import('./landing/IntoTheVoid'));
const AdminPage = lazy(() => import('./components/AdminPage'));
const VerifyEmailPage = lazy(() => import('./components/VerifyEmailPage'));
const MagicLinkPage = lazy(() => import('./components/MagicLinkPage'));
const ChangePasswordPage = lazy(() => import('./components/ChangePasswordPage'));
const FilePreviewPage = lazy(() => import('./components/FilePreviewPage'));
const loadSearch = () => import('./components/SearchWindow');
const SearchWindow = lazy(loadSearch);
const ShortcutsHelp = lazy(() => import('./components/ShortcutsHelp'));

function PublicFilePreview({ theme, user, files, updateFile, refresh }: {
  theme: 'dark' | 'light';
  user: ReturnType<typeof useAuth>['user'];
  files: FileItem[];
  updateFile: ReturnType<typeof useUserFiles>['updateFile'];
  refresh: () => void;
}) {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const tree = useFolders();
  const { status } = useVault();
  // FilePreviewPage still speaks folder strings: give it the folder's path ("muj/Sem 5") and map back.
  const pathOf = (id?: string | null) => tree.pathString(id ?? null).slice(1);
  const folders = tree.folders.map((f) => pathOf(f.id)).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const owned = user ? files.find((file) => (file.slug || file.id) === slug) : undefined;
  const ownedFile = owned ? { ...owned, folder: pathOf(owned.folder_id) } : undefined;
  const update: typeof updateFile = (s, patch) => {
    if (!('folder' in patch)) return updateFile(s, patch);
    const { folder, ...rest } = patch;
    const hit = folder ? tree.resolvePath(folder) : null;
    if (hit === undefined) return Promise.reject(new Error('The selected folder no longer exists.'));
    return updateFile(s, { ...rest, folder_id: hit?.id ?? null });
  };
  // Where it was opened from, without what has gone or been locked since.
  const trail = user ? trailFor(state, slug!) : null;
  const open = useMemo(() => new Map(withoutLocked(files, tree.byId, status).filter(isLive).map((f) => [f.slug || f.id, f])), [files, tree.byId, status]);
  const slugs = trail ? (trail.theirs ? trail.slugs : trail.slugs.filter((s) => open.has(s))) : [], at = slugs.indexOf(slug!);
  const go = (to: string) => navigate(`/file/${to}`, { replace: true, state });
  const known = useMemo(() => (ownedFile ? knownTags(files, !ownedFile.encrypted) : []), [files, !!ownedFile, ownedFile?.encrypted]); // eslint-disable-line react-hooks/exhaustive-deps
  const openFolder = (path: string) => { const hit = tree.resolvePath(path); navigate(hit ? `/library?folder=${encodeURIComponent(hit.id)}` : '/library'); };
  return (
    <Suspense fallback={<PreviewSkeleton />}>
    <FilePreviewPage
      key={`${slug}:${user?.id ?? ''}`}
      file={ownedFile ?? { id: slug!, name: '', type: 'file', uploadedAt: new Date(), slug }}
      onPageChange={() => navigate(user ? '/library' : '/')}
      onOpenFolder={ownedFile ? openFolder : undefined}
      onUpdateFile={ownedFile ? update : undefined}
      folders={folders}
      onRefresh={refresh}
      theme={theme}
      user={user}
      from={trail?.from}
      onBack={trail ? () => navigate(trail.path) : undefined}
      onRoot={trail ? () => navigate(rootOf[trail.from]) : undefined}
      steps={trail && at >= 0 ? { slugs, at, go } : undefined}
      photos={trail && !trail.theirs ? slugs.map((s) => open.get(s)!).filter(isPhoto) : undefined}
      onOpenFile={(f) => go(f.slug || f.id)}
      knownTags={known}
    />
    </Suspense>
  );
}

const PAGE_PATHS: Record<PageType, string> = {
  home: '/dashboard',
  upload: '/upload',
  text: '/text',
  library: '/library',
  media: '/media',
  links: '/links',
  trash: '/trash',
  developer: '/settings/developer',
  preview: '/preview',
  policies: '/policies',
};

function pathToPage(pathname: string): PageType {
  if (pathname.startsWith('/upload')) return 'upload';
  if (pathname.startsWith('/text')) return 'text';
  if (pathname.startsWith('/library')) return 'library';
  if (pathname.startsWith('/media')) return 'media';
  if (pathname.startsWith('/links')) return 'links';
  if (pathname.startsWith('/trash')) return 'trash';
  if (pathname.startsWith('/settings/developer')) return 'developer';
  if (pathname.startsWith('/file/')) return 'library';
  if (pathname.startsWith('/preview')) return 'preview';
  if (pathname.startsWith('/policies')) return 'policies';
  return 'home';
}

function NotFound({ signedIn }: { signedIn: boolean }) {
  return (
    <section className="relative isolate overflow-hidden min-h-[70vh] px-5 sm:px-8 xl:px-12 py-8 xl:py-10">
      <Atmosphere kind="missing" />
      <div className="max-w-[1180px] mx-auto flex flex-col gap-2">
        <span className="text-[16px] text-black/70 dark:text-white/75 tabular">Error 404</span>
        <h1 className="font-serif font-normal text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Lost in the void.</h1>
        <p className="text-[16px] text-black/55 dark:text-white/55 max-w-[460px]">This page does not exist, or the link has expired. Check the address, or head back.</p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link to={signedIn ? '/dashboard' : '/'} className="vb-primary">{signedIn ? 'Back to dashboard' : 'Back to home'}</Link>
          <Link to={signedIn ? '/library' : '/policies'} className="vb-glass-pill inline-flex min-h-11 items-center px-5 text-sm font-semibold">{signedIn ? 'Open My Drops' : 'About VoidBox'}</Link>
        </div>
      </div>
    </section>
  );
}

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const pathname = location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const currentPage: PageType = pathToPage(pathname);
  const knownPage = Object.values(PAGE_PATHS).includes(pathname);
  // Tab to light up in the sidebar / bottom nav. On a 404 none: 'preview' has no tab.
  const navPage: PageType = knownPage || pathname.startsWith('/file/') ? currentPage : 'preview';
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const reducedMotion = useReducedMotion();
  const [selectedFile, setSelectedFile] = useState<FileItem | undefined>();
  const [showLoginModal, setShowLoginModal] = useState(false);
  /** What was dropped on the Upload page before signing in; the dialog names it. */
  const [loginWaiting, setLoginWaiting] = useState<Waiting>();
  const { files, setUserFiles, fetchUserFiles, fetchIfStale, error: filesError, loading: filesLoading, hasFetched: filesFetched, updateFile, updateMany } = useUserFiles();
  // Folder being viewed in My Drops: /library?folder=<folder id> (lib/folders.ts).
  const tree = useFolders();
  const folderParam = new URLSearchParams(location.search).get('folder');
  const activeFolder = folderParam && (tree.byId.has(folderParam) || !tree.loaded) ? folderParam : null;
  // Old links used the folder NAME: send them to the top-level folder of that name, else to My Drops.
  useEffect(() => {
    if (!folderParam || !tree.loaded || tree.byId.has(folderParam) || !location.pathname.startsWith('/library')) return;
    const byName = tree.children(null).find((f) => f.name.toLowerCase() === folderParam.toLowerCase());
    navigate(byName ? `/library?folder=${encodeURIComponent(byName.id)}` : '/library', { replace: true });
  }, [folderParam, tree.loaded, tree.byId]); // eslint-disable-line react-hooks/exhaustive-deps
  const openFolder = useCallback((id: string | null) => navigate(id ? `/library?folder=${encodeURIComponent(id)}` : '/library'), [navigate]);
  // The Upload page still lists top-level folders by name (the server resolves a name to its folder).
  const folderNames = tree.children(null).map((f) => f.name);
  // A file is being dragged over the window (Upload page folder reacts to it).
  const [pageDragging, setPageDragging] = useState(false);
  const [dragLabel, setDragLabel] = useState('Drop to upload');
  // Desktop sidebar: expanded panel or collapsed spine. Remembered; '[' toggles.
  // First-load weight: these mount the first time they're needed and then stay mounted.
  const [uploadWanted, setUploadWanted] = useState(false);
  const [notifWanted, setNotifWanted] = useState(false);
  const [folderDialogWanted, setFolderDialogWanted] = useState(false);
  // Trash is its own pop-up over whatever page is open (sidebar Trash item).
  // Phones: switching tabs waited on a network fetch for each page's code the first time. Once the
  // app is idle, fetch what the visitor will open next: the vault pages when signed in, the sign-in
  // sheet on the landing (it took ~1 s to appear on tap). Skipped on Save-Data / 2G connections.
  const signedIn = !!localStorage.getItem('voidbox_token');
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || /2g/.test(conn?.effectiveType ?? '')) return;
    const load = signedIn ? () => {
      void import('./components/DashboardPage');
      void import('./components/LibraryPage');
      void import('./components/TextDropPage');
      void import('./components/FilePreviewPage');
      void import('./components/PoliciesPage');
      void loadAccountMenu();
      void loadSearch();
    } : () => { void import('./components/LoginPage'); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(load, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(load, 2500);
    return () => window.clearTimeout(t);
  }, [signedIn]);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const {
    user,
    loading,
    signIn,
    requestMagicLink,
    verifyEmailCode,
    finishSignup,
    setSecureUpload,
    unlinkTelegram,
    sendLinkCode,
    verifyLinkCode,
    verifyLink2FA,
    startLinkQr,
    waitLinkQr,
    cancelLinkQr,
    changeName,
    requestPasswordChange,
    signOut,
  } = useAuth();
  // A note goes to the folder it was started from, like uploads: the one open in My Drops. In the address, so a reload keeps it.
  const onNotePage = pathname.startsWith('/text');
  useEffect(() => {
    const from = getUploadFolder();
    if (user && onNotePage && !folderParam && from) navigate(`/text?folder=${encodeURIComponent(from)}`, { replace: true });
  }, [user, onNotePage, folderParam, navigate]);
  const [showLinkTelegram, setShowLinkTelegram] = useState(false);
  /** Set when Telegram is being linked again for uploads that wait on it: how many. */
  const [linkWaiting, setLinkWaiting] = useState<number | undefined>();
  const { theme, toggleTheme: baseToggleTheme } = useTheme();
  const [profileOpen, setProfileOpen] = useState(false);
  /** The picture in the sidebar or top bar whose menu is open. */
  const [accountAnchor, setAccountAnchor] = useState<HTMLButtonElement | null>(null);
  const onAccount = useCallback((button: HTMLButtonElement) => setAccountAnchor((a) => (a ? null : button)), []);
  const [pendingDropFiles, setPendingDropFiles] = useState<File[] | null>(null);

  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [readIds, setReadIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('voidbox_read_notifications');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [notificationsLoading, setNotificationsLoading] = useState(false);

  const fetchNotifications = useCallback(async () => {
    setNotificationsLoading(true);
    try {
      const res = await fetch(`${BASE_URL}/notifications/active`);
      if (res.ok) {
        const data = await res.json();
        setNotifications(data);
      }
    } catch (err) {
      console.error('Failed to fetch notifications:', err);
    } finally {
      setNotificationsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchNotifications();

    let eventSource: EventSource | null = null;
    let reconnectTimeout: NodeJS.Timeout | number | null = null;
    let retryAttempt = 0;
    const baseDelayMs = 1000;
    const maxDelayMs = 30000;

    const connectSse = () => {
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
        reconnectTimeout = null;
      }
      const streamUrl = `${BASE_URL}/notifications/stream`;
      console.log('[SSE] Connecting to notification stream:', streamUrl);
      eventSource = new EventSource(streamUrl);

      eventSource.onopen = () => {
        console.log('[SSE] Connection opened successfully');
        retryAttempt = 0;
      };

      eventSource.addEventListener('refresh', () => {
        console.log('[SSE] Refresh event received, re-fetching notifications...');
        retryAttempt = 0;
        fetchNotifications();
      });

      eventSource.onerror = () => {
        const delay = Math.min(baseDelayMs * Math.pow(2, retryAttempt), maxDelayMs);
        console.warn(`[SSE] Connection closed or errored. Retrying in ${delay}ms...`);
        if (eventSource) {
          eventSource.close();
          eventSource = null;
        }
        retryAttempt++;
        reconnectTimeout = setTimeout(connectSse, delay);
      };
    };

    connectSse();

    return () => {
      if (eventSource) {
        eventSource.close();
      }
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
      }
    };
  }, [fetchNotifications]);

  const handleMarkAllRead = useCallback(() => {
    const ids = notifications.map((n) => n._id);
    localStorage.setItem('voidbox_read_notifications', JSON.stringify(ids));
    setReadIds(ids);
  }, [notifications]);

  const handleMarkRead = useCallback((id: string) => {
    setReadIds((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id];
      localStorage.setItem('voidbox_read_notifications', JSON.stringify(next));
      return next;
    });
  }, []);

  const unreadNotificationsCount = notifications.filter((n) => !readIds.includes(n._id)).length;

  const handleGlobalDrop = useCallback((files: File[]) => {
    if (files.length === 0) return;
    setPendingDropFiles(files);
    if (location.pathname !== '/upload') navigate('/upload');
  }, [location.pathname, navigate]);

  // Add a function to allow children to trigger the login modal (must be before any return)
  const triggerLoginModal = useCallback(() => { setLoginWaiting(undefined); setShowLoginModal(true); }, []);

  // Modified toggleTheme to show overlay from button position
  const toggleTheme = useCallback(() => {
    baseToggleTheme();
  }, [baseToggleTheme]);

  const handlePageChange = (page: PageType) => {
    if (page !== 'preview') setSelectedFile(undefined);
    navigate(PAGE_PATHS[page]);
  };

  /** `list`: what it was shown among, in that order; its page goes through them. */
  const handleFileSelect = (file: FileItem, list: FileItem[] = [file]) => {
    if (!user) {
      triggerLoginModal();
      return;
    }
    const slug = (file as any).slug || file.id;
    navigate(`/file/${slug}`, { state: startTrail(slug, list.map((f) => f.slug || f.id), { from: placeOf(location.pathname), path: location.pathname + location.search, theirs: file.shared_with_me }) });
  };

  const handleFileAdd = async () => {
    if (!user) { triggerLoginModal(); return; }
    await fetchUserFiles(user.id);
  };

  // Rises when an account is left, in the same render that has no user any more: pages start over, so nothing
  // typed or picked stays for the next one. A signed-out visitor who signs in keeps what is on screen.
  const seen = useRef({ id: user?.id, visit: 0 });
  if (seen.current.id !== user?.id) seen.current = { id: user?.id, visit: seen.current.visit + (seen.current.id ? 1 : 0) };
  const visit = seen.current.visit;

  // Lists, folders and caches forget by themselves when an account is left (lib/account.ts).
  // Every way out asks first when a note would be lost; `go` is the way that was taken.
  const [leaving, setLeaving] = useState<{ note: UnsavedNote; go: () => Promise<void> } | null>(null);
  const leave = useCallback(async (go: () => Promise<void>) => {
    const note = await unsavedNote();
    if (note) { setProfileOpen(false); setLeaving({ note, go }); } else await go();
  }, []);
  const handleSignOut = () => leave(async () => {
    await signOut();
    navigate('/');
  });
  useEffect(() => onLeaveAccount(() => {
    setPendingDropFiles(null); setSelectedFile(undefined); setProfileOpen(false); setAccountAnchor(null); setLeaving(null); setShowLinkTelegram(false); setLinkWaiting(undefined); setNewFolderOpen(false); setSearchOpen(false);
  }), []);

  const handleLoginSuccess = () => setShowLoginModal(false);

  // A restricted drop's "Sign in" / "Switch account" (FilePreviewPage) opens the sign-in modal in place.
  useEffect(() => {
    const open = (e: Event) => {
      if ((e as CustomEvent<{ switchAccount?: boolean }>).detail?.switchAccount) void leave(async () => { await signOut(); setShowLoginModal(true); });
      else setShowLoginModal(true);
    };
    window.addEventListener('vb-open-login', open);
    return () => window.removeEventListener('vb-open-login', open);
  }, [signOut, leave]);

  // Signing out or switching account forgets the encryption key.
  useEffect(() => resetVault, [user?.id]);

  // Phase 6: an organisation import changed stars/tags/folders server side: reload the list.
  useEffect(() => {
    const reload = () => { if (user?.id) void fetchUserFiles(user.id).catch(() => {}); };
    window.addEventListener('vb-files-changed', reload);
    return () => window.removeEventListener('vb-files-changed', reload);
  }, [user?.id, fetchUserFiles]);

  // Files posted straight into the VoidBox channel: look on opening the app and on coming back to it.
  // Quiet on purpose (the server asks Telegram at most once a minute; Account → Sync shows errors).
  useEffect(() => {
    if (!user?.id || !user.telegram_linked) return;
    let last = 0;
    const look = () => {
      if (document.hidden || Date.now() - last < 5 * 60_000) return;
      last = Date.now();
      void syncTelegram().catch(() => {});
    };
    const timer = setTimeout(look, 1500); // after the first screen
    document.addEventListener('visibilitychange', look);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, [user?.id, user?.telegram_linked]);

  // Signing in from the landing page opens the vault.
  // (Not when a returning user's session finishes loading: they may want the landing.)
  const hadUser = useRef(!!user);
  const authSettled = useRef(false);
  useEffect(() => {
    if (loading) return;
    if (!authSettled.current) { authSettled.current = true; hadUser.current = !!user; return; }
    if (user && !hadUser.current && location.pathname === '/') navigate('/dashboard');
    hadUser.current = !!user;
  }, [user, loading, location.pathname, navigate]);

  useEffect(() => noteAddress(location.pathname), [location.pathname]);
  // Keyed on the id, not the user object: /auth/me replacing the saved user used to refetch the list.
  useEffect(() => {
    if (user?.id) void fetchIfStale(user.id).catch(() => {});
    else setUserFiles([]);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setTransferUser(user?.id ?? null, () => { if (userIdRef.current) void fetchRef.current(userIdRef.current).catch(() => {}); }); }, [user?.id]);
  // Another tab or device may have changed things: refresh when the tab comes back (if > 30 s old).
  useEffect(() => {
    if (!user?.id) return;
    const id = user.id;
    const onBack = () => { if (document.visibilityState === 'visible') void fetchIfStale(id).catch(() => {}); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    window.addEventListener('online', onBack);
    return () => { document.removeEventListener('visibilitychange', onBack); window.removeEventListener('focus', onBack); window.removeEventListener('online', onBack); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Global file expiration watcher with toast notifications
  const toast = useToast();
  const fetchRef = useRef(fetchUserFiles);
  const userIdRef = useRef(user?.id);
  useEffect(() => {
    fetchRef.current = fetchUserFiles;
  });
  useEffect(() => {
    userIdRef.current = user?.id;
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || files.length === 0) return;
    const now = Date.now();
    const futureExpiringFiles = files.filter(
      (f) => f.expiry_at && new Date(f.expiry_at).getTime() > now
    );
    if (futureExpiringFiles.length === 0) return;

    const nextExpiryTime = Math.min(
      ...futureExpiringFiles.map((f) => new Date(f.expiry_at!).getTime())
    );

    const expiringFiles = futureExpiringFiles.filter(
      (f) => new Date(f.expiry_at!).getTime() === nextExpiryTime
    );

    return runAt(nextExpiryTime, () => {
      expiringFiles.forEach((f) => {
        toast.error(`"${f.name}" has expired and has been deleted.`);
      });
      if (userIdRef.current) {
        fetchRef.current(userIdRef.current).catch(() => {});
      }
    });
  // fetchRef and toast are stable references.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, user?.id]);

  const runSearchAction = (action: SearchAction) => {
    ({ 'new-folder': () => setNewFolderOpen(true), theme: toggleTheme, account: () => setProfileOpen(true), shortcuts: () => setShortcutsOpen(true), transfers: openTransfers,
      notifications: () => setShowNotifications(true), sidebar: () => window.dispatchEvent(new Event('vb-toggle-sidebar')), 'sign-out': () => void handleSignOut() })[action]();
  };

  // Global keyboard shortcuts: Esc to close modals, g+<key> to navigate
  useEffect(() => {
    let lastG = 0;
    const handler = (e: KeyboardEvent) => {
      // Esc: close any open modal
      if (e.key === 'Escape') {
        if (e.defaultPrevented || showLoginModal || showLinkTelegram) return;
        if (profileOpen) { setProfileOpen(false); return; }
        return;
      }
      // Ctrl+K (Cmd+K on a Mac), or "/" where the page has no search of its own: files, folders, notes and actions.
      const mod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
      if (user && !e.defaultPrevented && !isTyping(e.target) && !dialogOpen() && (mod || (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !window.location.pathname.startsWith('/library')))) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      // ? opens the shortcuts sheet (not over another dialog).
      if (e.key === '?') {
        if (dialogOpen()) return;
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // g + <letter> sequence
      if (e.key === 'g') {
        lastG = Date.now();
        return;
      }
      if (Date.now() - lastG < 1000) {
        const map: Record<string, string> = { d: '/library', l: '/links', m: '/media', u: '/upload', t: '/text', h: '/', p: '/policies' };
        const dest = map[e.key.toLowerCase()];
        if (dest) {
          e.preventDefault();
          lastG = 0;
          navigate(dest);
        }
        return;
      }
      // Single keys, as the sidebar hints show: U upload, N new note. Skipped while a dialog is open.
      if (!user || dialogOpen()) return;
      if (e.key === 'u' || e.key === 'U') { e.preventDefault(); navigate('/upload'); }
      else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); navigate('/text'); }
      else if (e.key === 'm' || e.key === 'M') { e.preventDefault(); navigate('/media'); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [showLoginModal, showLinkTelegram, profileOpen, navigate, user]);
  useEffect(() => { if (user || currentPage === 'upload') setUploadWanted(true); }, [user, currentPage]);
  useEffect(() => { if (showNotifications) setNotifWanted(true); }, [showNotifications]);
  useEffect(() => { if (newFolderOpen) setFolderDialogWanted(true); }, [newFolderOpen]);
  // Unlinked accounts get "Link Telegram" prompts (account sheet, sidebar, Secure upload): fetch the
  // dialog's code once the app is idle, so it opens at once.
  const needsTelegram = !!user && !user.telegram_linked;
  useEffect(() => {
    if (!needsTelegram) return;
    const t = window.setTimeout(() => void loadLinkTelegram().catch(() => {}), 3000);
    return () => window.clearTimeout(t);
  }, [needsTelegram]);
  useEffect(() => { if (profileOpen && needsTelegram) void loadLinkTelegram().catch(() => {}); }, [profileOpen, needsTelegram]);
  if (loading) return <BootSplash />;

  // Signed-out visitors at / get the cinematic landing (full-bleed, no app chrome).
  // Folders are created inline (Windows-style), no dialog.
  const createFolderInline = async (name: string) => { await createFolder(name, null); return (await refreshFolders()).filter((f) => !f.parent_id).map((f) => f.name); };

  // Somebody opened a shared file without an account: the file, not an app they have no use for.
  const receiving = !user && location.pathname.startsWith('/file/');
  const showLanding = location.pathname === '/' || (!user && location.pathname === '/dashboard');

  const renderPage = () => {
    switch (currentPage) {
      case 'home':
        if (user) {
          return (
            <DashboardPage
              userId={user.id}
              files={files}
              firstName={user.first_name}
              onPageChange={handlePageChange}
              onOpenFile={handleFileSelect}
              onOpenFolder={openFolder}
              onSearch={openSearch}
              onNewFolder={() => navigate('/library?new=1')}
              loadError={filesError}
              retrying={filesLoading}
              onRetry={() => void fetchUserFiles(user.id).catch(() => {})}
              loaded={filesFetched}
              telegramLinked={user.telegram_linked}
              onLinkTelegram={() => { setLinkWaiting(undefined); setShowLinkTelegram(true); }}
            />
          );
        }
        return <HomePage onPageChange={handlePageChange} theme={theme} isMenuOpen={profileOpen} />;
      case 'upload':
        return null;
      case 'text':
        return (
          <TextDropPage key={`${visit}:${folderParam ?? ''}`} folderId={folderParam} onSaved={openFolder} onFileAdd={handleFileAdd} theme={theme} user={user} triggerLoginModal={triggerLoginModal} />
        );
      case 'library':
        return (
          <LibraryPage
            key={user?.id ?? ''}
            files={files}
            onPageChange={handlePageChange}
            onFileSelect={handleFileSelect}
            user={user}
            fetchUserFiles={fetchUserFiles}
            activeFolder={activeFolder}
            onOpenFolder={openFolder}
            onUpdateFile={updateFile}
            onUpdateMany={updateMany}
            filesLoading={filesLoading}
            filesFetched={filesFetched}
            fetchIfStale={fetchIfStale}
            filesError={filesError}
          />
        );
      case 'media':
        if (!user) return <HomePage onPageChange={handlePageChange} theme={theme} isMenuOpen={profileOpen} />;
        return <MediaPage files={files} loading={!filesFetched} error={files.length ? null : filesError} onVisit={() => void fetchIfStale(user.id).catch(() => {})} onRefresh={() => void fetchUserFiles(user.id).catch(() => {})} onOpenFile={handleFileSelect} onUpdateFile={updateFile} onUpdateMany={updateMany} />;
      case 'links':
        if (!user) return <HomePage onPageChange={handlePageChange} theme={theme} isMenuOpen={profileOpen} />;
        return <LinksPage />;
      case 'trash':
        if (!user) return <HomePage onPageChange={handlePageChange} theme={theme} isMenuOpen={profileOpen} />;
        return <TrashPage onHome={() => handlePageChange('home')} onLibrary={() => handlePageChange('library')} onOpenFolder={openFolder}
          onRestored={() => void fetchUserFiles(user.id).catch(() => {})} />;
      case 'developer':
        if (!user) return <HomePage onPageChange={handlePageChange} theme={theme} isMenuOpen={profileOpen} />;
        return <DeveloperPage email={user.email ?? ''} hasPassword={user.has_password !== false} />;
      case 'preview':
        if (!selectedFile) {
          return <div className="p-8 text-center text-neutral-500">No file selected for preview.</div>;
        }
        if (!user) {
          return <div className="p-8 text-center text-neutral-500">You must be logged in to preview files.</div>;
        }
        return <Suspense fallback={<PreviewSkeleton />}><FilePreviewPage file={selectedFile} onPageChange={handlePageChange} theme={theme} user={user} /></Suspense>;
      case 'policies':
        return <PoliciesPage />;
      default:
        return <HomePage onPageChange={handlePageChange} theme={theme} />;
    }
  };

  return (
    <div className={`bg-white dark:bg-black min-h-screen transition-colors flex flex-col${showLanding || pathname === '/docs' ? '' : ' vb-app-zoom'}`}>
      <RouteMetadata pathname={pathname} />
      <a href="#main-content" className="vb-skip-link">Skip to main content</a>
      <GlobalDropOverlay onFiles={handleGlobalDrop} hideVisual={currentPage === 'upload'} onDragActive={(a, label) => { setPageDragging(a); if (a && label) setDragLabel(label); }} />
      <Routes>
        <Route path="/verify-email" element={<main id="main-content" tabIndex={-1}><Suspense fallback={<p role="status" className="p-8">Loading…</p>}> <VerifyEmailPage /> </Suspense></main>} />
        <Route path="/magic-link" element={<main id="main-content" tabIndex={-1}><Suspense fallback={<p role="status" className="p-8">Loading…</p>}> <MagicLinkPage /> </Suspense></main>} />
        <Route path="/change-password" element={<main id="main-content" tabIndex={-1}><Suspense fallback={<p role="status" className="p-8">Loading…</p>}> <ChangePasswordPage /> </Suspense></main>} />
        <Route path="/s/:token" element={<Suspense fallback={<BootSplash />}><PublicLinkPage /></Suspense>} />
        <Route path="/docs" element={<Suspense fallback={<BootSplash />}><DocsPage theme={theme} /></Suspense>} />
        <Route path="/admin" element={<main id="main-content" tabIndex={-1}><Suspense fallback={<p role="status" className="p-8">Loading…</p>}> <AdminPage currentUser={user} /> </Suspense></main>} />
        <Route path="*" element={
          <>
            {showLoginModal && (
              <Modal label="Sign in to VoidBox" onClose={handleLoginSuccess} className="vbm-dialog vbm-narrow">
                <Suspense fallback={null}><LoginPage
                  onSignIn={signIn}
                  onRequestCode={requestMagicLink}
                  onVerifyCode={verifyEmailCode}
                  onFinish={finishSignup}
                  onClose={handleLoginSuccess}
                  waiting={loginWaiting}
                /></Suspense>
              </Modal>
            )}

            {showLinkTelegram && user && (
              <Modal label={linkWaiting === undefined ? 'Link Telegram' : 'Reconnect Telegram'} onClose={() => setShowLinkTelegram(false)} className="vbm-dialog">
                <Suspense fallback={null}><LinkTelegramModal
                  onSendCode={sendLinkCode}
                  onVerifyCode={verifyLinkCode}
                  onVerify2FA={verifyLink2FA}
                  onQrStart={startLinkQr}
                  onQrWait={waitLinkQr}
                  onQrCancel={cancelLinkQr}
                  waiting={linkWaiting}
                  onClose={() => setShowLinkTelegram(false)}
                /></Suspense>
              </Modal>
            )}

            {showLanding ? (
              <main id="main-content" tabIndex={-1}>
                <Suspense fallback={<BootSplash />}>
                  <IntoTheVoid signedIn={!!user} onStart={user ? () => navigate('/dashboard') : triggerLoginModal} onSignIn={triggerLoginModal} />
                </Suspense>
              </main>
            ) : (<>
            {receiving ? (
              <header className="flex h-16 items-center justify-between border-b border-black/[0.07] px-5 dark:border-white/[0.08] md:px-12">
                <Link to="/" className="flex min-h-11 items-center text-[17px] font-medium text-black dark:text-white">VoidBox</Link>
                <button type="button" onClick={triggerLoginModal} className="h-10 rounded-xl border border-black/15 px-4 text-[13.5px] font-medium text-black hover:bg-black/[0.04] dark:border-white/15 dark:text-white dark:hover:bg-white/[0.06]">Sign in</button>
              </header>
            ) : (<>
            <Glass radius={24} bezel={24} strength={56} className="lg:hidden fixed top-2 left-3 right-3 z-30">
              <div className="px-3 py-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center">
                  {theme === 'dark' ? (
                    <img src="/dark.png" alt="VoidBox" className="w-8 h-8" />
                  ) : (
                    <img src="/light.png" alt="VoidBox" className="w-8 h-8" />
                  )}
                </div>
                <div className="flex items-center space-x-2">
                  <ThemeToggle theme={theme} onToggle={toggleTheme} />
                  {user && <button type="button" onClick={openSearch} aria-label="Search" aria-haspopup="dialog" title="Search"
                    className="w-10 h-10 rounded-full flex items-center justify-center text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"><Search size={19} /></button>}
                  <button
                    onClick={() => setShowNotifications(true)}
                    className="w-10 h-10 rounded-full flex items-center justify-center text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] relative" aria-label="Notifications"
                    title="Notifications"
                  >
                    <Bell size={18} />
                    {unreadNotificationsCount > 0 && (
                      <span className="absolute top-0.5 right-0.5 min-w-[15px] h-[15px] bg-black text-white dark:bg-white dark:text-black text-[9px] font-semibold tabular rounded-full flex items-center justify-center px-1 ring-2 ring-white dark:ring-black">
                        {unreadNotificationsCount}
                      </span>
                    )}
                  </button>
                  {user ? (
                    <button
                      type="button"
                      onClick={(e) => onAccount(e.currentTarget)}
                      aria-haspopup="menu"
                      aria-expanded={!!accountAnchor}
                      aria-label="Account"
                      className="w-10 h-10 rounded-xl overflow-hidden flex items-center justify-center bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10"
                      title="Profile"
                    >
                      {user.photo_url ? (
                        <img src={user.photo_url} alt={user.first_name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">
                          {(user.first_name?.[0] || '').toUpperCase()}
                        </span>
                      )}
                    </button>
                  ) : (
                    <button
                      onClick={triggerLoginModal}
                      className="px-3 h-9 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-black text-sm font-semibold"
                    >
                      Sign in
                    </button>
                  )}
                </div>
              </div>
            </div>
            </Glass>

            <div className="hidden lg:block">
              <Sidebar
                currentPage={navPage}
                theme={theme}
                user={user}
                triggerLoginModal={triggerLoginModal}
                toggleTheme={toggleTheme}
                onAccount={onAccount}
                accountOpen={!!accountAnchor}
                unreadNotificationsCount={unreadNotificationsCount}
                onNotificationClick={() => setShowNotifications(true)}
                onSearch={openSearch}
                onShortcuts={() => setShortcutsOpen(true)}
                activeFolder={currentPage === 'library' ? activeFolder : null}
              />
            </div>

            <MobileBottomNav
              currentPage={navPage}
              onPageChange={handlePageChange}
              isSignedIn={!!user}
              onSignIn={triggerLoginModal}
            />
            </>)}

            <main id="main-content" tabIndex={-1} className={receiving ? 'flex-1 min-w-0' : 'lg:ml-[72px] pt-[76px] lg:pt-0 pb-28 lg:pb-0 flex-1 min-w-0'}>
              {/* Outside <Routes>: opening a file preview used to unmount the Upload page and kill running uploads. */}
              <div style={{ display: knownPage && currentPage === 'upload' ? 'block' : 'none' }}>
                {(uploadWanted || !!user || currentPage === 'upload') && <Suspense fallback={currentPage === 'upload' ? <BootSplash /> : null}><UploadPage
                  key={visit}
                  pageDragging={pageDragging}
                  onCreateFolder={user ? createFolderInline : undefined}
                  dragLabel={dragLabel}
                  onPageChange={handlePageChange}
                  onFileAdd={handleFileAdd}
                  theme={theme}
                  user={user}
                  triggerLoginModal={(waiting) => { setLoginWaiting(waiting); setShowLoginModal(true); }}
                  onSetSecureUpload={setSecureUpload}
                  onRequestLinkTelegram={(waiting) => { setLinkWaiting(waiting); setShowLinkTelegram(true); }}
                  folders={folderNames}
                  pendingDropFiles={pendingDropFiles}
                  onConsumePendingDrop={() => setPendingDropFiles(null)}
                /></Suspense>}
              </div>
              <Routes>
                <Route path="/file/:slug" element={<PublicFilePreview theme={theme} user={user} files={files} updateFile={updateFile} refresh={() => { if (user) void fetchUserFiles(user.id).catch(() => {}); }} />} />
                <Route path="*" element={
                  <>
                    {(!knownPage || currentPage !== 'upload') && (
                      <AnimatePresence initial={false}>
                        <motion.div
                          key={`${visit}:${knownPage ? currentPage : 'missing'}`}
                          initial={reducedMotion ? false : { opacity: 0, y: 9 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: reducedMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
                        >
                          {knownPage ? (
                            <Suspense fallback={<p role="status" className="p-8">Loading…</p>}>{renderPage()}</Suspense>
                          ) : <NotFound signedIn={!!user} /> }
                        </motion.div>
                      </AnimatePresence>
                    )}
                  </>
                } />
              </Routes>
            </main>

            {user && <Suspense fallback={null}><TransferCenter key={user.id} /></Suspense>}
            {user && accountAnchor && <Suspense fallback={null}><AccountMenu anchor={accountAnchor} user={user} theme={theme} onToggleTheme={toggleTheme} onClose={() => setAccountAnchor(null)}
              onOpen={() => setProfileOpen(true)} onShortcuts={() => setShortcutsOpen(true)} onSignOut={() => void handleSignOut()} /></Suspense>}
            {user && profileOpen && (
                <Suspense fallback={null}><AccountDialog
                  theme={theme}
                  onToggleTheme={toggleTheme}
                  onClose={() => setProfileOpen(false)}
                  user={{
                    firstName: user.first_name || '',
                    lastName: user.last_name || '',
                    username: user.username || '',
                    email: user.email || '',
                    photoUrl: user.photo_url || '',
                    createdAt: user.created_at || '',
                    telegramLinked: user.telegram_linked,
                  }}
                  onSignOut={handleSignOut}
                  onUnlinkTelegram={async () => { await unlinkTelegram(); }}
                  onLinkTelegram={() => { setLinkWaiting(undefined); setShowLinkTelegram(true); }}
                  onChangeName={changeName}
                  onRequestPasswordChange={requestPasswordChange}
                  files={files}
                /></Suspense>
            )}
            </>)}
          </>
        } />
      </Routes>
      {user && leaving && <Suspense fallback={null}><SignOutDialog note={leaving.note} onClose={() => setLeaving(null)} onSignOut={() => { setLeaving(null); void leaving.go(); }} /></Suspense>}
      {user && <EncryptionDialogHost key={`encryption:${user.id}`} />}
      {user && <ShareHost key={`share:${user.id}`} onChanged={(slug, state) => setUserFiles(files.map((f) => (f.slug || f.id) === slug
        ? { ...f, access: state.access, shared_count: state.people.length } : f))}
        onIncluded={(slugs) => { const now = new Set(slugs); setUserFiles(files.map((f) => now.has(f.slug || f.id) && f.access !== 'link' ? { ...f, access: 'links' } : f)); }} />}
      {(newFolderOpen || folderDialogWanted) && <Suspense fallback={null}><NewFolderDialog
        open={newFolderOpen}
        onClose={() => setNewFolderOpen(false)}
        onCreate={async (name) => {
          try {
            const folder = await createFolder(name, null);
            openFolder(folder.id);
          } catch (e: unknown) {
            toast.error(folderErrorMessage(e, name));
          }
        }}
      /></Suspense>}
      {(showNotifications || notifWanted) && <Suspense fallback={null}><NotificationPanel
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
        notifications={notifications}
        readIds={readIds}
        onMarkAllRead={handleMarkAllRead}
        onMarkRead={handleMarkRead}
        onRefresh={fetchNotifications}
        refreshing={notificationsLoading}
      /></Suspense>}
      {user && searchOpen && <Suspense fallback={null}><SearchWindow files={files} loaded={filesFetched} theme={theme} onClose={() => setSearchOpen(false)}
        onOpenFile={(f) => navigate(`/file/${f.slug || f.id}`)} onOpenFolder={(id) => navigate(`/library?folder=${encodeURIComponent(id)}`, { state: { search: '' } })} onGo={navigate} onAction={runSearchAction}
        onSeeAll={(query) => navigate('/library', { state: { search: query } })} /></Suspense>}
      {shortcutsOpen && <Suspense fallback={null}><ShortcutsHelp onClose={() => setShortcutsOpen(false)} /></Suspense>}
    </div>
  );
}

export default App;
