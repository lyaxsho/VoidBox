import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Modal from '../Modal';
import { AlertTriangle, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Loader, RefreshCw, Search, X } from '../icons';

export const API_ORIGIN = (import.meta.env.VITE_BACKEND_URL || 'http://localhost:4000/api').replace(/\/api$/, '');

export class AdminError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

/** fetch for /api/admin/*: JSON in and out, server error text surfaced as the message. */
export type AdminApi = <T = unknown>(path: string, opts?: RequestInit & { timeoutMs?: number }) => Promise<T>;

export function makeAdminApi(secret: string): AdminApi {
  return async (path, opts = {}) => {
    const token = localStorage.getItem('voidbox_token');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (secret) headers['x-admin-secret'] = secret;
    const ctrl = new AbortController();
    const timer = opts.timeoutMs ? setTimeout(() => ctrl.abort(), opts.timeoutMs) : undefined;
    let res: Response;
    try {
      res = await fetch(`${API_ORIGIN}/api/admin${path}`, { ...opts, signal: ctrl.signal, headers: { ...headers, ...(opts.headers as Record<string, string> | undefined) } });
    } catch {
      throw new AdminError("Can't reach the API. Check your connection.", 0);
    } finally {
      if (timer) clearTimeout(timer);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = res.status === 403 ? 'Your account no longer has admin access.' : (data.error || `Request failed (${res.status})`);
      throw new AdminError(msg, res.status);
    }
    return data;
  };
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export const formatDate = (d: string | Date) =>
  new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

export const formatDateTime = (d: string | Date) =>
  new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function formatDuration(s: number): string {
  if (s < 60) return `${Math.max(0, Math.round(s))} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export interface Page<T> { items: T[]; total: number; pages: number }

/** Paged list loader: newest request wins, keeps rows while reloading, exposes setters for optimistic edits. */
export function usePagedList<T>(load: () => Promise<Page<T>>, deps: unknown[]) {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const page = await loadRef.current();
      if (id !== seq.current) return;
      setItems(page.items); setTotal(page.total); setPages(Math.max(1, page.pages)); setLoaded(true);
    } catch (e) {
      if (id === seq.current) setError(errMsg(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void reload(); }, deps);

  return { items, setItems, total, setTotal, pages, loading, loaded, error, reload };
}

// ── Look ─────────────────────────────────────────────────────────────────────

export const panel = 'rounded-[22px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]';
export const muted = 'text-black/55 dark:text-white/55';
export const primaryBtn = 'inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_10px_30px_-12px_rgba(185,177,245,0.6)] hover:brightness-105 active:translate-y-px disabled:opacity-50 disabled:pointer-events-none';
export const ghostBtn = 'inline-flex h-10 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium border border-black/10 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-50 disabled:pointer-events-none';
export const dangerBtn = 'inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold bg-red-500/15 text-danger hover:bg-red-500/25 disabled:opacity-50 disabled:pointer-events-none';
export const iconBtn = 'inline-grid size-9 shrink-0 place-items-center rounded-xl text-black/60 dark:text-white/65 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white disabled:opacity-40 disabled:pointer-events-none';
export const inputCls = 'w-full rounded-xl border border-black/10 dark:border-white/12 bg-white/70 dark:bg-white/[0.03] px-3.5 py-2.5 text-[14px] text-black dark:text-white placeholder:text-black/40 dark:placeholder:text-white/35 outline-none focus:border-[#cfc9ff] focus:ring-2 focus:ring-[#cfc9ff]/30';

export function Badge({ children, tone = 'plain', title }: { children: ReactNode; tone?: 'plain' | 'accent' | 'warn'; title?: string }) {
  const t = tone === 'accent'
    ? 'bg-[#cfc9ff]/25 text-[#3b3580] dark:text-[#e2deff] border-[#cfc9ff]/50'
    : tone === 'warn'
      ? 'bg-black/[0.03] dark:bg-white/[0.04] text-black/55 dark:text-white/55 border-dashed border-black/20 dark:border-white/20'
      : 'bg-black/[0.04] dark:bg-white/[0.06] text-black/70 dark:text-white/75 border-black/[0.06] dark:border-white/[0.08]';
  return <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] ${t}`}>{children}</span>;
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`block animate-pulse rounded-md bg-black/[0.07] dark:bg-white/[0.08] ${className}`} />;
}

