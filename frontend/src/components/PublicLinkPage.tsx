import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import './modals.css';
import { Download, Eye, Lock } from './icons';
import { PrimaryAction } from './approved/controls';
import SharedBy from './SharedBy';
import SharedSet from './SharedSet';
import { openPublicLink, publicLinkDownloadUrl, unlockPublicLink, type PublicLink } from '../lib/api';
import { formatSize } from './DropsList';
import { fullDate } from '../lib/dates';

const ENDED: Record<string, [string, string]> = {
  expired: ['This link has expired', 'Ask the person who shared it for a new one.'],
  revoked: ['This link was turned off', 'The owner stopped sharing through this link.'],
  limit: ['This link has been used up', 'It reached the number of downloads its owner allowed.'],
  removed: ['This file is no longer available', 'The owner removed it, or it expired.'],
  removed_folder: ['This folder is no longer available', 'The owner removed it.'],
  removed_files: ['These files are no longer available', 'The owner removed them, or they expired.'],
  not_found: ['Link not found', 'Check the address. Links are 32 letters and numbers after /s/.'],
};
const ends = (i: { expires_at: string | null; downloads_left: number | null }) => [
  i.expires_at && `Link ends ${fullDate(i.expires_at)}`,
  i.downloads_left != null && `${i.downloads_left} download${i.downloads_left === 1 ? '' : 's'} left`,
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

  useEffect(() => {
    let live = true;
    (async () => {
      // Unlocking also sets a cookie. Where the browser keeps it, the pass stays out of the addresses below.
      let i = await openPublicLink(token), pass: string | null = null;
      if (!i.unlocked && grant) { i = await openPublicLink(token, grant); if (i.unlocked) pass = grant; }
      if (live) { setUrlGrant(pass); setInfo(i); }
    })().catch((e: any) => {
      if (!live) return;
      if (e.status === 410 || e.status === 404) setEnded(e.data?.code === 'removed' && e.data.kind ? `removed_${e.data.kind}` : e.data?.code ?? 'not_found'); else setNetErr(e.message);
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

  const mm = Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  const set = info?.unlocked && info.kind ? info : null;
  const kind = (info?.unlocked && !info.kind && info.mimetype) || '';
  const preview = info?.unlocked && !info.kind && publicLinkDownloadUrl(token, { grant: urlGrant, preview: true });

  return (
    <main id="main-content" tabIndex={-1} className="vbm min-h-screen bg-white text-black dark:bg-black dark:text-white flex flex-col items-center px-5 py-10">
      <Link to="/" aria-label="VoidBox"><img src="/light.png" alt="VoidBox" className="w-10 h-10 dark:hidden" /><img src="/dark.png" alt="" className="w-10 h-10 hidden dark:block" /></Link>
      <div className={`vbm-panel mt-10 !rounded-[24px] !border ${set && !ended ? 'max-w-[640px]' : 'max-w-[440px]'}`}>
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
        ) : info.kind ? <SharedSet token={token} info={info} grant={urlGrant} line={ends(info)} /> : (<>
          <SharedBy name={info.shared_by} line={ends(info)} />
          <div className="mt-5" />
          {preview && kind.startsWith('image/') && <img src={preview} alt="" className="w-full max-h-[50vh] object-contain rounded-2xl bg-white/5 mb-5" />}
          {preview && kind.startsWith('video/') && <video src={preview} controls playsInline className="w-full max-h-[50vh] rounded-2xl bg-black mb-5" />}
          {preview && kind.startsWith('audio/') && <audio src={preview} controls className="w-full mb-5" />}
          <h1 className="font-serif text-[28px] leading-tight truncate" title={info.name}>{info.name}</h1>
          <p className="vbm-sub mt-1">{formatSize(info.size)}{ext(info.name) && ` · ${ext(info.name)}`}</p>
          <a href={publicLinkDownloadUrl(token, { grant: urlGrant })} className="vb-primary mt-6 inline-flex w-full justify-center items-center gap-2"><Download size={16} />Download</a>
          <p className="vbm-row-t2 mt-4 text-center">Shared with VoidBox. <Link to="/" className="underline">What’s this?</Link></p>
        </>)}
      </div>
    </main>
  );
}
