import ContinueWatching from './ContinueWatching';
import { CardLighting, VaultRows } from './VaultSurfaces';
import StarBorder from './approved/StarBorder/StarBorder';
import Folder from './approved/Folder/Folder';
import { FolderBadge } from './FolderLookDialog';
import { useReducedMotion } from 'framer-motion';
import CountUp from './approved/CountUp/CountUp';
import { Atmosphere } from './approved/atmosphere';
import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import type { FileItem, PageType } from '../types';
import { Clock, FolderOpen, FolderPlus, FileText, Send, Zap, Upload, Plus, Lock } from './icons';
import { requireVault, useVault, withoutLocked } from '../lib/vault';
import { useToast } from './Toast';
import { dropSize, fileKind, formatSize, relativeTime } from './DropsList';
import MiddleName from './MiddleName';
import { useMaxUploadText } from '../hooks/useMaxUpload';
import { shortDate } from '../lib/dates';
import { TiltCard } from './physics/TiltCard';
import DashboardSearch from './DashboardSearch';
import { useFolders, folderHex } from '../lib/folders';
import { noteDay } from '../lib/dates';
import { shownName } from '../lib/fileName';
import { useFolderStars } from '../hooks/useFolderStars';
import { countLabel, isLive, isLocked, subtreeTotals } from '../lib/folderCopy';

interface Props {
  files: FileItem[];
  /** @deprecated unused: folders come from lib/folders.ts. */
  folders?: string[];
  firstName?: string;
  userId: string;
  onPageChange: (page: PageType) => void;
  onOpenFile: (f: FileItem, list?: FileItem[]) => void;
  /** Folder id. */
  onOpenFolder: (id: string) => void;
  onNewFolder: () => void;
  /** The drops list failed to load: show Retry instead of zeros. */
  loadError?: string | null;
  onRetry?: () => void;
  retrying?: boolean;
  /** The drops list has arrived. Until then nothing is called empty. */
  loaded: boolean;
  telegramLinked?: boolean;
  onLinkTelegram: () => void;
}

const DAY = 86_400_000;
const EASE = [0.22, 1, 0.36, 1] as const;

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

type Bucket = 'Videos' | 'Archives' | 'Documents' | 'Images and other';
function bucketOf(f: FileItem): Bucket {
  const m = f.mimetype || '';
  const ext = (f.name || '').split('.').pop()?.toLowerCase() || '';
  if (m.startsWith('video/')) return 'Videos';
  if (['zip', 'rar', 'tar', 'gz', '7z', 'bz2'].includes(ext)) return 'Archives';
  if (f.type === 'note' || m === 'application/pdf' || m.startsWith('text/') || ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'md', 'txt', 'json'].includes(ext)) return 'Documents';
  return 'Images and other';
}
const BUCKET_COLOR: Record<Bucket, string> = {
  Videos: 'var(--vb-part-1)',
  Archives: 'var(--vb-part-2)',
  Documents: 'var(--vb-part-3)',
  'Images and other': 'var(--vb-part-4)',
};

const panel = 'rounded-[22px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]';

const tile = 'grid shrink-0 place-items-center rounded-[14px] bg-[#6f64d6]/[0.12] text-[#5d52c4] dark:bg-[#cfc9ff]/[0.13] dark:text-[#cfc9ff]';
const quietButton = 'inline-flex whitespace-nowrap min-h-[46px] items-center justify-center gap-2 rounded-[14px] border border-black/10 px-4 text-[13.5px] font-medium text-black hover:bg-black/[0.045] dark:border-white/[0.11] dark:text-white dark:hover:bg-white/[0.055]';
const muted = 'text-black/60 dark:text-white/60';