export function ErrorState({ message, onRetry, retrying }: { message: string; onRetry: () => void; retrying?: boolean }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[18px] border border-black/10 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.04] px-4 py-3.5">
      <AlertTriangle size={16} className="shrink-0 text-danger" />
      <span className="min-w-0 flex-1 text-[14px] break-words">{message}</span>
      <button type="button" onClick={onRetry} disabled={retrying} className={ghostBtn}>
        <RefreshCw size={14} className={retrying ? 'animate-spin' : ''} />{retrying ? 'Retrying…' : 'Retry'}
      </button>
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="font-serif text-[22px]">{title}</p>
      {hint && <p className={`mt-1 text-[14px] ${muted}`}>{hint}</p>}
    </div>
  );
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="relative flex min-w-0 flex-1 sm:max-w-xs">
      <span className="sr-only">{label}</span>
      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-black/40 dark:text-white/40" />
      <input type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={label} className={`${inputCls} h-10 py-0 pl-9 pr-9`} />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange('')} className="absolute right-1 top-1/2 -translate-y-1/2 grid size-8 place-items-center rounded-lg text-black/45 dark:text-white/45 hover:text-black dark:hover:text-white">
          <X size={14} />
        </button>
      )}
    </label>
  );
}

export type Sort = { field: string; dir: 1 | -1 };
export const sortQuery = (s: Sort) => `${s.dir === -1 ? '-' : ''}${s.field}`;

/** Column header; sortable when `field` is given (click toggles direction, first click on a new column sorts descending). */
export function Th({ children, field, sort, onSort, align = 'left', className = '' }: {
  children: ReactNode; field?: string; sort?: Sort; onSort?: (s: Sort) => void; align?: 'left' | 'right'; className?: string;
}) {
  const active = field && sort?.field === field;
  const base = `sticky top-0 z-[1] bg-white/95 dark:bg-[#0b0b0b]/95 backdrop-blur px-4 py-3 text-[12px] font-medium uppercase tracking-[0.06em] text-black/50 dark:text-white/50 border-b border-black/[0.07] dark:border-white/[0.08] ${align === 'right' ? 'text-right' : 'text-left'} ${className}`;
  if (!field || !onSort || !sort) return <th scope="col" className={base}>{children}</th>;
  return (
    <th scope="col" className={base} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onSort({ field, dir: active ? (sort.dir === 1 ? -1 : 1) : -1 })}
        className={`inline-flex items-center gap-1 uppercase tracking-[0.06em] hover:text-black dark:hover:text-white ${active ? 'text-black dark:text-white' : ''}`}>
        {children}
        {active ? (sort.dir === 1 ? <ChevronUp size={13} /> : <ChevronDown size={13} />) : <ChevronDown size={13} className="opacity-30" />}
      </button>
    </th>
  );
}

export function Pager({ page, pages, total, noun, onPage }: { page: number; pages: number; total: number; noun: string; onPage: (p: number) => void }) {
  return (
    <div className="flex items-center gap-2 border-t border-black/[0.07] dark:border-white/[0.08] px-4 py-2.5">
      <span className={`flex-1 text-[13px] ${muted} tabular`}>{total.toLocaleString()} {noun}{total === 1 ? '' : 's'}{pages > 1 ? ` · page ${page} of ${pages}` : ''}</span>
      {pages > 1 && <>
        <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} className={iconBtn}><ChevronLeft size={16} /></button>
        <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} className={iconBtn}><ChevronRight size={16} /></button>
      </>}
    </div>
  );
}

export interface ConfirmSpec {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void> | void;
}

/** One confirm dialog for every risky action. Closes on success; shows the error inline on failure. */
export function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await spec.run(); onClose(); } catch (e) { setError(errMsg(e)); setBusy(false); }
  };
  return (
    <Modal label={spec.title} onClose={() => { if (!busy) onClose(); }} className="vbm-dialog">
      <div className="vb-drop-surface rounded-[22px] p-6 sm:p-7">
        <h2 className="font-serif text-[26px] leading-tight">{spec.title}</h2>
        <div className={`mt-2.5 text-[14.5px] leading-relaxed ${muted}`}>{spec.body}</div>
        {error && <p role="alert" className="mt-3 flex items-start gap-2 text-[13.5px] text-danger"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{error}</p>}
        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <button type="button" autoFocus disabled={busy} onClick={onClose} className={ghostBtn}>Cancel</button>
          <button type="button" disabled={busy} onClick={() => void go()} className={spec.danger ? dangerBtn : primaryBtn}>
            {busy && <Loader size={14} />}{spec.confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
