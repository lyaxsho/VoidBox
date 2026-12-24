/**
 * "Extract an archive" (Phase 3 mockup, section 5; bottom sheet on phones, section 7).
 *
 * - ExtractDialog: pick the destination (FolderTreePicker), new-folder toggle, summary, start.
 * - trackExtract(): follows the server job (GET /extract-jobs/:id every second) in a toast that
 *   lives outside the page tree, so it survives navigation. Its own React root is mounted on
 *   document.body the first time an extraction starts.
 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion } from 'framer-motion';
import Glass from './Glass';
import { AlertTriangle, Check, ChevronDown, ChevronRight, X } from './icons';
import { FolderGlyph, FolderTreePicker } from './MoveDialog';
import { formatSize } from './DropsList';
import { onLeaveAccount, sameAccount } from '../lib/account';
import { EXTRACTABLE, FolderApiError, extractArchive, getExtractJob, refreshFolders, useFolders, type ExtractJob } from '../lib/folders';
import type { ZipEntry } from '../lib/zipList';

/** The mockup's extract glyph (archive lid + up arrow). */
export function ExtractIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      <rect x="3.5" y="4" width="17" height="5" rx="1.5" /><path d="M5 9v10.5h5M19 9v3M15 21v-7M12 17l3-3 3 3" />
    </svg>
  );
}

export const isExtractable = (name?: string | null) => !!name && EXTRACTABLE.test(name);
export const archiveBaseName = (name: string) => name.replace(/\.(zip|tar\.gz|tgz|tar)$/i, '') || name;
const archiveKindLabel = (name: string) => (/\.zip$/i.test(name) ? 'ZIP' : /\.tar$/i.test(name) ? 'TAR' : 'TAR.GZ');
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// ── ZIP summary (same rules as backend/src/extract.ts, so the dialog can say what will happen) ──
export interface ArchiveSummary { files: number; folders: number; bytes: number; skipped: { path: string; reason: string }[]; strips: boolean }
const SKIP_NAMES = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|\.git)(\/|$)/i;
function safePath(raw: string): string | null {
  const p = raw.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}
export function summarizeZip(entries: ZipEntry[], archiveName: string): ArchiveSummary {
  const skipped: ArchiveSummary['skipped'] = [];
  const good: { rel: string; size: number }[] = [];
  let systemDirs = false;
  for (const e of entries) {
    if (e.dir || e.name.endsWith('/')) continue;
    const rel = safePath(e.name);
    if (!rel) { skipped.push({ path: e.name, reason: 'unsafe path' }); continue; }
    if (SKIP_NAMES.test(rel)) { systemDirs = true; continue; }
    good.push({ rel, size: e.size });
  }
  if (systemDirs) skipped.push({ path: '__MACOSX / .DS_Store', reason: 'system files' });
  const tops = new Set(good.map((g) => g.rel.split('/')[0]));
  const only = [...tops][0];
  const strips = tops.size === 1 && good.every((g) => g.rel.includes('/')) && only.toLowerCase() === archiveBaseName(archiveName).trim().toLowerCase();
  const dirs = new Set<string>();
  for (const g of good) {
    const placed = strips ? g.rel.slice(only.length + 1) : g.rel;
    const parts = placed.split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/').toLowerCase());
  }
  return { files: Math.min(good.length, 10_000), folders: dirs.size, bytes: good.reduce((s, g) => s + g.size, 0), skipped, strips };
}

/** Readable copy for the POST errors. */
function startErrorMessage(e: unknown): string {
  if (e instanceof FolderApiError) {
    if (e.status === 400) return 'Only .zip, .tar, .tar.gz and .tgz archives can be extracted.';
    if (e.status === 413) return 'This archive is over the 4 GB extract limit. Download it and unpack it on your computer.';
    if (e.status === 429) return 'Three extractions are already running. Try again when one finishes.';
    if (e.status === 507) return 'The server is short on disk space right now. Try again in a little while.';
    if (e.status === 404) return e.message === 'Destination folder not found' ? 'That folder no longer exists. Pick another one.' : 'This archive is no longer in your drops.';
    return e.message;
  }
  return e instanceof Error ? e.message : 'Could not start extracting.';
}

