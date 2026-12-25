import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import './modals.css';
import { Download, Eye, Lock } from './icons';
import { PrimaryAction } from './approved/controls';
import SharedBy from './SharedBy';
import SharedSet from './SharedSet';
import SharedPreview, { LinkNote, type Say } from './SharedPreview';
import { isWide } from '../lib/fileKind';
import { checkPublicDownload, checkPublicZip, openPublicLink, unlockPublicLink, type PublicLink } from '../lib/api';
import { formatSize } from './DropsList';
import { fullDate } from '../lib/dates';

/** What the server answered instead. */
type Refusal = Error & { status?: number; data?: { code?: string; kind?: string } };
const ENDED: Record<string, [string, string]> = {
  expired: ['This link has expired', 'Ask the person who shared it for a new one.'],
  revoked: ['This link was turned off', 'The owner stopped sharing through this link.'],
  limit: ['This link has been used up', 'Every download its owner allowed has been taken. Ask the person who shared it for a new link.'],
  removed: ['This file is no longer available', 'The owner removed it, or it expired.'],
  removed_folder: ['This folder is no longer available', 'The owner removed it.'],
  removed_files: ['These files are no longer available', 'The owner removed them, or they expired.'],
  not_found: ['Link not found', 'Check the address. Links are 32 letters and numbers after /s/.'],
};
const ends = (i: { expires_at: string | null; downloads_left: number | null }) => [
  i.expires_at && `Link ends ${fullDate(i.expires_at)}`,
  i.downloads_left === 0 ? 'No downloads left' : i.downloads_left != null && `${i.downloads_left} download${i.downloads_left === 1 ? '' : 's'} left`,
].filter(Boolean).join(' · ');
const ext = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toUpperCase() ?? '';
const grantKey = (t: string) => `vb-link-grant:${t}`;

