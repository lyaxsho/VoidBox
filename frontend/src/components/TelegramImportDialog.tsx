import { useEffect, useMemo, useRef, useState } from 'react';
import './modals.css';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { Bookmark, Check, ChevronLeft, ChevronRight, Lock, Search, Send, Users } from './icons';
import { fileKind, relativeTime } from './DropsList';
import { importFiles, listChatFiles, listChats, type ImportResult, type ImportState, type TelegramChat, type TelegramFile } from '../lib/telegramFiles';
import type { FileItem } from '../types';

const bytes = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const KIND = { saved: 'Your notes to yourself', channel: 'Channel', group: 'Group' } as const;
const KIND_ICON = { saved: Bookmark, channel: Send, group: Users } as const;

/** Copy files the user already has in Telegram into VoidBox. Nothing is uploaded: Telegram copies them. */
export default function TelegramImportDialog({ folder, onClose }: { folder: { id: string; name: string } | null; onClose: () => void }) {
  const [chats, setChats] = useState<TelegramChat[] | null>(null);
  const [query, setQuery] = useState('');
  const [chat, setChat] = useState<TelegramChat | null>(null);
  const [list, setList] = useState<TelegramFile[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<ImportState | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [stopped, setStopped] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const wanted = useRef('');

  const loadChats = () => {
    setLoading(true); setError('');
    listChats().then(setChats).catch((e) => setError(messageOf(e))).finally(() => setLoading(false));
  };
  useEffect(() => { loadChats(); return () => stop.current?.abort(); }, []);

  const loadFiles = async (from: TelegramChat, before?: number) => {
    wanted.current = from.id;
    setLoading(true); setError('');
    try {
      const r = await listChatFiles(from.id, before);
      if (wanted.current !== from.id) return; // another chat was opened meanwhile
      setList((old) => (before ? [...old, ...r.files] : r.files));
      setNext(r.next);
    } catch (e) {
      if (wanted.current === from.id) setError(messageOf(e));
    } finally { if (wanted.current === from.id) setLoading(false); }
  };
  const openChat = (c: TelegramChat) => { setChat(c); setList([]); setNext(null); setPicked(new Set()); setResult(null); void loadFiles(c); };
  const back = () => { wanted.current = ''; setChat(null); setList([]); setPicked(new Set()); setResult(null); setLoading(false); setError(''); };

  const can = (f: TelegramFile) => !f.already && !f.locked;
  const free = list.filter(can);
  const allPicked = free.length > 0 && free.every((f) => picked.has(f.id));
  const toggle = (id: number) => setPicked((old) => { const s = new Set(old); if (!s.delete(id)) s.add(id); return s; });
  const pickedBytes = useMemo(() => list.reduce((n, f) => n + (picked.has(f.id) ? f.size : 0), 0), [list, picked]);

  const run = async () => {
    if (!chat || !picked.size) return;
    const ids = list.filter((f) => picked.has(f.id)).map((f) => f.id);
    const ctrl = new AbortController();
    stop.current = ctrl;
    setError(''); setStopped(false); setProgress({ done: 0, total: ids.length });
    try {
      const r = await importFiles(chat.id, ids, folder?.id ?? null, setProgress, ctrl.signal);
      setStopped(ctrl.signal.aborted);
      setResult(r);
    } catch (e) { setError(messageOf(e)); void loadFiles(chat); setPicked(new Set()); } finally { setProgress(null); stop.current = null; }
  };

  const shownChats = (chats ?? []).filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()));
  const nameOf = (id: number) => list.find((f) => f.id === id)?.name ?? 'File';

  return (
    <Modal label="Import from Telegram" onClose={onClose} className="vbm-dialog vbm-share-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <div className="pr-10">
          {chat && !progress && !result && (
            <button type="button" className="vbm-text -ml-2 mb-1" onClick={back}><ChevronLeft size={15} />All chats</button>
          )}
          <h2 className="vbm-h [overflow-wrap:anywhere]">{result ? (result.added ? 'Imported' : 'Nothing imported') : chat ? chat.title : 'Import from Telegram'}</h2>
          <p className="vbm-sub mt-1">
            {result ? `${files(result.added)} added to ${folder ? folder.name : 'My Drops'}.${result.already ? ` ${files(result.already)} ${result.already === 1 ? 'was' : 'were'} already there.` : ''}${stopped ? ' You stopped the rest.' : ''}`
              : progress ? `Going to ${folder ? folder.name : 'My Drops'}. Keep this open until it's done.`
              : chat ? `Tick what you want in ${folder ? folder.name : 'My Drops'}. The originals stay in this chat.`
              : 'Pick where your files are. Telegram copies them, so nothing is uploaded again.'}
          </p>
        </div>

        {result ? (
          <div className="vbm-stack mt-5">
            {result.failed.length > 0 && (
              <div>
                <p className="vbm-label">{files(result.failed.length)} could not be imported</p>
                <div className="vbt-scroll">
                  {result.failed.map((f) => (
                    <div key={f.id} className="vbt-row" data-off="true"><span className="vbm-row-t"><span className="vbm-row-t1 truncate">{nameOf(f.id)}</span><span className="vbm-row-t2">{f.error}</span></span></div>
                  ))}
                </div>
              </div>
            )}
            <div className="flex gap-2 justify-end">
              <button type="button" className="vbm-btn" onClick={() => chat && openChat(chat)}>Import more</button>
              <button type="button" className="vbm-btn vbl-go" onClick={onClose}>Done</button>
            </div>
          </div>
        ) : progress ? (
          <div className="vbm-stack mt-6" role="status">
            <div>
              <div className="vbm-bar !m-0" aria-hidden="true">
                <i className="s" style={{ flexGrow: Math.max(progress.done, 0.01), flexBasis: 0 }} />
                <i className="e" style={{ flexGrow: Math.max(progress.total - progress.done, 0.01), flexBasis: 0 }} />
              </div>
              <div className="vbm-meta mt-3">
                <span>{progress.waitUntil ? 'Telegram asked for a short pause. Going on by itself.' : 'Copying inside Telegram…'}</span>
                <span className="tabular shrink-0">{progress.done} of {progress.total}</span>
              </div>
            </div>
            <div className="flex justify-end">
              <button type="button" className="vbm-btn" disabled={stopped} onClick={() => { setStopped(true); stop.current?.abort(); }}>{stopped ? 'Stopping…' : 'Stop'}</button>
            </div>
          </div>
        ) : (
          <div className="mt-5">
            {!chat && (chats?.length ?? 0) > 8 && (
              <label className="vbm-field mb-3"><Search size={16} /><input type="search" aria-label="Search chats" placeholder="Search chats" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
            )}
            {chat && free.length > 0 && (
              <div className="vbm-meta mb-1">
                <span>{files(free.length)}{next ? ' so far' : ''}</span>
                <button type="button" className="vbm-text -mr-2" onClick={() => setPicked(allPicked ? new Set() : new Set(free.map((f) => f.id)))}>{allPicked ? 'Clear' : 'Select all shown'}</button>
              </div>
            )}
            <div className="vbt-scroll" aria-busy={loading}>
              {!chat && shownChats.map((c) => {
                const Icon = KIND_ICON[c.kind];
                return (
                  <button key={c.id} type="button" className="vbt-row" data-off={c.locked || undefined} disabled={c.locked} onClick={() => openChat(c)}>
                    <span className="vbt-art"><Icon size={17} /></span>
                    <span className="vbm-row-t"><span className="vbm-row-t1 truncate">{c.title}</span><span className="vbm-row-t2">{c.locked ? 'Saving files is turned off in this chat' : KIND[c.kind]}</span></span>
                    {c.locked ? <Lock size={15} className="vbm-faint shrink-0" /> : <ChevronRight size={16} className="vbm-faint shrink-0" />}
                  </button>
                );
              })}
              {chat && list.map((f) => {
                const { Icon } = fileKind({ name: f.name, mimetype: f.mimetype, type: 'file' } as FileItem);
                const on = picked.has(f.id);
                return (
                  <label key={f.id} className="vbt-row relative" data-on={on} data-off={!can(f) || undefined}>
                    <input type="checkbox" checked={on} disabled={!can(f)} onChange={() => toggle(f.id)} />
                    <span className="vbt-tick" aria-hidden="true" style={can(f) ? undefined : { visibility: 'hidden' }}>{on && <Check size={13} strokeWidth={2.6} />}</span>
                    <span className="vbt-art">{f.thumb ? <img src={f.thumb} alt="" loading="lazy" /> : <Icon size={17} />}</span>
                    <span className="vbm-row-t">
                      <span className="vbm-row-t1 truncate" title={f.name}>{f.name}</span>
                      <span className="vbm-row-t2">{f.already ? 'Already in VoidBox' : f.locked ? "Can't be copied" : `${bytes(f.size)} · ${relativeTime(f.date)}`}</span>
                    </span>
                  </label>
                );
              })}
              {loading && Array.from({ length: list.length ? 1 : 4 }, (_, i) => (
                <div key={i} className="vbt-row" data-off="true" aria-hidden="true"><span className="vbt-art animate-pulse" /><span className="vbm-row-t gap-2"><span className="h-3 w-2/5 rounded bg-black/[0.06] dark:bg-white/[0.07] animate-pulse" /><span className="h-2.5 w-1/4 rounded bg-black/[0.05] dark:bg-white/[0.05] animate-pulse" /></span></div>
              ))}
              {!loading && !error && chat && !list.length && !next && <p className="vbm-sub py-6 text-center">No files in this chat.</p>}
              {!loading && !error && !chat && chats && !shownChats.length && <p className="vbm-sub py-6 text-center">No chat with that name.</p>}
              {!loading && !error && chat && next && <button type="button" className="vbm-btn full mt-2" onClick={() => void loadFiles(chat, next)}>Show older files</button>}
            </div>
            {error && (
              <div className="mt-2 flex items-start justify-between gap-3">
                <FieldError>{error}</FieldError>
                <button type="button" className="vbm-btn sm shrink-0" onClick={() => (chat ? void loadFiles(chat, list.length ? next ?? undefined : undefined) : loadChats())}>Try again</button>
              </div>
            )}
            {chat && (
              <div className="vbt-foot">
                <span className="vbm-sub flex-1 tabular" role="status">{picked.size ? `${files(picked.size)} · ${bytes(pickedBytes)}` : 'Nothing ticked yet'}</span>
                <PrimaryAction type="button" className="vbm-primary-auto" disabled={!picked.size} onClick={() => void run()}>Import</PrimaryAction>
              </div>
            )}
          </div>
        )}
      </ModalPanel>
    </Modal>
  );
}
