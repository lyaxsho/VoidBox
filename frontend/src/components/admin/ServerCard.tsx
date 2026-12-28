import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../Toast';
import { RefreshCw, Server } from '../icons';
import {
  AdminError, ConfirmDialog, ErrorState, Skeleton, errMsg, formatDateTime, formatDuration, formatSize,
  ghostBtn, muted, panel, type AdminApi, type ConfirmSpec,
} from './shared';

export interface Health {
  uptime_s: number;
  started_at: string;
  node: string;
  version: string;
  memory: { rss: number; heapUsed: number; heapTotal: number };
  system: { total: number; free: number; load1: number };
  /** Missing from a server older than this page. */
  disk?: { total: number; used: number; free: number } | null;
  uploads: { running: number; waiting: number; concurrency: number };
  restart_cooldown_s: number;
}

const POLL_MS = 1500;
const GIVE_UP_MS = 90_000;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export default function ServerCard({ api }: { api: AdminApi }) {
  const toast = useToast();
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [restartingSince, setRestartingSince] = useState<number | null>(null);
  const [restartError, setRestartError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const h = await api<Health>('/health', { timeoutMs: 8000 });
      if (!alive.current) return;
      setHealth(h); setError('');
    } catch (e) {
      if (alive.current) setError(errMsg(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);
  // Keep "up for" and memory fresh while the panel is open (paused during a restart; the poller owns it then).
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    if (restartingSince) return;
    const refresh = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => clearInterval(refresh);
  }, [load, restartingSince]);

  const waitForNewProcess = async (requestedAt: string) => {
    const t0 = Date.now();
    setRestartingSince(t0);
    setRestartError('');
    await sleep(POLL_MS);
    while (alive.current && Date.now() - t0 < GIVE_UP_MS) {
      setNow(Date.now());
      try {
        const h = await api<Health>('/health', { timeoutMs: 3000 });
        // A process that started after the restart request is the new one.
        if (Date.parse(h.started_at) > Date.parse(requestedAt)) {
          if (!alive.current) return;
          setHealth(h); setError(''); setRestartingSince(null);
          toast.success(`Back online in ${Math.max(1, Math.round((Date.now() - t0) / 1000))} s`, 5000);
          return;
        }
      } catch { /* still down: keep waiting */ }
      await sleep(POLL_MS);
    }
    if (!alive.current) return;
    setRestartingSince(null);
    setRestartError('The API did not come back within 90 seconds. It may still be starting: wait a minute, then press Refresh. If it stays down, check the container on the server (docker compose ps, docker compose logs).');
  };

  const askRestart = () => setConfirm({
    title: 'Restart the API now?',
    body: 'Uploads in progress pause and resume automatically; video conversions stop. The site is unavailable for a few seconds.',
    confirmLabel: 'Restart now',
    run: async () => {
      try {
        const r = await api<{ restarting: boolean; at: string }>('/restart', { method: 'POST', timeoutMs: 10_000 });
        void waitForNewProcess(r.at);
      } catch (e) {
        if (e instanceof AdminError && e.status === 429) throw e;
        throw new Error(`Restart not sent: ${errMsg(e)}`);
      }
    },
  });

  const restarting = restartingSince !== null;
  const elapsed = restarting ? Math.max(0, Math.round((now - restartingSince!) / 1000)) : 0;
  const upFor = health ? formatDuration((now - Date.parse(health.started_at)) / 1000) : '';
  const sysUsed = health ? health.system.total - health.system.free : 0;

  const facts: [string, string, string?][] = health ? [
    ['Up for', upFor],
    ['Started', formatDateTime(health.started_at), new Date(health.started_at).toString()],
    ['Version', health.version],
    ['Node', health.node],
    ['API memory', `${formatSize(health.memory.rss)}`, `Heap ${formatSize(health.memory.heapUsed)} of ${formatSize(health.memory.heapTotal)}`],
    ['Server memory', `${Math.round((sysUsed / health.system.total) * 100)}% used`, `${formatSize(sysUsed)} of ${formatSize(health.system.total)} · load ${health.system.load1}`],
    ...(health.disk ? [['Server disk', `${Math.round((health.disk.used / health.disk.total) * 100)}% used`, `${formatSize(health.disk.used)} of ${formatSize(health.disk.total)} · ${formatSize(health.disk.free)} free`] as [string, string, string]] : []),
    ['Uploads', health.uploads.running || health.uploads.waiting ? `${health.uploads.running} running · ${health.uploads.waiting} waiting` : 'None running', `Up to ${health.uploads.concurrency} at once`],
  ] : [];

  const status = restarting ? 'Restarting' : error && !health ? 'Unreachable' : health ? 'Online' : 'Checking';

  return (
    <section aria-labelledby="admin-server" className={`${panel} p-5 sm:p-6`}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-[12px] border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.05] dark:bg-white/[0.06]"><Server size={18} /></span>
        <div className="min-w-0 flex-1">
          <h2 id="admin-server" className="font-serif text-[24px] leading-tight">Server</h2>
          <p className={`flex items-center gap-2 text-[13.5px] ${muted}`} aria-live="polite">
            <span aria-hidden className={`inline-block size-2 rounded-full ${status === 'Online' ? 'bg-[#a79ff0] shadow-[0_0_10px_#cfc9ff]' : status === 'Unreachable' ? 'bg-danger' : 'animate-pulse bg-black/30 dark:bg-white/40'}`} />
            {restarting ? `Restarting… ${elapsed} s` : status}
          </p>
        </div>
        <button type="button" onClick={askRestart} disabled={restarting || !health} className={ghostBtn}
          title={health?.restart_cooldown_s ? `Restarted moments ago; available in ${health.restart_cooldown_s} s` : undefined}>
          <RefreshCw size={14} className={restarting ? 'animate-spin' : ''} />
          {restarting ? 'Restarting…' : 'Restart backend'}
        </button>
      </div>

      {restartError && <div className="mt-4"><ErrorState message={restartError} onRetry={() => { setRestartError(''); void load(); }} /></div>}
      {error && !restarting && !restartError && <div className="mt-4"><ErrorState message={error} onRetry={() => void load()} retrying={loading} /></div>}

      <dl aria-busy={restarting} className={`mt-5 transition-opacity ${restarting ? 'opacity-40' : ''} grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-4`}>
        {health
          ? facts.map(([k, v, t]) => (
            <div key={k} className="min-w-0">
              <dt className={`text-[12.5px] ${muted}`}>{k}</dt>
              <dd title={t ?? v} className="truncate text-[15px] tabular">{v}</dd>
            </div>
          ))
          : loading && Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="min-w-0 space-y-1.5"><Skeleton className="h-3 w-16" /><Skeleton className="h-4 w-24" /></div>
          ))}
      </dl>
      {confirm && <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />}
    </section>
  );
}
