import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, FileText, HardDrive, Lock, RefreshCw, ShieldCheck, Users } from './icons';
import {
  API_ORIGIN, ErrorState, Skeleton, errMsg, formatSize, ghostBtn, inputCls, makeAdminApi, muted, panel, primaryBtn,
} from './admin/shared';
import ServerCard from './admin/ServerCard';
import UsersSection from './admin/UsersSection';
import FilesSection from './admin/FilesSection';
import AnnouncementsSection from './admin/AnnouncementsSection';

interface Stats {
  users: { total: number; verified: number; telegram: number };
  files: { total: number; secure: number; standard: number };
  storage: number;
}

interface AdminPageProps {
  currentUser?: { id?: string; is_admin?: boolean } | null;
}

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'drops', label: 'Drops' },
  { id: 'announcements', label: 'Announcements' },
] as const;
type Tab = typeof TABS[number]['id'];
const tabFromHash = (): Tab => (TABS.find(t => `#${t.id}` === window.location.hash)?.id ?? 'overview');

export default function AdminPage({ currentUser }: AdminPageProps) {
  const [secret, setSecret] = useState('');
  const authed = !!currentUser?.is_admin || !!secret;
  const api = useMemo(() => makeAdminApi(secret), [secret]);

  const [tab, setTabState] = useState<Tab>(tabFromHash);
  const setTab = (t: Tab) => { setTabState(t); history.replaceState(null, '', `#${t}`); };
  useEffect(() => {
    const onHash = () => setTabState(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // Bumped by the header's Refresh: remounts the open section so it reloads.
  const [refreshKey, setRefreshKey] = useState(0);

  const [stats, setStats] = useState<Stats | null>(null);
  const [statsError, setStatsError] = useState('');
  const [statsLoading, setStatsLoading] = useState(false);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    try { setStats(await api<Stats>('/stats')); setStatsError(''); }
    catch (e) { setStatsError(errMsg(e)); }
    finally { setStatsLoading(false); }
  }, [api]);

  useEffect(() => { if (authed) void loadStats(); }, [authed, loadStats]);

  if (!authed) return <SecretGate onOk={setSecret} />;

  const tiles = stats ? [
    { icon: Users, label: 'Users', value: stats.users.total, note: `${stats.users.verified} verified` },
    { icon: ShieldCheck, label: 'Telegram linked', value: stats.users.telegram, note: `of ${stats.users.total} users` },
    { icon: FileText, label: 'Drops', value: stats.files.total, note: `${stats.files.secure} secure · ${stats.files.standard} standard` },
    { icon: HardDrive, label: 'Storage used', value: formatSize(stats.storage), note: 'all drops' },
  ] : [];

  return (
    <div className="relative isolate min-h-screen px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+40px)] text-black dark:text-white sm:px-8 sm:pt-10 xl:px-12">
      <div className="mx-auto flex max-w-[1180px] flex-col gap-6">
        <header className="flex flex-wrap items-end gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Link to="/dashboard" className={`inline-flex w-fit items-center gap-1.5 text-[14px] ${muted} hover:text-black dark:hover:text-white`}><ArrowLeft size={15} />Back to VoidBox</Link>
            <h1 className="font-serif text-[40px] font-normal leading-[1.02] tracking-[-0.025em] sm:text-[56px]">Admin</h1>
            <p className={`text-[15px] ${muted}`}>People, drops, announcements and the API server.</p>
          </div>
          <button type="button" onClick={() => { void loadStats(); setRefreshKey(k => k + 1); }} disabled={statsLoading} className={ghostBtn}>
            <RefreshCw size={14} className={statsLoading ? 'animate-spin' : ''} />Refresh
          </button>
        </header>

        <nav aria-label="Admin sections" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
          <div role="tablist" className="flex w-max gap-1.5">
            {TABS.map(t => {
              const on = tab === t.id;
              const count = stats && t.id === 'users' ? stats.users.total : stats && t.id === 'drops' ? stats.files.total : null;
              return (
                <button key={t.id} type="button" role="tab" aria-selected={on} aria-controls={`admin-panel-${t.id}`} onClick={() => setTab(t.id)}
                  className={`h-10 whitespace-nowrap rounded-full border px-4 text-[14px] transition-colors ${on
                    ? 'border-[#cfc9ff]/60 bg-gradient-to-b from-[#cfc9ff]/[0.28] to-[#cfc9ff]/[0.08] font-medium'
                    : `border-black/10 dark:border-white/10 ${muted} hover:text-black dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.05]`}`}>
                  {t.label}{count !== null && <span className="ml-1.5 tabular opacity-60">{count.toLocaleString()}</span>}
                </button>
              );
            })}
          </div>
        </nav>

        <motion.div key={`${tab}-${refreshKey}`} id={`admin-panel-${tab}`} role="tabpanel" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="flex min-w-0 flex-col gap-5">
          {tab === 'overview' && <>
            {statsError && <ErrorState message={`Couldn't load the numbers. ${statsError}`} onRetry={() => void loadStats()} retrying={statsLoading} />}
            <section aria-label="Totals" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
              {stats ? tiles.map(s => (
                <div key={s.label} className={`${panel} flex min-w-0 items-center gap-3 px-3.5 py-3.5 sm:gap-4 sm:p-5`}>
                  <span className="hidden size-11 shrink-0 place-items-center rounded-[13px] border border-black/[0.06] bg-black/[0.05] dark:border-white/[0.08] dark:bg-white/[0.06] sm:grid"><s.icon size={18} /></span>
                  <span className="flex min-w-0 flex-col">
                    <strong className="truncate text-[22px] font-medium leading-tight tabular sm:text-[26px]">{typeof s.value === 'number' ? s.value.toLocaleString() : s.value}</strong>
                    <span className={`truncate text-[13.5px] ${muted}`}>{s.label}</span>
                    <span className="truncate text-[12px] text-black/45 dark:text-white/45" title={s.note}>{s.note}</span>
                  </span>
                </div>
              )) : !statsError && Array.from({ length: 4 }, (_, i) => (
                <div key={i} className={`${panel} space-y-2 p-5`}><Skeleton className="h-6 w-16" /><Skeleton className="h-3.5 w-24" /></div>
              ))}
            </section>
            <ServerCard api={api} />
          </>}
          {tab === 'users' && <UsersSection api={api} meId={currentUser?.id} onChanged={() => void loadStats()} />}
          {tab === 'drops' && <FilesSection api={api} onChanged={() => void loadStats()} />}
          {tab === 'announcements' && <AnnouncementsSection api={api} />}
        </motion.div>
      </div>
    </div>
  );
}