/** A new account: three things to do first, then what will show here. */
function FirstSteps({ onUpload, onNote, onFolder, onLinkTelegram, telegramLinked }: { onUpload: () => void; onNote: () => void; onFolder: () => void; onLinkTelegram: () => void; telegramLinked?: boolean }) {
  const max = useMaxUploadText();
  const steps = [
    { icon: Upload, title: 'Upload a file', text: `Up to ${max} each. There is no limit on how much you keep.`, button: 'Upload files', run: onUpload },
    { icon: FileText, title: 'Write a note', text: 'Notes sit next to your files and can be shared the same way.', button: 'Write a note', run: onNote },
    telegramLinked
      ? { icon: FolderPlus, title: 'Make a folder', text: 'Keep a subject or a trip together, and share it with one link.', button: 'New folder', run: onFolder }
      : { icon: Send, title: 'Link Telegram', text: 'Optional. Files then go to a private channel on your own account.', button: 'Link Telegram', run: onLinkTelegram },
  ];
  return (<>
    <section className="grid gap-3 lg:grid-cols-3 lg:gap-4">
      {steps.map((s, i) => (
        <div key={s.title} className={`${panel} flex flex-col gap-2 p-[18px] text-[14.5px] leading-normal lg:min-h-[236px] lg:p-6 ${muted}`}>
          <span className={`${tile} mb-2 size-[46px]`}><s.icon size={22} /></span>
          <h2 className="font-serif text-[25px] font-normal leading-[1.15] text-black dark:text-white">{s.title}</h2>
          <p>{s.text}</p>
          <button type="button" onClick={s.run} className={i ? `${quietButton} mt-2 self-start !text-[14.5px] lg:mt-auto` : 'mt-2 min-h-[46px] self-start rounded-[14px] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] px-[18px] text-[14.5px] font-semibold text-[#0b0a14] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105 lg:mt-auto'}>{s.button}</button>
        </div>
      ))}
    </section>
    <section className="hidden grid-cols-2 gap-4 pb-6 lg:grid" aria-label="What will show here">
      <div className={`${panel} flex min-h-[300px] flex-col items-center justify-center gap-4 p-6 text-center text-[14.5px] ${muted}`}>
        <svg width="132" height="132" viewBox="0 0 170 170" aria-hidden="true"><circle cx="85" cy="85" r="68" fill="none" className="stroke-black/[0.08] dark:stroke-white/[0.09]" strokeWidth="12" /></svg>
        <p><b className="block text-[16px] font-medium text-black dark:text-white">Storage</b>What you keep shows here, by type.</p>
      </div>
      <div className={`${panel} flex min-h-[300px] flex-col items-center justify-center gap-4 p-6 text-center text-[14.5px] ${muted}`}>
        <span className={`${tile} size-[52px]`}><Clock size={23} /></span>
        <p><b className="block text-[16px] font-medium text-black dark:text-white">Your last 7 days</b>Uploads show here, day by day.</p>
      </div>
    </section>
  </>);
}

/** Signed-in home: what is in the vault right now, at a glance. All numbers come from the user's drops. */
const recentLine = (f: FileItem) => (f.type === 'note' ? `Note · ${noteDay(f)}` : `${dropSize(f)} · ${relativeTime(f.created_at || f.uploadedAt)}`);