// ── Dialog ───────────────────────────────────────────────────────────────────────────────────
interface DialogProps {
  open: boolean;
  onClose: () => void;
  slug: string;
  name: string;
  size: number;
  /** Folder the archive is in (null = My Drops): the default destination. */
  folderId: string | null;
  /** ZIP only, from the archive preview's entry list. */
  summary?: ArchiveSummary | null;
  /** Used by the progress toast when the job ends. */
  navigate: (to: string) => void;
  onRefresh?: () => void;
}

export function ExtractDialog({ open, onClose, slug, name, size, folderId, summary, navigate, onRefresh }: DialogProps) {
  const tree = useFolders();
  const [dest, setDest] = useState<string | null>(folderId);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newFolder, setNewFolder] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isZip = /\.zip$/i.test(name);
  const base = archiveBaseName(name);

  useEffect(() => {
    if (!open) return;
    setDest(folderId && tree.byId.has(folderId) ? folderId : null);
    setPicking(false); setCreating(false); setNewFolder(true); setBusy(false); setError('');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !creating) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, creating]);

  const destName = dest ? tree.byId.get(dest)?.name ?? 'Folder' : 'My Drops';
  const destPath = ['My Drops', ...tree.pathTo(dest).map((f) => f.name)].join(' / ');
  const subtitle = isZip && summary
    ? `ZIP · ${plural(summary.files, 'file')} · ${formatSize(summary.bytes)} unpacked`
    : `${archiveKindLabel(name)} · ${formatSize(size)}${isZip ? '' : ' · contents are counted while extracting'}`;

  const start = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const job = await extractArchive(slug, dest, newFolder);
      trackExtract(job, { navigate, onRefresh, destName: newFolder ? base : destName });
      onClose();
    } catch (e) {
      setError(startErrorMessage(e));
      setBusy(false);
    }
  };

  const ghost = 'inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-black/15 px-3.5 text-[13.5px] font-medium hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:hover:bg-white/[0.06]';
  const muted = 'text-black/58 dark:text-white/58';
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[9000] flex items-end justify-center sm:items-center sm:p-6 vb-scrim"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={onClose}>
          <motion.div role="dialog" aria-modal="true" aria-labelledby="vb-extract-title"
            initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()} className="w-full sm:max-w-[480px]">
            <Glass radius={24} className="text-black dark:text-white max-sm:!rounded-b-none">
              <div className="relative flex max-h-[92dvh] flex-col overflow-y-auto p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:p-6">
                <span aria-hidden="true" className="mx-auto -mt-2 mb-3.5 h-1 w-10 shrink-0 rounded-full bg-black/15 dark:bg-white/15 sm:hidden" />
                <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 hidden size-8 place-items-center rounded-[10px] bg-black/[0.05] text-black/60 dark:bg-white/[0.06] dark:text-white/60 sm:grid"><X size={16} /></button>
                <h2 id="vb-extract-title" className="pr-10 font-serif text-[24px] font-normal leading-[1.15] tracking-[-0.015em]">
                  <span className="block truncate">Extract “{name}”</span>
                  <small className={`mt-1 block font-sans text-[13px] tracking-normal ${muted}`}>{subtitle}</small>
                </h2>

                <span className={`mt-4 mb-2 block text-[12.5px] font-medium ${muted}`}>Extract to</span>
                {picking ? (
                  <>
                    <FolderTreePicker className="max-h-[38dvh] overflow-y-auto" value={dest} onChange={(id) => setDest(id)}
                      creating={creating} onCreateDone={() => setCreating(false)} />
                    <div className="mt-2 flex items-center gap-2">
                      <button type="button" className={`${ghost} !h-9`} disabled={creating} onClick={() => setCreating(true)}>New folder here</button>
                      <span className="flex-1" />
                      <button type="button" className={`${ghost} !h-9`} disabled={creating} onClick={() => setPicking(false)}>Done</button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-3 rounded-[14px] border border-black/[0.12] bg-black/[0.02] py-2.5 pl-3 pr-2.5 dark:border-white/[0.12] dark:bg-white/[0.04]">
                    <FolderGlyph size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px]">{destName}</div>
                      <div className={`truncate text-[12px] ${muted}`} title={destPath}>{destPath}</div>
                    </div>
                    <button type="button" className={`${ghost} !h-8 !px-3 !text-[12.5px]`} onClick={() => setPicking(true)}>Change</button>
                  </div>
                )}

                <label className="mt-4 flex cursor-pointer items-center gap-3">
                  <span className="min-w-0 flex-1 text-[14px]">
                    Put files in a new folder “<span className="break-all">{base}</span>”
                    {isZip && summary?.strips && <small className={`hidden text-[12.5px] sm:block ${muted}`}>The archive’s own top folder is dropped, so there’s no folder inside a folder.</small>}
                  </span>
                  <button type="button" role="switch" aria-checked={newFolder} onClick={() => setNewFolder((v) => !v)}
                    className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${newFolder ? 'bg-[#a89de9]' : 'bg-black/20 dark:bg-white/20'}`}>
                    <span className={`absolute top-[3px] size-4 rounded-full bg-white transition-[left] ${newFolder ? 'left-[19px]' : 'left-[3px]'}`} />
                  </button>
                </label>

                {isZip && summary ? (
                  <>
                    <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-black/[0.08] px-3 py-2.5 text-[13px] dark:border-white/[0.08]">
                      <span className={muted}>Will create</span>
                      <b className="font-medium tabular-nums">{plural(summary.files, 'file')}{summary.folders ? ` · ${plural(summary.folders, 'folder')}` : ''} · {formatSize(summary.bytes)}</b>
                    </div>
                    {summary.skipped.length > 0 && (
                      <div className="mt-2.5 flex gap-2.5 rounded-xl bg-[#f5b14c]/[0.1] px-3 py-2.5 text-[12.5px] text-black/75 dark:text-white/75">
                        <AlertTriangle size={15} className="mt-px shrink-0 text-[#c98a1c] dark:text-[#f5b14c]" />
                        <div className="min-w-0 flex-1">
                          <span>{plural(summary.skipped.length, 'entry', 'entries')} will be skipped</span>
                          <ul className="mt-1 font-mono text-[12px]">
                            {summary.skipped.slice(0, 5).map((s) => (
                              <li key={s.path} className="flex justify-between gap-2.5 py-px"><span className="min-w-0 truncate" title={s.path}>{s.path}</span><em className="shrink-0 font-sans not-italic opacity-80">{s.reason}</em></li>
                            ))}
                            {summary.skipped.length > 5 && <li className="font-sans opacity-80">and {summary.skipped.length - 5} more</li>}
                          </ul>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={`mt-4 flex gap-2.5 rounded-xl bg-black/[0.04] px-3 py-2.5 text-[12.5px] dark:bg-white/[0.05] ${muted}`}>
                    <AlertTriangle size={15} className="mt-px shrink-0" />
                    <span>Stops at <b className="font-medium text-black dark:text-white">10,000 entries</b> or <b className="font-medium text-black dark:text-white">4 GB unpacked</b>, whichever comes first. Anything extracted up to then is kept. Links and unsafe paths are skipped.</span>
                  </div>
                )}

                {error && <p role="alert" className="mt-3 flex gap-2 text-[13px] text-danger"><AlertTriangle size={15} className="mt-px shrink-0" />{error}</p>}
                <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
                  <button type="button" className={`${ghost} max-sm:hidden`} onClick={onClose}>Cancel</button>
                  <button type="button" disabled={busy || creating} onClick={() => void start()}
                    className="vb-primary inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-[14px] font-semibold disabled:opacity-50 max-sm:w-full">
                    <ExtractIcon size={16} />{busy ? 'Starting…' : 'Extract'}
                  </button>
                </div>
              </div>
            </Glass>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ── Progress toast (global, survives navigation) ─────────────────────────────────────────────
interface Tracked { job: ExtractJob; navigate: (to: string) => void; onRefresh?: () => void; destName: string; lostTrack?: boolean }
let tracked: Tracked[] = [];
const listeners = new Set<() => void>();
const setTracked = (next: Tracked[]) => { tracked = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const update = (id: string, patch: Partial<Tracked>) => setTracked(tracked.map((t) => (t.job.id === id ? { ...t, ...patch } : t)));
const dismiss = (id: string) => setTracked(tracked.filter((t) => t.job.id !== id));

onLeaveAccount(() => setTracked([]));

let mounted = false;
function ensureHost() {
  if (mounted || typeof document === 'undefined') return;
  mounted = true;
  const el = document.createElement('div');
  el.id = 'vb-extract-toasts';
  document.body.appendChild(el);
  createRoot(el).render(<ExtractToasts />);
}

const finished = (j: ExtractJob) => j.state === 'done' || j.state === 'failed';

/** Follow a started job in a toast until it ends; refreshes folders and drops when it does. */
export function trackExtract(job: ExtractJob, ctx: { navigate: (to: string) => void; onRefresh?: () => void; destName: string }) {
  ensureHost();
  setTracked([...tracked.filter((t) => t.job.id !== job.id), { job, ...ctx }]);
  let misses = 0;
  const same = sameAccount();
  const poll = async () => {
    if (!same()) return;
    try {
      const next = await getExtractJob(job.id);
      if (!same()) return;
      misses = 0;
      update(job.id, { job: next });
      if (finished(next)) {
        void refreshFolders().catch(() => {});
        ctx.onRefresh?.();
        window.dispatchEvent(new CustomEvent('vb-drops-changed'));
        return;
      }
    } catch (e) {
      // 404: the server restarted and forgot the job. Network blips: keep trying for a while.
      if ((e instanceof FolderApiError && e.status === 404) || ++misses > 30) {
        update(job.id, { lostTrack: true });
        void refreshFolders().catch(() => {});
        ctx.onRefresh?.();
        return;
      }
    }
    setTimeout(() => void poll(), 1000);
  };
  setTimeout(() => void poll(), 1000);
}

function ExtractToasts() {
  const list = useSyncExternalStore(subscribe, () => tracked, () => tracked);
  return (
    <div className="pointer-events-none fixed bottom-24 left-1/2 z-[100001] flex -translate-x-1/2 flex-col items-center gap-2.5 lg:bottom-6 lg:left-auto lg:right-6 lg:translate-x-0 lg:items-end">
      <AnimatePresence initial={false}>
        {list.map((t) => (
          <motion.div key={t.job.id} layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="pointer-events-auto w-[min(92vw,30rem)]">
            <ExtractCard t={t} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function ExtractCard({ t }: { t: Tracked }) {
  const { job } = t;
  const [details, setDetails] = useState(false);
  const running = !finished(job) && !t.lostTrack;
  const folderName = job.folder_name || t.destName;
  const openFolder = () => { t.navigate(job.folder_id ? `/library?folder=${encodeURIComponent(job.folder_id)}` : '/library'); dismiss(job.id); };
  // A clean finish goes away on its own; anything worth reading stays until closed.
  useEffect(() => {
    if (job.state !== 'done' || job.skipped_count > 0 || job.limit_reached) return;
    const id = setTimeout(() => dismiss(job.id), 10000);
    return () => clearTimeout(id);
  }, [job.state, job.skipped_count, job.limit_reached, job.id]);

  let icon: React.ReactNode = <ExtractIcon size={17} />;
  let tone = 'bg-black/[0.06] dark:bg-white/[0.08]';
  let title: string; let sub: React.ReactNode = null; let action: React.ReactNode = null;
  const link = 'shrink-0 whitespace-nowrap px-2 text-[13px] font-medium text-[#5d52c4] hover:underline dark:text-[#cfc9ff]';
  const pct = job.total ? Math.min(100, Math.round((job.done / job.total) * 100)) : null;

  if (t.lostTrack) {
    icon = <AlertTriangle size={17} />; tone = 'bg-[#f5b14c]/[0.14] text-[#c98a1c] dark:text-[#f5b14c]';
    title = `Lost track of ${job.archive}`;
    sub = 'The server stopped reporting progress. Check the folder for what was extracted.';
    action = <button type="button" className={link} onClick={openFolder}>Open folder</button>;
  } else if (running) {
    title = `Extracting ${job.archive}`;
    sub = job.total != null
      ? `${job.done.toLocaleString()} of ${plural(job.total, 'file')} · into ${folderName}`
      : `${plural(job.done, 'file')} so far${job.bytes ? ` · ${formatSize(job.bytes)}` : ''}`;
  } else if (job.state === 'failed') {
    icon = <X size={16} strokeWidth={2} />; tone = 'bg-danger text-white';
    title = `Couldn’t extract ${job.archive}`;
    sub = job.error || 'Something went wrong while extracting.';
    if (job.done > 0) action = <button type="button" className={link} onClick={openFolder}>Open folder</button>;
  } else if (job.limit_reached) {
    icon = <AlertTriangle size={17} />; tone = 'bg-[#f5b14c]/[0.14] text-[#c98a1c] dark:text-[#f5b14c]';
    title = job.done + job.skipped_count >= 10000 ? 'Stopped at 10,000 files' : 'Stopped at 4 GB unpacked';
    sub = `${folderName} has what was extracted so far (${plural(job.done, 'file')})`;
    action = <button type="button" className={link} onClick={openFolder}>Open folder</button>;
  } else {
    icon = <Check size={16} strokeWidth={2} />; tone = 'bg-[#cfc9ff]/[0.2] text-[#5d52c4] dark:text-[#cfc9ff]';
    title = `Extracted ${plural(job.done, 'file')} into ${folderName}`;
    action = <button type="button" className={link} onClick={openFolder}>Open folder</button>;
  }
  const skippedLine = !running && job.skipped_count > 0 && (
    <button type="button" onClick={() => setDetails((v) => !v)} aria-expanded={details}
      className="inline-flex items-center gap-1 text-[12.5px] text-black/58 hover:text-black dark:text-white/58 dark:hover:text-white">
      {job.skipped_count.toLocaleString()} skipped · Details {details ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </button>
  );

  return (
    <div className="vb-glass rounded-[18px] border border-black/[0.08] py-3 pl-3.5 pr-2.5 text-black shadow-[0_18px_50px_rgba(0,0,0,0.18)] dark:border-white/[0.1] dark:text-white">
      <div className="flex items-center gap-3">
        <span className={`grid size-9 shrink-0 place-items-center rounded-[11px] ${tone}`}>{icon}</span>
        <div className="min-w-0 flex-1" role="status" aria-live="polite">
          <div className="truncate text-[13.5px] font-medium" title={title}>{title}</div>
          {sub && <div className="text-[12.5px] text-black/58 [overflow-wrap:anywhere] dark:text-white/58">{sub}</div>}
          {skippedLine}
          {running && (
            <div className="mt-1.5 h-[5px] overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.08]">
              {pct != null
                ? <i className="block h-full rounded-full bg-gradient-to-r from-[#a89de9] to-[#d4cdf8] transition-[width] duration-500" style={{ width: `${Math.max(3, pct)}%` }} />
                : <motion.i className="block h-full w-1/4 rounded-full bg-gradient-to-r from-[#a89de9] to-[#d4cdf8] opacity-70" animate={{ x: ['-100%', '400%'] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }} />}
            </div>
          )}
        </div>
        {action}
        {!running && <button type="button" onClick={() => dismiss(job.id)} aria-label="Dismiss" className="shrink-0 rounded-full p-1.5 text-black/40 hover:bg-black/[0.06] hover:text-black dark:text-white/40 dark:hover:bg-white/10 dark:hover:text-white"><X size={13} /></button>}
      </div>
      {details && job.skipped.length > 0 && (
        <ul className="ml-12 mr-2 mt-2 max-h-40 overflow-y-auto border-t border-black/[0.08] pt-2 font-mono text-[12px] dark:border-white/[0.08]">
          {job.skipped.map((s, i) => (
            <li key={i} className="flex justify-between gap-2.5 py-px"><span className="min-w-0 truncate" title={s.path}>{s.path}</span><em className="shrink-0 font-sans not-italic text-black/58 dark:text-white/58">{s.reason}</em></li>
          ))}
          {job.skipped_count > job.skipped.length && <li className="font-sans text-black/58 dark:text-white/58">and {(job.skipped_count - job.skipped.length).toLocaleString()} more</li>}
        </ul>
      )}
    </div>
  );
}
