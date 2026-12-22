import { useCallback, useEffect, useRef, useState } from 'react';
import { BASE_URL, authHeader } from '../lib/api';
import { PrimaryAction } from './approved/controls';
import { AlertTriangle, Clock, RefreshCw, Send } from './icons';

/** GET /secure-pushes: Secure uploads the server keeps until the user's Telegram storage works again. */
export interface SecurePushes {
  paused: null | { kind: string; needs_reconnect: boolean; since: string; retry_at: string | null };
  count: number;
  bytes: number;
  keep_until: string | null;
}

async function load(method: 'GET' | 'POST'): Promise<SecurePushes | null> {
  try {
    const res = await fetch(`${BASE_URL}/secure-pushes${method === 'POST' ? '/resume' : ''}`, { method, headers: authHeader() });
    const body = res.ok ? await res.json() : null;
    return body && 'paused' in body ? body : null;
  } catch { return null; }
}

/**
 * The user's waiting Secure uploads. Asks on open, when the account changes (a relink) and when the tab
 * comes back; keeps asking only while something is paused or `watch` says uploads are being stored.
 */
export function useSecurePushes(user: { id: string; telegram_linked?: boolean } | null | undefined, watch: boolean) {
  const [state, setState] = useState<SecurePushes | null>(null);
  const latest = useRef(0);
  const run = useCallback(async (method: 'GET' | 'POST') => {
    const mine = ++latest.current;
    const next = await load(method);
    if (next && mine === latest.current) setState(next); // a failed request keeps what is on screen
    return next;
  }, []);
  const paused = Boolean(state?.paused);
  useEffect(() => {
    if (!user) { latest.current++; setState(null); return; }
    const ask = () => { if (!document.hidden) void run('GET'); };
    ask();
    document.addEventListener('visibilitychange', ask);
    const timer = paused || watch ? setInterval(ask, 4000) : undefined;
    return () => { document.removeEventListener('visibilitychange', ask); clearInterval(timer); };
  }, [user, paused, watch, run]);
  const refresh = useCallback(() => run('GET'), [run]);
  const retry = useCallback(() => run('POST'), [run]);
  return { state: user && paused ? state : null, refresh, retry };
}