const DashboardPage: React.FC<Props> = ({ files, firstName, userId, onPageChange, onOpenFile, onOpenFolder, onNewFolder, loadError, onRetry, retrying, loaded, telegramLinked, onLinkTelegram }) => {
  const reduce = useReducedMotion();
  const tree = useFolders();
  const stars = useFolderStars(userId, tree.folders, tree.loaded);
  const pinned = useMemo(() => new Set(stars.starred), [stars.starred]);
  const [hoverFolder, setHoverFolder] = React.useState<string | null>(null);
  const all = useMemo(() => files.filter(isLive), [files]);
  const { status: vaultStatus } = useVault();
  // Numbers and rows alike leave locked files out; the line under the numbers says so.
  const live = useMemo(() => withoutLocked(all, tree.byId, vaultStatus), [all, tree.byId, vaultStatus]);
  const toast = useToast();
  const stats = useMemo(() => {
    const now = Date.now();
    const created = (f: FileItem) => new Date(f.created_at || f.uploadedAt || 0).getTime();
    const week = live.filter((f) => now - created(f) < 7 * DAY);
    const total = live.reduce((s, f) => s + (f.size || 0), 0);
    const byBucket = new Map<Bucket, number>();
    live.forEach((f) => byBucket.set(bucketOf(f), (byBucket.get(bucketOf(f)) || 0) + (f.size || 0)));
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
    const days = Array.from({ length: 7 }, (_, i) => {
      const start = startOfToday.getTime() - (6 - i) * DAY;
      const made = live.filter((f) => created(f) >= start && created(f) < start + DAY);
      const bytes = made.reduce((s, f) => s + (f.size || 0), 0);
      return { label: new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(start)), bytes, count: made.length, today: i === 6 };
    });
    // Starred folders first, then the fullest (drops anywhere inside).
    const totals = (id: string) => subtreeTotals(tree.folders, id);
    const topFolders = tree.folders
      .map((f) => { const t = totals(f.id); return { id: f.id, name: f.name, folders: f.subfolders, count: t.drops, encrypted: f.encrypted, pinned: pinned.has(f.id), color: f.color, icon: f.icon }; })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.count - a.count)
      .slice(0, 3);
    const recent = [...live].sort((a, b) => created(b) - created(a)).slice(0, 8);
    return {
      drops: live.length,
      notes: live.filter((f) => f.type === 'note').length,
      folders: tree.folders.length,
      weekCount: week.length,
      weekBytes: week.reduce((s, f) => s + (f.size || 0), 0),
      total,
      buckets: (['Videos', 'Archives', 'Documents', 'Images and other'] as Bucket[]).map((b) => ({ b, bytes: byBucket.get(b) || 0 })),
      days,
      topFolders,
      recent,
      lastUpload: recent[0] && created(recent[0]),
    };
  }, [live, tree, pinned]);

  // Locked files count as "something here": only an account with nothing at all gets the first steps.
  const ready = loaded && tree.loaded;
  const fresh = ready && !loadError && all.length === 0 && tree.folders.length === 0;
  const quietWeek = ready && stats.days.every((d) => d.count === 0);
  const maxDay = Math.max(1, ...stats.days.map((d) => d.bytes));
  const C = 2 * Math.PI * 68;
  let offset = 0;
  const arcs = stats.buckets.filter((x) => x.bytes > 0).map(({ b, bytes }) => {
    const len = stats.total ? (bytes / stats.total) * C : 0;
    const arc = { b, len: Math.max(0, len - 6), offset };
    offset += len;
    return arc;
  });

  const statCards = [
    { label: 'Drops', value: String(stats.drops), icon: FolderOpen, note: stats.weekCount ? `+${stats.weekCount} this week` : '' },
    { label: 'Notes', value: String(stats.notes), icon: FileText, note: '' },
    { label: 'Folders', value: String(stats.folders), icon: FolderOpen, note: '' },
    { label: 'This week', value: formatSize(stats.weekBytes), icon: Zap, note: '' },
  ];

  return (
    <div className="relative isolate min-h-screen px-5 md:px-12 py-8 xl:py-10 text-black dark:text-white">
      <Atmosphere kind="veil" />
      <div className="max-w-[1180px] mx-auto flex flex-col gap-7">
        <header className="flex flex-wrap items-start gap-4">
          <div className="flex-1 min-w-[min(300px,100%)] flex flex-col gap-2">
            <span className="text-[16px] text-black/70 dark:text-white/75">{greeting()}{firstName ? `, ${firstName}` : ''}</span>
            <h1 className="font-serif font-normal text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Your vault, organized.</h1>
            <p className="text-[16px] text-black/55 dark:text-white/55">{fresh ? 'Three things you can do first. Any order is fine.' : 'Files, notes and links, kept on Telegram.'}</p>
          </div>
          {/* Search and Upload stay on one row at every width: the search takes what the button leaves. */}
          <div className="flex w-full sm:w-auto items-start gap-3">
          <div className="flex-1 min-w-0 sm:flex-none [&>div]:w-full sm:[&>div]:w-[300px]">
            <DashboardSearch files={files} onOpenFile={onOpenFile} onOpenFolder={onOpenFolder} onSeeAll={() => onPageChange('library')} />
          </div>
          <button type="button" onClick={() => onPageChange('upload')} className="shrink-0 h-12 px-5 rounded-2xl flex items-center gap-2.5 text-[14.5px] font-semibold text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_10px_30px_-10px_rgba(185,177,245,0.6)] hover:brightness-105 active:translate-y-px">
            <Upload size={17} /> Upload
          </button>
          </div>
        </header>

        {loadError && files.length === 0 && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[20px] border border-black/10 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.04] px-5 py-4">
            <span className="flex-1 min-w-[200px] text-[14.5px]"><b className="font-medium">{loadError}</b> <span className="text-black/55 dark:text-white/55">Your files are safe; the numbers below are not up to date.</span></span>
            {onRetry && <button type="button" disabled={retrying} onClick={onRetry} className="h-10 rounded-full px-5 bg-black text-white dark:bg-white dark:text-black text-sm font-semibold disabled:opacity-50">{retrying ? 'Retrying…' : 'Retry'}</button>}
          </div>
        )}

        {fresh ? <FirstSteps telegramLinked={telegramLinked} onUpload={() => onPageChange('upload')} onNote={() => onPageChange('text')} onFolder={onNewFolder} onLinkTelegram={onLinkTelegram} /> : (<>
        {/* framer-motion is already loaded (gsap's AnimatedContent loads lazily and held the cards back ~0.3 s). */}
        <motion.section initial={reduce ? false : { opacity: 0.85, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: EASE }}
          className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
          {statCards.map((s, i) => (
            <motion.div key={s.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: i * 0.04, ease: EASE }} className={`${panel} min-w-0 px-3.5 py-3.5 sm:p-5 flex items-center gap-3 sm:gap-4`}>
              <span className="shrink-0 w-9 h-9 sm:w-11 sm:h-11 rounded-[11px] sm:rounded-[13px] flex items-center justify-center bg-black/[0.05] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08]"><s.icon size={18} /></span>
              <span className="flex min-w-0 flex-col">
                <strong className="text-[20px] sm:text-[26px] font-medium leading-tight tabular truncate">{/^\d+$/.test(s.value) ? <CountUp to={Number(s.value)} duration={0.62} /> : s.value}</strong>
                <span className="text-[13px] sm:text-[14px] text-black/55 dark:text-white/55 truncate">{s.label}</span>
                {s.note && <span className="sm:hidden text-[11.5px] text-black/45 dark:text-white/45 truncate">{s.note}</span>}
              </span>
              {s.note && <span className="hidden sm:inline ml-auto whitespace-nowrap text-xs px-2.5 py-1 rounded-full bg-black/[0.05] dark:bg-white/[0.07] text-black/70 dark:text-white/75">{s.note}</span>}
            </motion.div>
          ))}
        </motion.section>
        {live.length < all.length && <p className="-mt-3 flex items-center gap-2 text-[13px] text-black/60 dark:text-white/60"><Lock size={14} aria-hidden="true" />Locked folders aren’t counted.
          <button type="button" onClick={() => void requireVault().catch((e) => toast.error(e.message))} className="vb-hit-y text-[#5d52c4] underline underline-offset-4 dark:text-[#cfc9ff]">Unlock</button></p>}

        <ContinueWatching onOpenFile={onOpenFile} />

        <section className="grid lg:grid-cols-2 gap-4">
          <div className={`${panel} p-6 flex flex-col gap-4`}>
            <div className="flex"><strong className="font-medium text-[17px]">Storage</strong><span className="ml-auto text-[13px] text-black/50 dark:text-white/50">No limit</span></div>
            {/* Ring and legend stay side by side: the ring shrinks on phones instead of wrapping. */}
            <div className="flex items-center gap-5 sm:gap-10">
              <svg width="170" height="170" className="w-[112px] h-[112px] min-[400px]:w-[132px] min-[400px]:h-[132px] sm:w-[170px] sm:h-[170px] shrink-0" viewBox="0 0 170 170" role="img" aria-label={`${formatSize(stats.total)} stored across ${stats.drops} drops`}>
                <circle cx="85" cy="85" r="68" fill="none" className="stroke-black/[0.08] dark:stroke-white/[0.07]" strokeWidth="12" />
                {arcs.map((a) => (
                  <motion.circle
                    key={a.b} cx="85" cy="85" r="68" fill="none" style={{ stroke: BUCKET_COLOR[a.b] }} strokeWidth="12" strokeLinecap="round"
                    strokeDasharray={`${a.len} ${C}`} strokeDashoffset={-a.offset} transform="rotate(-90 85 85)"
                    initial={{ strokeDasharray: `0 ${C}` }} animate={{ strokeDasharray: `${a.len} ${C}` }} transition={{ duration: 0.9, ease: EASE }}
                  />
                ))}
                <text x="85" y="84" textAnchor="middle" className="fill-black dark:fill-white" fontSize="22" fontWeight="500">{formatSize(stats.total)}</text>
                <text x="85" y="106" textAnchor="middle" className="fill-black/50 dark:fill-white/50" fontSize="12.5">{stats.drops} drops</text>
              </svg>
              <div className="flex-1 min-w-0 grid grid-cols-[14px_1fr_auto] gap-x-2.5 gap-y-3 items-center text-[13px] sm:text-[14px]">
                {stats.buckets.map(({ b, bytes }) => (
                  <React.Fragment key={b}>
                    <span className="size-[11px] rounded-full" style={{ background: BUCKET_COLOR[b] }} />
                    <span className="min-w-0 leading-snug text-black/70 dark:text-white/75">{b}</span>
                    <span className="tabular whitespace-nowrap text-right">{formatSize(bytes)}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>

          <div className={`${panel} p-6 flex flex-col gap-4`}>
            <div className="flex items-center"><strong className="font-medium text-[17px]">Uploads</strong><span className="ml-auto text-[13px] text-black/50 dark:text-white/50">Last 7 days</span></div>
            {quietWeek ? (
              <div className={`flex min-h-[184px] flex-1 flex-col items-center justify-center gap-1.5 text-center text-[14px] ${muted}`}>
                <b className="text-[16px] font-medium text-black dark:text-white">Nothing uploaded in the last 7 days</b>
                {stats.lastUpload && <span>Last upload: {shortDate(stats.lastUpload)}</span>}
                <button type="button" onClick={() => onPageChange('upload')} className={`${quietButton} mt-2.5`}><Upload size={16} />Upload files</button>
              </div>
            ) : (<>
            <div className="grid grid-cols-7 gap-3.5 items-end h-[150px]">
              {stats.days.map((d, i) => (
                <motion.div
                  key={i}
                  title={`${d.label}: ${formatSize(d.bytes)}`}
                  initial={{ height: 4 }}
                  animate={{ height: Math.max(6, (d.bytes / maxDay) * 140) }}
                  transition={{ duration: 0.7, delay: i * 0.04, ease: EASE }}
                  className={`rounded-t-lg rounded-b-[3px] ${d.today ? 'bg-gradient-to-b from-[#f1efff] to-[#b9b1f5]/30 shadow-[0_-6px_24px_rgba(207,201,255,0.35)]' : 'bg-gradient-to-b from-black/[0.14] to-black/[0.03] dark:from-white/[0.16] dark:to-white/[0.04]'}`}
                />
              ))}
            </div>
            <div className="grid grid-cols-7 gap-3.5 text-center text-[12.5px]">
              {stats.days.map((d, i) => <span key={i} className={d.today ? 'text-black dark:text-white' : 'text-black/50 dark:text-white/50'}>{d.label}</span>)}
            </div>
            </>)}
          </div>
        </section>

        {stats.topFolders.length > 0 && <section className="flex flex-col gap-3.5">
          <div className="flex items-baseline"><h2 className="font-serif font-normal text-[26px]">Folders</h2><button type="button" onClick={() => onPageChange('library')} className="vb-hit-y ml-auto text-[14px] text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white">Open My Drops</button></div>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
            {stats.topFolders.map((f) => (
              <div key={f.id} className="relative isolate h-[118px] overflow-hidden rounded-[22px]" onMouseEnter={() => setHoverFolder(f.id)} onMouseLeave={() => setHoverFolder(null)} onFocus={() => setHoverFolder(f.id)} onBlur={() => setHoverFolder(null)}>
                <CardLighting radius={22} />
                {pinned.has(f.id) && <StarBorder as="div" className="vb-pin-border" aria-hidden="true"
                  color="#e2e2e2" trailColor="#8c8c8c" radius={22} borderColor="var(--vb-pinned-edge)"
                  backgroundColor="transparent" glow={0.25} sparkle={false} />}
                <span className="absolute z-10 right-6 top-5 pointer-events-none" aria-hidden="true" {...{ inert: '' }}>
                  <Folder size={0.3} badge={f.icon && <FolderBadge icon={f.icon} size={14} />} variant="matte" items={isLocked(f) ? [] : live.filter(file => file.folder_id === f.id).slice(0, 3).map(file => ({ title: shownName(file), image: file.thumbnail }))}
                    open={hoverFolder === f.id && !reduce} tilt={0} intro={false} draggable={false} zoomOnClick={false} color={f.color && f.color !== 'default' ? folderHex(f.color) : '#aca4bd'} />
                </span>
              <button type="button" onClick={() => onOpenFolder(f.id)} className={`${panel} group relative overflow-hidden h-full w-full p-5 flex flex-col justify-end gap-1 text-left`}>
                <svg aria-hidden="true" viewBox="0 0 300 118" preserveAspectRatio="none" className="absolute inset-0 w-full h-full opacity-60 group-hover:opacity-100 transition-opacity duration-500"><path d="M120 118 C 170 60, 230 40, 300 50" fill="none" className="stroke-black/30 dark:stroke-[#e6e2ff]/60" /><path d="M130 118 C 180 70, 236 52, 300 62" fill="none" className="stroke-black/15 dark:stroke-[#e6e2ff]/30" /></svg>

                <strong title={f.name} className="relative font-medium text-[16px] truncate">{f.name}</strong>
                <span className="relative text-[13px] text-black/50 dark:text-white/50">{f.encrypted && <><Lock size={12} aria-hidden="true" className="mr-1 inline-block align-[-1px]" />{vaultStatus === 'open' ? 'Unlocked · ' : 'Locked'}</>}{(!f.encrypted || vaultStatus === 'open') && countLabel(f.folders, f.count)}</span>
              </button>
              </div>
            ))}
            <button type="button" onClick={onNewFolder} className="h-[118px] rounded-[20px] border border-dashed border-black/20 dark:border-white/20 flex items-center justify-center gap-2.5 text-[14.5px] text-black/60 dark:text-white/70 hover:bg-black/[0.03] dark:hover:bg-white/[0.04]">
              <Plus size={18} /> New folder
            </button>
          </div>
        </section>}
        {ready && tree.folders.length === 0 && <section className="flex flex-col gap-3.5">
          <h2 className="font-serif font-normal text-[26px]">Folders</h2>
          <div className={`${panel} flex min-h-[90px] items-center gap-4 px-[18px] py-3.5 text-[14.5px] lg:min-h-[118px] lg:px-6 ${muted}`}>
            <span className={`${tile} size-12`}><FolderPlus size={21} /></span>
            <p className="min-w-0 flex-1"><b className="block text-[16px] font-medium text-black dark:text-white">Keep things together</b>Make a folder for a subject or a trip, then drag files in.</p>
            <button type="button" onClick={onNewFolder} className={`${quietButton} shrink-0`}><Plus size={16} />New folder</button>
          </div>
        </section>}

        {(ready || stats.recent.length > 0) && <section className="flex flex-col gap-3.5 pb-6">
          <h2 className="font-serif font-normal text-[26px]">Recent</h2>
          {stats.recent.length === 0 ? (
            <button type="button" onClick={() => onPageChange('upload')} className={`${panel} p-8 text-left text-[15px] text-black/60 dark:text-white/60`}>Nothing here yet. Upload your first file.</button>
          ) : (
            <VaultRows items={stats.recent} rowKey={f => f.slug || f.id} grid="grid grid-cols-2 xl:grid-cols-4 gap-4 max-md:[&>:nth-child(n+5)]:hidden" render={f => {
                const { Icon } = fileKind(f);
                return (
                  <TiltCard key={f.slug || f.id} bare maxTilt={6} className="h-[176px]">
                  <button type="button" onClick={() => onOpenFile(f, stats.recent)} aria-label={`${shownName(f)}, ${recentLine(f)}`} className={`${panel} relative overflow-hidden h-full w-full flex flex-col text-left`}>
                    <CardLighting radius={22} />
                    {/* Preview area on top, caption below: text never sits on the image. */}
                    <span className="relative h-[104px] flex-none flex items-center justify-center overflow-hidden bg-black/[0.04] dark:bg-[#0c0c0f] border-b border-black/[0.06] dark:border-white/[0.06]">
                      {f.thumbnail
                        ? <img src={f.thumbnail} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
                        : <Icon size={26} className="text-black/55 dark:text-white/60" />}
                    </span>
                    <span className="relative flex flex-col gap-0.5 px-4 py-3 min-w-0">
                      <strong className="font-medium text-[14.5px] min-w-0"><MiddleName name={shownName(f)} title={f.type === 'note'} /></strong>
                      <span className="text-[12.5px] text-black/55 dark:text-white/55 truncate">{recentLine(f)}</span>
                    </span>
                  </button>
                  </TiltCard>
                );
              }} />
          )}
        </section>}
        </>)}
      </div>
    </div>
  );
};

export default DashboardPage;
