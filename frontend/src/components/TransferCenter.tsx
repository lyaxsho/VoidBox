import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { IconAction } from './approved/controls';
import { useToast } from './Toast';
import { formatSize } from './DropsList';
import { when } from './SecurePause';
import { shareOrCopy } from '../lib/api';
import {
  clearFinished, closeTransfers, openTransfers, removeDownload, removeLink, removeSaved, retryDownload, retryLink, setInOrder,
  uploadActions, useTransfers, useTransferSummary, type DownloadRow, type LinkRow, type UploadRow,
} from '../lib/transfers';
import { AlertTriangle, Check, Clock, Download, FolderOpen, LinkIcon, Pause, Play, RefreshCw, Send, Transfers, Upload, X } from './icons';

/** Rows drawn per section: a folder upload can hold thousands. */
const SHOWN = 40;
const files = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'file' : 'files'}`;
const muted = 'text-black/55 dark:text-white/55';
const amber = 'text-[#b26b00] dark:text-[#f5b14c]';
const lavender = 'text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105';
const quiet = 'border border-black/10 dark:border-white/12 text-black/80 dark:text-white/80 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]';
const button = 'h-10 sm:h-9 px-3.5 rounded-[11px] text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50';

type Icon = typeof Upload;
type Act = [label: string, Icon: Icon, run: () => void];

function Row({ Icon, name, meta, pct, tone, acts = [] }: { Icon: Icon; name: string; meta: string; pct?: number | null; tone?: 'bad' | 'still'; acts?: Act[] }) {
  return (
    <li className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 border-t border-black/[0.06] dark:border-white/[0.06]">
      <span className="size-9 rounded-[11px] grid place-items-center bg-black/[0.04] dark:bg-white/[0.05]"><Icon size={17} /></span>
      <span className="min-w-0">
        <span className="block text-[14px] truncate" title={name}>{name}</span>
        <span className={`block text-[12.5px] tabular ${tone === 'bad' ? 'text-danger' : muted}`}>{meta}</span>
        {pct != null && (
          <span className="block h-1.5 mt-1.5 rounded-full bg-black/[0.08] dark:bg-white/[0.08] overflow-hidden" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
            <span className={`block h-full rounded-full transition-[width] duration-200 ${tone === 'still' ? 'bg-black/30 dark:bg-white/30' : 'bg-gradient-to-r from-[#9f96ea] to-[#e2deff]'}`} style={{ width: `${Math.min(100, pct)}%` }} />
          </span>
        )}
      </span>
      <span className="flex gap-1.5">
        {acts.map(([label, ActIcon, run]) => (
          <IconAction key={label} type="button" title={label} aria-label={`${label} ${name}`} onClick={run}
            className="size-10 flex-none rounded-[11px] grid place-items-center bg-black/[0.04] dark:bg-white/[0.05] hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"><ActIcon size={15} /></IconAction>
        ))}
      </span>
    </li>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode[] }) {
  if (!children.length) return null;
  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-1.5 min-h-[44px]">
        <h3 className={`text-[12.5px] font-medium ${muted}`}>{title}</h3>{action}
      </div>
      <ul>{children.slice(0, SHOWN)}</ul>
      {children.length > SHOWN && <p className={`px-5 py-2.5 text-[12.5px] border-t border-black/[0.06] dark:border-white/[0.06] ${muted}`}>and {(children.length - SHOWN).toLocaleString()} more</p>}
    </section>
  );
}

const share = (of: number, total: number) => (total ? Math.floor((of / total) * 100) : 0);

function Drawer() {
  const t = useTransfers();
  const sum = useTransferSummary();
  const toast = useToast();
  const reduce = useReducedMotion();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement>(null);
  const [trying, setTrying] = useState(false);

  // Focus goes in on open and back to what opened it; Tab stays inside; Esc closes.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTransfers(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const all = [...panel.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? all.length - 1 : -1) : at === all.length - 1 ? 0 : -1;
      if (next >= 0) { e.preventDefault(); all[next]?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const again = (id: string) => void retryLink(id).catch((e: Error) => toast.error(e.message));
  const copy = async (name: string, slug: string) => {
    const r = await shareOrCopy({ title: name, text: 'Shared via VoidBox', url: `${window.location.origin}/file/${slug}` });
    if (r === 'copied') toast.success('Link copied'); else if (r === 'failed') toast.error('Could not copy the link');
  };

  const uploadRow = (u: UploadRow) => {
    const act = uploadActions();
    const cancel: Act = ['Cancel', X, () => act?.remove(u.id)];
    const pct = share(u.bytes, u.size);
    switch (u.state) {
      case 'sending': return <Row key={u.id} Icon={Upload} name={u.name} pct={pct} meta={[`${pct}% of ${formatSize(u.size)}`, u.note].filter(Boolean).join(', ')}
        acts={[...(u.canPause ? [['Pause', Pause, () => act?.pause(u.id)] as Act] : []), cancel]} />;
      case 'saving': return <Row key={u.id} Icon={Upload} name={u.name} pct={100} meta={`Sent, saving to Telegram, ${formatSize(u.size)}`} />;
      case 'paused': return <Row key={u.id} Icon={Upload} name={u.name} pct={pct} tone="still" meta={`Paused at ${pct}% of ${formatSize(u.size)}`} acts={[['Resume', Play, () => act?.retry(u.id)], cancel]} />;
      case 'asking': return <Row key={u.id} Icon={Upload} name={u.name} meta="Already in your vault. Choose on the Upload page." acts={[cancel]} />;
      case 'waiting': return <Row key={u.id} Icon={Upload} name={u.name} meta={`${sum.active ? 'Waiting' : 'Not started'}, ${formatSize(u.size)}`} acts={[cancel]} />;
      case 'done': return <Row key={u.id} Icon={Check} name={u.name} meta={`Uploaded, ${formatSize(u.size)}`} acts={u.slug ? [['Copy link', LinkIcon, () => void copy(u.name, u.slug!)]] : []} />;
      default: return <Row key={u.id} Icon={Upload} name={u.name} tone="bad" meta={u.state === 'expired' ? 'Telegram wasn’t reconnected in time' : u.note ?? 'Upload failed'}
        acts={[...(u.final || u.state === 'expired' ? [] : [['Retry', RefreshCw, () => act?.retry(u.id)] as Act]), ['Remove', X, () => act?.remove(u.id)]]} />;
    }
  };
  const linkRow = (l: LinkRow) => {
    const pct = l.total ? share(l.received, l.total) : null;
    switch (l.state) {
      case 'done': return <Row key={l.id} Icon={Check} name={l.name} meta={`Uploaded from ${l.host}, ${formatSize(l.received)}`} acts={[['Copy link', LinkIcon, () => void copy(l.name, l.slug!)]]} />;
      case 'failed': return <Row key={l.id} Icon={LinkIcon} name={l.name} tone="bad" meta={l.error ?? 'Could not get that file'} acts={[['Retry', RefreshCw, () => again(l.id)], ['Remove', X, () => void removeLink(l.id)]]} />;
      case 'saving': return <Row key={l.id} Icon={LinkIcon} name={l.name} pct={100} meta={`Fetched, saving to Telegram, ${formatSize(l.received)}`} />;
      case 'waiting': return <Row key={l.id} Icon={LinkIcon} name={l.name} meta={`From ${l.host}, waiting`} acts={[['Cancel', X, () => void removeLink(l.id)]]} />;
      default: return <Row key={l.id} Icon={LinkIcon} name={l.name} pct={pct} meta={`From ${l.host}, ${pct === null ? formatSize(l.received) : `${pct}% of ${formatSize(l.total!)}`}`} acts={[['Cancel', X, () => void removeLink(l.id)]]} />;
    }
  };
  const downloadRow = (d: DownloadRow) => {
    const total = d.total ?? d.size;
    const pct = share(Math.min(d.sent, total), total);
    const retry: Act[] = [['Download again', RefreshCw, () => retryDownload(d.id)], ['Remove', X, () => removeDownload(d.id)]];
    switch (d.state) {
      case 'starting': return <Row key={d.id} Icon={Download} name={d.name} meta="Starting the download" pct={0} />;
      case 'sending': return <Row key={d.id} Icon={Download} name={d.name} meta={`Downloading, ${d.total ? `${pct}% of ${formatSize(total)}` : formatSize(d.sent)}`} pct={pct} />;
      case 'done': return <Row key={d.id} Icon={Check} name={d.name} meta={`Downloaded, ${formatSize(d.sent)}`} />;
      case 'stopped': return <Row key={d.id} Icon={Download} name={d.name} meta={`Download stopped at ${formatSize(d.sent)}`} acts={retry} />;
      default: return <Row key={d.id} Icon={Download} name={d.name} tone="bad" meta="The download didn’t start" acts={retry} />;
    }
  };

  const order = ['sending', 'saving', 'asking', 'paused', 'waiting'];
  const moving = [
    ...t.uploads.filter((u) => order.includes(u.state)).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).map(uploadRow),
    ...t.saved.filter((s) => s.saving).map((s) => <Row key={s.id} Icon={Upload} name={s.name} pct={100} meta={`Sent, saving to Telegram, ${formatSize(s.size)}`} />),
    ...t.links.filter((l) => ['waiting', 'fetching', 'saving'].includes(l.state)).map(linkRow),
    ...t.downloads.filter((d) => d.state === 'starting' || d.state === 'sending').map(downloadRow),
  ];
  const failedLinks = t.links.filter((l) => l.state === 'failed');
  const failed = [
    ...t.uploads.filter((u) => u.state === 'failed' || u.state === 'expired').map(uploadRow),
    ...failedLinks.map(linkRow),
    ...t.downloads.filter((d) => d.state === 'failed').map(downloadRow),
  ];
  const retryable = t.uploads.filter((u) => u.state === 'failed' && !u.final).length + failedLinks.length;
  const finished = [
    ...t.uploads.filter((u) => u.state === 'done').map(uploadRow),
    ...t.links.filter((l) => l.state === 'done').map(linkRow),
    ...t.downloads.filter((d) => d.state === 'done' || d.state === 'stopped').map(downloadRow),
  ].reverse();
  const pick = t.saved.filter((s) => !s.saving);
  const waiting = t.waiting;
  const summary = [
    sum.active && `${sum.active.toLocaleString()} active`, pick.length && `${pick.length.toLocaleString()} to pick again`,
    waiting && `${waiting.count.toLocaleString()} waiting for Telegram`, failed.length && `${failed.length.toLocaleString()} failed`,
  ].filter(Boolean).join(', ') || (finished.length || moving.length ? 'Nothing is moving' : 'Nothing here right now');

  const onPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length) uploadActions()?.addFiles(picked);
  };
  const phone = window.matchMedia('(max-width: 639.98px)').matches;
  const away = reduce ? { opacity: 0 } : phone ? { y: '100%' } : { opacity: 0, x: 40 };

  return (
    <div className="fixed inset-0 z-[8000] flex items-end sm:items-stretch sm:justify-end sm:p-3">
      <motion.div className="absolute inset-0 bg-black/25 dark:bg-black/50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={closeTransfers} />
      <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="vb-transfers-title"
        initial={away} animate={{ opacity: 1, x: 0, y: 0 }} exit={away} transition={{ duration: reduce ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
        style={{ position: 'relative' }}
        className="vb-glass-strong w-full sm:w-[440px] max-h-[86dvh] sm:max-h-none flex flex-col rounded-t-[24px] sm:rounded-[24px] overflow-hidden text-black dark:text-white">
        <header className="flex items-start gap-3 px-5 pt-5 pb-3">
          <span className="min-w-0">
            <h2 id="vb-transfers-title" className="font-serif font-normal text-[26px] leading-tight tracking-[-0.015em]">Transfers</h2>
            <p className={`text-[12.5px] tabular ${muted}`} aria-live="polite">{summary}</p>
          </span>
          <button ref={close} type="button" onClick={closeTransfers} aria-label="Close" className="ml-auto size-10 flex-none rounded-[11px] grid place-items-center bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.1] dark:hover:bg-white/[0.12]"><X size={16} /></button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {pick.length > 0 && (
            <>
              <section aria-label="Files to pick again" className="mx-5 mb-3 p-4 rounded-2xl border border-[#b9b1f5]/60 bg-[#b9b1f5]/10">
                <h3 className="text-[14px] font-medium">Pick {files(pick.length)} again to finish {pick.length === 1 ? 'it' : 'them'}</h3>
                <p className="mt-1 text-[13px] text-black/60 dark:text-white/60">The page was closed or reloaded. Nothing already sent is lost.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={`${button} ${lavender}`} onClick={() => pickFiles.current?.click()}>Choose files</button>
                  {pick.some((s) => s.group) && <button type="button" className={`${button} ${quiet}`} onClick={() => pickFolder.current?.click()}><FolderOpen size={15} />Choose folder</button>}
                  <button type="button" className={`${button} ${quiet}`} onClick={() => removeSaved(pick.map((s) => s.id))}>{pick.length === 1 ? 'Remove it' : `Remove all ${pick.length.toLocaleString()}`}</button>
                </div>
              </section>
              <Section title="To pick again">
                {pick.map((s) => {
                  const pct = share(s.bytes, s.size);
                  return <Row key={s.id} Icon={s.group ? FolderOpen : Upload} name={[s.group?.name, s.dir, s.name].filter(Boolean).join('/')} tone="still" pct={s.bytes ? pct : null}
                    meta={s.bytes ? `Stopped at ${pct}% of ${formatSize(s.size)}` : `Not started, ${formatSize(s.size)}`} acts={[['Remove', X, () => removeSaved([s.id])]]} />;
                })}
              </Section>
            </>
          )}
          {waiting && (
            <Section title="Waiting for Telegram" action={waiting.needsReconnect
              ? <button type="button" className={`${button} ${quiet}`} onClick={() => { closeTransfers(); uploadActions()?.reconnect(); }}><Send size={14} />Reconnect</button>
              : <button type="button" disabled={trying} className={`${button} ${quiet}`} onClick={() => { setTrying(true); void uploadActions()?.retryTelegram().finally(() => setTrying(false)); }}><RefreshCw size={14} />{trying ? 'Trying…' : 'Try now'}</button>}>
              {[<Row key="held" Icon={Clock} name={files(waiting.count)} meta={`${formatSize(waiting.bytes)}${waiting.keepUntil ? `, kept until ${when(waiting.keepUntil)}` : ''}`} />]}
            </Section>
          )}
          <Section title={sum.active ? 'Moving now' : 'In the queue'}>{moving}</Section>
          <Section title="Failed" action={retryable > 0 && (
            <button type="button" className={`${button} ${lavender}`} onClick={() => { uploadActions()?.retryAll(); failedLinks.forEach((l) => again(l.id)); }}>
              <RefreshCw size={14} />Retry all {retryable.toLocaleString()}</button>)}>{failed}</Section>
          <Section title="Finished" action={<button type="button" className={`${button} ${quiet}`} onClick={clearFinished}>Clear</button>}>{finished}</Section>
          {!pick.length && !waiting && !moving.length && !failed.length && !finished.length && (
            <div className="grid justify-items-center gap-2 px-8 py-16 text-center">
              <Transfers size={24} className={muted} />
              <p className="text-[15px] font-medium">No transfers yet</p>
              <p className={`text-[13px] ${muted}`}>Uploads and downloads show here while they run, on any page.</p>
            </div>
          )}
        </div>

        <label className="flex items-center gap-3 px-5 py-4 pb-[calc(16px+env(safe-area-inset-bottom))] sm:pb-4 border-t border-black/[0.08] dark:border-white/[0.08] cursor-pointer">
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-medium">Upload in order</span>
            <span className={`block text-[12.5px] ${muted}`}>Start each file only after the one before is saved. Slower.</span>
          </span>
          <button type="button" role="switch" aria-checked={t.inOrder} aria-label="Upload in order" onClick={() => setInOrder(!t.inOrder)}
            className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${t.inOrder ? 'bg-[#a89de9]' : 'bg-black/20 dark:bg-white/20'}`}>
            <span className={`absolute top-[3px] size-4 rounded-full bg-white transition-[left] ${t.inOrder ? 'left-[19px]' : 'left-[3px]'}`} />
          </button>
        </label>
        <input ref={pickFiles} type="file" multiple className="hidden" onChange={onPicked} aria-hidden="true" tabIndex={-1} />
        <input ref={pickFolder} type="file" multiple className="hidden" onChange={onPicked} aria-hidden="true" tabIndex={-1} {...{ webkitdirectory: '', directory: '' }} />
      </motion.div>
    </div>
  );
}