/** "today, 21:10" / "tomorrow, 21:10" */
export function when(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `today, ${time}` : `tomorrow, ${time}`;
}
const filesN = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'file' : 'files'}`;
const B = ({ children }: { children: string }) => <span className="font-medium text-black dark:text-white">{children}</span>;

/** The one message above the upload cards while Secure uploads wait, or after they ran out of time. */
export default function SecurePauseNotice({ state, full, expired, className, formatBytes, onReconnect, onRetry, onChooseFiles }: {
  state: SecurePushes | null;
  /** A new Secure file was refused: enough is waiting already. */
  full: boolean;
  /** Files of this page that waited 24 hours and were removed. */
  expired: number;
  className: string;
  formatBytes: (n: number) => string;
  onReconnect: () => void;
  onRetry: () => Promise<void>;
  onChooseFiles: () => void;
}) {
  const [trying, setTrying] = useState(false);
  const p = state?.paused;
  if (!p && !expired) return null;
  const n = state?.count ?? 0;
  const are = n === 1 ? 'is' : 'are';
  const until = state?.keep_until ? <> until <B>{when(state.keep_until)}</B></> : null;
  const noRoom = full ? ' There’s no room for more until then.' : '';
  const tryAgain = async () => { setTrying(true); try { await onRetry(); } finally { setTrying(false); } };

  let warn = true, Icon = Send, title: string, body: React.ReactNode, action: React.ReactNode;
  const primary = 'h-11 px-5 rounded-full text-[14.5px] font-semibold text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105 disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap w-full sm:w-auto';
  if (p && n === 0 && !expired && !p.needs_reconnect) return null; // nothing waits and nothing to do
  if (expired && !n) {
    warn = false; Icon = AlertTriangle;
    title = `${filesN(expired)} ${expired === 1 ? 'wasn’t' : 'weren’t'} saved`;
    body = `Telegram wasn’t reconnected within 24 hours, so the waiting ${expired === 1 ? 'file was' : 'files were'} removed. Add ${expired === 1 ? 'it' : 'them'} again to upload ${expired === 1 ? 'it' : 'them'}.`;
    action = <PrimaryAction type="button" onClick={onChooseFiles} className={primary}>Choose files</PrimaryAction>;
  } else if (p!.needs_reconnect) {
    title = full || !n ? 'Reconnect Telegram to keep uploading' : `Reconnect Telegram to finish ${n.toLocaleString()} ${n === 1 ? 'upload' : 'uploads'}`;
    body = !n ? 'VoidBox can’t reach your Telegram account. New Secure uploads will wait until you reconnect.'
      : full ? <>{filesN(n)} ({formatBytes(state!.bytes)}) {are} waiting{until}, and there’s no room for more. New Secure uploads start again once you reconnect.</>
      : <>VoidBox can’t reach your Telegram account. Your {n === 1 ? 'file' : 'files'} ({formatBytes(state!.bytes)}) {are} waiting on VoidBox’s server{until}. You won’t need to send {n === 1 ? 'it' : 'them'} again.</>;
    action = <PrimaryAction type="button" onClick={onReconnect} className={primary}>Reconnect Telegram</PrimaryAction>;
  } else if (p!.kind === 'channel_missing') {
    Icon = AlertTriangle;
    title = 'Telegram didn’t allow a new storage channel';
    body = <>{filesN(n)} {are} waiting{until}. If you’re in a lot of channels, leave one you don’t need in Telegram. Then try again.{noRoom}</>;
    action = <PrimaryAction type="button" onClick={() => void tryAgain()} disabled={trying} className={primary}><RefreshCw size={16} />{trying ? 'Trying…' : 'Try again'}</PrimaryAction>;
  } else {
    warn = false; Icon = Clock;
    const at = p!.retry_at && new Date(p!.retry_at).getTime() > Date.now() ? p!.retry_at : null;
    title = 'Telegram isn’t answering right now';
    body = <>{filesN(n)} {are} waiting. VoidBox tries again {at ? <>at <B>{new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</B></> : 'in a moment'}, so you can close this page.{noRoom}</>;
    action = (
      <button type="button" onClick={() => void tryAgain()} disabled={trying}
        className="h-11 sm:h-10 px-3.5 rounded-xl border border-black/15 dark:border-white/[0.14] text-[13.5px] font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap w-full sm:w-auto hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-50">
        <RefreshCw size={16} />{trying ? 'Trying…' : 'Try now'}
      </button>
    );
  }
  return (
    <section role="status" className={`${className} animate-fade-in motion-reduce:animate-none flex flex-wrap sm:flex-nowrap items-start sm:items-center gap-3 sm:gap-4 p-4 sm:px-5 sm:py-[18px]`}>
      <span className={`flex-none size-10 sm:size-12 rounded-xl sm:rounded-[15px] border flex items-center justify-center ${warn
        ? 'text-[#b26b00] border-[#b26b00]/35 bg-[#b26b00]/10 dark:text-[#f5b14c] dark:border-[#f5b14c]/35 dark:bg-[#f5b14c]/10'
        : 'border-black/[0.08] dark:border-white/[0.08] bg-black/[0.05] dark:bg-white/[0.06]'}`}><Icon size={22} /></span>
      <div className="flex-1 min-w-0 basis-[200px]">
        <h2 className="text-[16px] font-medium leading-snug">{title}</h2>
        <p className="mt-1 max-w-[72ch] text-[14px] leading-normal text-black/60 dark:text-white/60">{body}</p>
      </div>
      <div className="w-full sm:w-auto">{action}</div>
    </section>
  );
}
