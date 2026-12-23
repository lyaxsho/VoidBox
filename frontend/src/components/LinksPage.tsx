import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import './modals.css';
import { Search } from './icons';
import { editLink, linkUrl, listAllLinks, revokeLink, revokeLinks, type ShareLink } from '../lib/api';
import { LinkRow, copyText } from './ShareLinks';
import { openShareDialog, SHARE_CHANGED_EVENT } from './ShareDialog';
import { useToast } from './Toast';

type Filter = 'all' | 'active' | 'off' | 'expired' | 'revoked' | 'limit' | 'password';
const FILTERS: [Filter, string][] = [['all', 'All'], ['active', 'Active'], ['off', 'Off'], ['expired', 'Expired'], ['revoked', 'Revoked'], ['limit', 'Limit reached'], ['password', 'Password']];
const match = (l: ShareLink, f: Filter) => f === 'all' || (f === 'password' ? l.has_password : f === 'off' ? !!l.off : l.state === f && !l.off);

/** Every share link I made, across drops (docs/links-mockups §2). Sidebar "Links", g l. */
export default function LinksPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const load = () => listAllLinks().then((l) => { setLinks(l); setError(''); }, (e) => setError(e.message));
  useEffect(() => {
    void load();
    // Changing who can open a file turns its links on or off.
    const changed = () => void load();
    window.addEventListener(SHARE_CHANGED_EVENT, changed);
    return () => window.removeEventListener(SHARE_CHANGED_EVENT, changed);
  }, []);
  const put = (l: ShareLink) => setLinks((cur) => cur?.map((x) => x.id === l.id ? { ...l, file: x.file } : x) ?? null);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (links ?? []).filter((l) => match(l, filter) && (!s || [l.file?.name, l.label, l.token].some((v) => v?.toLowerCase().includes(s))))
      .sort((a, b) => (b.last_used_at ?? b.created_at).localeCompare(a.last_used_at ?? a.created_at));
  }, [links, filter, q]);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const revoke = async (l: ShareLink) => {
    try { put(await revokeLink(l.id)); toast.success('Link revoked.'); } catch (e: any) { toast.error(e.message); }
  };
  const undo = async (l: ShareLink) => { try { put(await editLink(l.id, { revoked: false } as any)); } catch (e: any) { toast.error(e.message); } };
  // Asked in the page: window.confirm can be blocked by the browser, and then Revoke silently did nothing.
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = [...picked].filter((id) => links?.some((l) => l.id === id && l.state !== 'revoked'));
  const nLinks = (n: number) => `${n} link${n === 1 ? '' : 's'}`;
  const bulkRevoke = async () => {
    setBusy(true);
    try { const r = await revokeLinks(live); toast.success(`${nLinks(r.revoked)} revoked.`); setPicked(new Set()); void load(); }
    catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); setAsking(false); }
  };
  const bulkCopy = async () => {
    const urls = (links ?? []).filter((l) => picked.has(l.id) && l.state === 'active' && !l.off).map((l) => linkUrl(l.token));
    if (!urls.length) return toast.info('None of these links work right now, so there is nothing to copy.');
    if (await copyText(urls.join('\n'))) toast.success(`${urls.length} link${urls.length === 1 ? '' : 's'} copied.`);
  };
  const count = (f: Filter) => (links ?? []).filter((l) => match(l, f)).length;

  return (
    <section className="vbm px-5 md:px-12 py-8 xl:py-10 text-black dark:text-white">
      <div className="max-w-[1180px] mx-auto">
        <h1 className="font-serif font-normal text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Links</h1>
        <p className="mt-2 text-[15px] text-black/55 dark:text-white/55">
          {links ? `${count('active')} active of ${links.length}. Links are off while their file is Restricted.` : 'Every share link you made, across all your drops.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          {FILTERS.map(([f, t]) => (
            <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
              className={`h-9 px-3.5 rounded-full text-[13px] border ${filter === f ? 'bg-black text-white dark:bg-white dark:text-black border-transparent' : 'border-black/10 dark:border-white/12 text-black/65 dark:text-white/65'}`}>
              {t} <span className="opacity-60 tabular">{links ? count(f) : ''}</span>
            </button>
          ))}
          <label className="vbm-field !h-9 ml-auto w-full sm:w-[260px]"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search file, label or token" aria-label="Search links" /></label>
        </div>
        {picked.size > 0 && (
          <div role="toolbar" aria-label="Selected links" className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
            {asking && live.length > 0 ? (<>
              <span role="alert" className="text-black/75 dark:text-white/75">Revoke {nLinks(live.length)}? People using {live.length === 1 ? 'it' : 'them'} will see “This link was turned off”.</span>
              <button type="button" className="vbm-btn sm" autoFocus disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
              <button type="button" className="vbm-btn sm vbl-danger" disabled={busy} onClick={() => void bulkRevoke()}>{busy ? 'Revoking…' : `Revoke ${nLinks(live.length)}`}</button>
            </>) : (<>
              <span className="text-black/60 dark:text-white/60">{picked.size} selected</span>
              <button type="button" className="vbm-btn sm" onClick={bulkCopy}>Copy links</button>
              <button type="button" className="vbm-btn sm vbl-danger" onClick={() => (live.length ? setAsking(true) : toast.info(picked.size === 1 ? 'This link is already revoked.' : 'These links are already revoked.'))}>Revoke</button>
              <button type="button" className="vbm-text" onClick={() => setPicked(new Set())}>Clear</button>
            </>)}
          </div>
        )}
        <div className="vbl-card mt-5">
          {error ? <p className="text-[14px]">{error} <button type="button" className="vbm-text" onClick={() => void load()}>Retry</button></p>
            : !links ? <p role="status" className="vbm-sub">Loading links…</p>
            : !shown.length ? (
              <div className="py-10 text-center">
                <p className="font-serif text-[26px]">{links.length ? 'Nothing here.' : 'No links yet.'}</p>
                <p className="vbm-sub mt-1">{links.length ? 'Try another filter.' : 'Open a drop’s Share dialog and choose New link to make one.'}</p>
              </div>
            ) : (
              <ul className="vbl-list !mt-0">
                {shown.map((l) => (
                  <LinkRow key={l.id} link={l} off={l.off ? 'Off · file is Restricted' : undefined} onRevoke={() => revoke(l)} onUndo={() => undo(l)}
                    lead={<input type="checkbox" className="flex-none accent-[#b9b1f5]" checked={picked.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select ${l.label || l.token}`} />}
                    extra={<>
                      <button type="button" className="vbl-chip accent max-w-[240px] truncate" title="Open this drop’s Share dialog"
                        onClick={() => l.file && openShareDialog({ slug: l.slug, name: l.file.name })}>{l.file?.name ?? 'Deleted drop'}{l.file?.trashed ? ' · in Trash' : ''}</button>
                      {l.file && !l.file.trashed && <button type="button" className="vbm-text !h-6 !text-[12px]" onClick={() => navigate(`/file/${l.slug}`)}>Open drop</button>}
                    </>} />
                ))}
              </ul>
            )}
        </div>
      </div>
    </section>
  );
}