/** Fallback for operators without an admin account: the ADMIN_SECRET from the server's environment. */
function SecretGate({ onOk }: { onOk: (secret: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value) return;
    setBusy(true); setError('');
    try {
      const token = localStorage.getItem('voidbox_token');
      const res = await fetch(`${API_ORIGIN}/api/admin/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ secret: value }),
      });
      if (res.ok) onOk(value); else setError("That secret isn't right.");
    } catch {
      setError("Can't reach the API. Check your connection and try again.");
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10 text-black dark:text-white">
      <motion.form onSubmit={submit} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className={`${panel} w-full max-w-sm p-7 sm:p-9`}>
        <span className="mb-5 grid size-11 place-items-center rounded-[13px] border border-black/[0.06] bg-black/[0.05] dark:border-white/[0.08] dark:bg-white/[0.06]"><Lock size={18} /></span>
        <h1 className="font-serif text-[32px] leading-tight">Admin</h1>
        <p className={`mt-1.5 text-[14px] ${muted}`}>Sign in with an admin account, or enter the admin secret.</p>
        <label className="mt-6 flex flex-col gap-1.5 text-[13px] font-medium">
          Admin secret
          <input type="password" value={value} onChange={e => setValue(e.target.value)} autoFocus autoComplete="current-password" className={inputCls} aria-invalid={!!error} />
        </label>
        {error && <p role="alert" className="mt-2 text-[13px] text-danger">{error}</p>}
        <button type="submit" disabled={busy || !value} className={`${primaryBtn} mt-5 w-full`}>{busy ? 'Checking…' : 'Continue'}</button>
        <Link to="/dashboard" className={`mt-4 block text-center text-[13.5px] ${muted} hover:text-black dark:hover:text-white`}>Back to VoidBox</Link>
      </motion.form>
    </div>
  );
}