/** Public page for a share link (docs/links-mockups §3-4): password gate, ended (410), file + download. */
export default function PublicLinkPage() {
  const { token = '' } = useParams();
  const [info, setInfo] = useState<PublicLink | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [grant, setGrant] = useState<string | null>(() => sessionStorage.getItem(grantKey(token)));
  const [urlGrant, setUrlGrant] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [netErr, setNetErr] = useState('');
  const [starting, setStarting] = useState(false);
  const [say, setSay] = useState<Say | null>(null);
  /** A download began on this page: when the link is used up after it, that was this reader. */
  const mine = useRef(false);

  useEffect(() => {
    let live = true;
    (async () => {
      // Unlocking also sets a cookie. Where the browser keeps it, the pass stays out of the addresses below.
      let i = await openPublicLink(token), pass: string | null = null;
      if (!i.unlocked && grant) { i = await openPublicLink(token, grant); if (i.unlocked) pass = grant; }
      if (live) { setUrlGrant(pass); setInfo(i); }
    })().catch((e: any) => {
      if (!live) return;
      if (e.status === 410 || e.status === 404) setEnded(e.data?.code === 'removed' && e.data?.kind ? `removed_${e.data.kind}` : e.data?.code ?? 'not_found'); else setNetErr(e.message);
    });
    return () => { live = false; };
  }, [token, grant]);
  useEffect(() => {
    if (lockedUntil <= Date.now()) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [lockedUntil]);
  const locked = lockedUntil > now;

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw || busy || locked) return;
    setBusy(true); setErr('');
    try {
      const r = await unlockPublicLink(token, pw);
      if (r.grant) { sessionStorage.setItem(grantKey(token), r.grant); setGrant(r.grant); }
    } catch (e: any) {
      if (e.status === 429) { setLockedUntil(Date.now() + (e.data?.retry_after ?? 300) * 1000); setNow(Date.now()); setErr(''); }
      else if (e.status === 401) { const left = e.data?.tries_left; setErr(left != null && left < 4 ? `Wrong password · ${left} ${left === 1 ? 'try' : 'tries'} left` : 'Wrong password'); }
      else if (e.status === 410) setEnded(e.data?.code ?? 'expired');
      else setErr(e.message);
      setPw('');
    } finally { setBusy(false); }
  };

  const from = info?.shared_by || 'the person who shared it';
  const none = () => {
    setInfo((i) => (i?.unlocked ? { ...i, downloads_left: 0, can_download: false } : i));
    setSay(mine.current ? { title: 'That was the last download', text: `If you need it again, ask ${from} for a new link.` } : { title: 'No downloads left', text: `Someone else just took the last one. Ask ${from} for a new link.` });
  };
  /** The link stopped working while its page was open. True: the page says so. */
  const over = (e: Refusal): boolean => {
    const code = e.data?.code;
    if (code === 'limit') none();
    else if (e.status === 410 || (e.status === 404 && code === 'not_found')) setEnded(code === 'removed' && e.data?.kind ? `removed_${e.data.kind}` : code ?? 'not_found');
    else if (code === 'password_required') { sessionStorage.removeItem(grantKey(token)); setGrant(null); setInfo({ needs_password: true, unlocked: false, shared_by: info?.shared_by }); }
    else return false;
    return true;
  };
  /** The count after a download: the server takes it when the first bytes go out. */
  const recount = async () => {
    for (const wait of [1500, 4000]) {
      await new Promise((r) => setTimeout(r, wait));
      try {
        const now = await openPublicLink(token, urlGrant ?? undefined);
        if (!now.unlocked) return;
        setInfo(now);
        if (now.downloads_left === 0 && !(!now.kind && now.can_download)) return none();
      } catch (e) { if ((e as Refusal).data?.code === 'limit') none(); return; }
    }
  };
  /** One file, or everything (one folder of it) as a ZIP. Asks first, so a refusal stays on this page. */
  const download = async (what: { file?: string } | { zip: true; folder?: string }) => {
    if (starting) return;
    setStarting(true); setSay(null);
    try {
      const url = 'zip' in what ? await checkPublicZip(token, { grant: urlGrant, folder: what.folder }) : await checkPublicDownload(token, { grant: urlGrant, file: what.file });
      mine.current = true;
      window.location.assign(url);
      if (info?.unlocked && info.downloads_left != null) void recount();
    } catch (x) {
      const e = x as Refusal;
      if (!over(e)) setSay(e.data?.code === 'busy' ? { title: 'VoidBox is busy right now', text: 'Other ZIPs are being made. You can also download one file at a time.', again: () => void download(what) }
        : { title: 'The download didn’t start', text: e.status ? e.message : 'Check your connection and try again.', again: () => void download(what) });
    } finally { setStarting(false); }
  };

  const mm = Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  const set = info?.unlocked && info.kind ? info : null;
  const limited = !!info?.unlocked && info.downloads_left != null;
  const used = limited && info.downloads_left === 0 && !(!info.kind && info.can_download);
  const wide = set || (info?.unlocked && !info.kind && !limited && isWide(info));
  const note = say ?? (used ? { title: 'No downloads left', text: `If you still need it, ask ${from} for a new link.` } : null);

  return (
    <main id="main-content" tabIndex={-1} className="vbm min-h-screen bg-white text-black dark:bg-black dark:text-white flex flex-col items-center px-5 py-10">
      <Link to="/" aria-label="VoidBox"><img src="/light.png" alt="VoidBox" className="w-10 h-10 dark:hidden" /><img src="/dark.png" alt="" className="w-10 h-10 hidden dark:block" /></Link>
      <div className={`vbm-panel mt-10 !max-h-none !overflow-visible !rounded-[24px] !border ${wide && !ended ? 'max-w-[640px]' : 'max-w-[440px]'}`}>
        {ended ? (<>
          <h1 className="font-serif text-[30px] leading-tight">{ENDED[ended]?.[0] ?? ENDED.not_found[0]}</h1>
          <p className="vbm-sub mt-2">{ENDED[ended]?.[1] ?? ENDED.not_found[1]}</p>
          <Link to="/" className="vbm-btn mt-6 inline-flex">Go to VoidBox</Link>
        </>) : netErr ? (<>
          <h1 className="font-serif text-[28px]">Can’t open this link right now</h1>
          <p className="vbm-sub mt-2">{netErr}</p>
          <button type="button" className="vbm-btn mt-6" onClick={() => window.location.reload()}>Try again</button>
        </>) : !info ? <p role="status" className="vbm-sub">Opening link…</p> : !info.unlocked ? (
          <form onSubmit={unlock}>
            <SharedBy heading="h1" name={info.shared_by} line="Enter the password they gave you" />
            <label className="vbm-label mt-5 block" htmlFor="vbl-gate">Password</label>
            <div className="vbm-field" data-invalid={err ? 'true' : undefined} data-busy={locked ? 'true' : undefined}>
              <Lock size={16} />
              <input type={show ? 'text' : 'password'} id="vbl-gate" autoFocus autoComplete="off" value={pw} disabled={locked}
                onChange={(e) => { setPw(e.target.value); if (err) setErr(''); }} aria-invalid={!!err} />
              <button type="button" className="vbl-icon" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((s) => !s)}><Eye size={16} /></button>
            </div>
            <p role="status" aria-live="polite" className={`mt-2 text-[12.5px] min-h-[18px] ${err ? 'text-[var(--vbm-danger)]' : 'vbm-row-t2'}`}>
              {locked ? `Too many tries. Try again in ${Math.floor(mm / 60)}:${String(mm % 60).padStart(2, '0')}` : err}
            </p>
            <PrimaryAction type="submit" className="mt-3 w-full" disabled={busy || locked || !pw}>{busy ? 'Checking…' : 'Unlock'}</PrimaryAction>
          </form>
        ) : info.kind ? <SharedSet token={token} info={info} grant={urlGrant} line={ends(info)} used={used} busy={starting} note={note} onDownload={(w) => void download(w)} /> : (<>
          <SharedBy name={info.shared_by} line={ends(info)} />
          <div className="mt-5" />
          <SharedPreview token={token} grant={urlGrant} file={info} limited={limited} closed={used} />
          <h1 className="font-serif text-[28px] leading-tight truncate" title={info.name}>{info.name}</h1>
          <p className="vbm-sub mt-1">{formatSize(info.size)}{ext(info.name) && ` · ${ext(info.name)}`}</p>
          {note && <LinkNote say={note} />}
          <button type="button" disabled={used || starting} onClick={() => void download({})} className="vb-primary mt-6 inline-flex w-full justify-center items-center gap-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:grayscale"><Download size={16} />{starting ? 'Starting…' : 'Download'}</button>
          <p className="vbm-row-t2 mt-4 text-center">Shared with VoidBox. <Link to="/" className="underline">What’s this?</Link></p>
        </>)}
      </div>
    </main>
  );
}