/** Shown only while something moves or needs the user. */
function Pill() {
  const s = useTransferSummary();
  const need = s.pick + s.failed + s.asking;
  const label = s.active ? `${s.active.toLocaleString()} ${s.active === 1 ? 'transfer' : 'transfers'}${s.pct === null ? '' : `, ${s.pct}%`}`
    : need ? `${files(need)} ${need === 1 ? 'needs' : 'need'} you` : '';
  return (
    <AnimatePresence>
      {label && (
        <motion.button type="button" onClick={openTransfers} aria-label={`Open transfers: ${label}`}
          initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.2 }}
          style={{ position: 'fixed' }}
          className={`vb-glass-pill vb-transfer-pill vb-above-bar right-3 lg:right-6 z-40 inline-flex items-center gap-2.5 h-11 px-4 text-[13.5px] font-medium tabular ${s.active ? 'text-black dark:text-white' : amber}`}>
          {s.active ? <Transfers size={16} /> : <AlertTriangle size={16} />}
          {label}
          {s.active > 0 && s.pct !== null && (
            <span className="w-14 h-1.5 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden" aria-hidden="true">
              <span className="block h-full bg-gradient-to-r from-[#9f96ea] to-[#e2deff] transition-[width] duration-300" style={{ width: `${s.pct}%` }} />
            </span>
          )}
        </motion.button>
      )}
    </AnimatePresence>
  );
}

export default function TransferCenter() {
  const { open } = useTransfers();
  // Hides the phone tab bar, which would cover the sheet. Follows `open`, so it is back before the sheet has slid away.
  useEffect(() => {
    if (!open) return;
    document.documentElement.classList.add('vb-sheet-open');
    return () => document.documentElement.classList.remove('vb-sheet-open');
  }, [open]);
  return createPortal(<>{!open && <Pill />}<AnimatePresence>{open && <Drawer key="drawer" />}</AnimatePresence></>, document.body);
}
