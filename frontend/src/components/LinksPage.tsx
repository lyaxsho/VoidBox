import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import './modals.css';
import { Check, Copy, FolderOpen, LinkIcon, Search } from './icons';
import { refreshFolders } from '../lib/folders';
import { editLink, fileUrl, linkUrl, listLinksPage, revokeLink, revokeLinks, type DefaultLink, type NewLinkInput, type ShareLink } from '../lib/api';
import { LinkForm, LinkRow, OpenLink, copyText, shortWhen } from './ShareLinks';
import { useRenderBatches } from './VaultSurfaces';
import { LinksSkeleton } from './Skeletons';
import { ENC_MIME, LOCKED_NAME } from '../lib/vault';
import { openSetShare, openShareDialog, SHARE_CHANGED_EVENT } from './ShareDialog';
import { useToast } from './Toast';

type Filter = 'all' | 'active' | 'off' | 'expired' | 'revoked' | 'limit' | 'password';
const FILTERS: [Filter, string][] = [['all', 'All'], ['active', 'Active'], ['off', 'Off'], ['expired', 'Expired'], ['revoked', 'Revoked'], ['limit', 'Limit reached'], ['password', 'Password']];
const match = (l: ShareLink, f: Filter) => f === 'all' || (f === 'password' ? l.has_password : f === 'off' ? !!l.off : l.state === f && !l.off);

/** A file open to anyone at its own address. No settings of its own, so no tick and no Revoke: Edit opens the Share dialog. */
function DefaultRow({ link }: { link: DefaultLink }) {
  const [copied, setCopied] = useState(false);
  const url = fileUrl(link.slug), locked = link.mimetype === ENC_MIME, name = locked ? LOCKED_NAME : link.name;
  const copy = async () => { await copyText(url); setCopied(true); window.setTimeout(() => setCopied(false), 1500); };
  return (
    <li className="vbl-row vbl-link">
      <span className="vbl-tick !cursor-default" aria-hidden="true" />
      <span className="vbl-ic"><LinkIcon size={15} /></span>
      <span className="vbm-row-t min-w-0">
        <span className="vbm-row-t1 truncate" title={name}>{name}</span>
        <span className="vbm-row-t2 block truncate">{url.replace(/^https?:\/\//, '')}</span>
        <span className="vbl-chips">
          <span className="vbl-chip accent">Default link</span>
          <span className="vbl-chip">{locked ? 'Anyone with the link and the passphrase' : 'Anyone with the link'}</span>
          {link.expires_at && <span className="vbl-chip">File is deleted {shortWhen(link.expires_at)}</span>}
        </span>
      </span>
      <span className="vbl-acts">
        <button type="button" className={'vbm-btn sm' + (copied ? ' vbm-btn-ok' : '')} onClick={copy} aria-label={`Copy link to ${name}`}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy'}</button>
        <OpenLink href={url} name={name} />
        <button type="button" className="vbm-btn sm" aria-label={`Edit who can open ${name}`} onClick={() => openShareDialog({ slug: link.slug, name })}>Edit</button>
      </span>
    </li>
  );
}

/** Every share link I made, across drops (docs/links-mockups §2). Sidebar "Links", g l. */
export default function LinksPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [defaults, setDefaults] = useState<DefaultLink[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const load = () => listLinksPage().then((r) => { setLinks(r.links); setDefaults(r.default_links ?? []); setError(''); }, (e) => setError(e.message));
  useEffect(() => {
    void load();
    // Changing who can open a file turns its links on or off.
    const changed = () => void load();
    window.addEventListener(SHARE_CHANGED_EVENT, changed);
    return () => window.removeEventListener(SHARE_CHANGED_EVENT, changed);
  }, []);
  const put = (l: ShareLink) => setLinks((cur) => cur?.map((x) => x.id === l.id ? { ...l, file: x.file, set: x.set } : x) ?? null);
  /** The set link whose files are listed below it. */
  const [listing, setListing] = useState<string | null>(null);
  const countAgain = (l: ShareLink) => { if (l.kind === 'folder') void refreshFolders().catch(() => {}); };

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (links ?? []).filter((l) => match(l, filter) && (!s || [l.file?.name, l.set?.name, ...(l.set?.names ?? []), l.title, l.label, l.token].some((v) => v?.toLowerCase().includes(s))))
      .sort((a, b) => (b.last_used_at ?? b.created_at).localeCompare(a.last_used_at ?? a.created_at));
  }, [links, filter, q]);
  // Links people made come first; the files open at their own address follow, newest first.
  const shownDefaults = useMemo(() => {
    const s = q.trim().toLowerCase();
    return filter !== 'all' && filter !== 'active' ? [] : defaults.filter((d) => !s || [d.mimetype === ENC_MIME ? LOCKED_NAME : d.name, d.slug, 'default link'].some((v) => v.toLowerCase().includes(s)));
  }, [defaults, filter, q]);
  const batches = useRenderBatches(shownDefaults.length, `${filter}|${q}`, 40, 40);
  const total = (links?.length ?? 0) + defaults.length;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const revoke = async (l: ShareLink) => {
    try { put(await revokeLink(l.id)); countAgain(l); toast.success('Link revoked.'); } catch (e: any) { toast.error(e.message); }
  };
  const save = async (l: ShareLink, body: NewLinkInput) => {
    setBusy(true);
    try { put(await editLink(l.id, body)); setEditing(null); toast.success('Link saved.'); } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not change the link.'); } finally { setBusy(false); }
  };
  const undo = async (l: ShareLink) => { try { put(await editLink(l.id, { revoked: false } as any)); countAgain(l); } catch (e: any) { toast.error(e.message); } };
  // Asked in the page: window.confirm can be blocked by the browser, and then Revoke silently did nothing.
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = [...picked].filter((id) => links?.some((l) => l.id === id && l.state !== 'revoked'));
  const nLinks = (n: number) => `${n} link${n === 1 ? '' : 's'}`;
  const bulkRevoke = async () => {
    setBusy(true);
    try { const r = await revokeLinks(live); toast.success(`${nLinks(r.revoked)} revoked.`); setPicked(new Set()); void load(); void refreshFolders().catch(() => {}); }
    catch (e: any) { toast.error(e.message); }
    finally { setBusy(false); setAsking(false); }
  };
  const bulkCopy = async () => {
    const urls = (links ?? []).filter((l) => picked.has(l.id) && l.state === 'active' && !l.off).map((l) => linkUrl(l.token));
    if (!urls.length) return toast.info('None of these links work right now, so there is nothing to copy.');
    if (await copyText(urls.join('\n'))) toast.success(`${urls.length} link${urls.length === 1 ? '' : 's'} copied.`);
  };
  const count = (f: Filter) => (links ?? []).filter((l) => match(l, f)).length + (f === 'all' || f === 'active' ? defaults.length : 0);

  const nFiles = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
  const setRow = (l: ShareLink) => {
    const folder = l.kind === 'folder', Icon = folder ? FolderOpen : Copy;
    return {
      title: folder ? [l.set?.name ?? 'Deleted folder', l.label].filter(Boolean).join(' · ') : l.title, icon: <Icon size={15} />,
      kind: <span className="vbl-chip accent inline-flex items-center gap-1"><Icon size={11} />{folder ? 'Folder' : nFiles(l.set?.files ?? 0)}</span>,
    };
  };
  const setExtra = (l: ShareLink) => l.kind === 'folder' ? (l.set && l.folder_id && <>
    <button type="button" className="vb-hit-y vbl-chip" title="Open this folder’s Share dialog" onClick={() => openSetShare({ folder: { id: l.folder_id!, name: l.set!.name } })}>{nFiles(l.set.files)}</button>
    <button type="button" className="vb-hit-y vbm-text !h-6 !text-[12px]" onClick={() => navigate(`/library?folder=${encodeURIComponent(l.folder_id!)}`)}>Open folder</button>
  </>) : <button type="button" className="vb-hit-y vbm-text !h-6 !text-[12px]" aria-expanded={listing === l.id} aria-controls={`vbl-files-${l.id}`} onClick={() => setListing(listing === l.id ? null : l.id)}>{listing === l.id ? 'Hide files' : 'Show files'}</button>;

  return (
    <section className="vbm px-5 md:px-12 py-8 xl:py-10 text-black dark:text-white">
      <div className="max-w-[1180px] mx-auto">
        <h1 className="font-serif font-normal text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Links</h1>
        <p className="mt-2 text-[15px] text-black/55 dark:text-white/55">
          {links ? `${count('active')} active of ${total}. Links are off while their file is Restricted.` : 'Every share link you made, across all your drops.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          {FILTERS.map(([f, t]) => (
            <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
              className={`h-10 px-3.5 rounded-full text-[13px] border ${filter === f ? 'bg-black text-white dark:bg-white dark:text-black border-transparent' : 'border-black/10 dark:border-white/12 text-black/65 dark:text-white/65'}`}>
              {t} <span className="opacity-60 tabular">{links ? count(f) : ''}</span>
            </button>
          ))}
          <label className="vbm-field !h-10 ml-auto w-full sm:w-[260px]"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search file, name or address" aria-label="Search links" /></label>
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
        <div className="vbl-card vbl-page mt-5">
          {error ? <p className="text-[14px]">{error} <button type="button" className="vbm-text" onClick={() => void load()}>Retry</button></p>
            : !links ? <LinksSkeleton />
            : !shown.length && !shownDefaults.length ? (
              <div className="py-10 text-center">
                <p className="font-serif text-[26px]">{total ? 'Nothing here.' : 'No links yet.'}</p>
                <p className="vbm-sub mt-1">{total ? 'Try another filter.' : 'Files open to anyone with the link are listed here, and so is every link you make in a drop’s Share dialog.'}</p>
              </div>
            ) : (
              <ul className="vbl-list !mt-0">
                {shown.map((l) => (<Fragment key={l.id}>
                  <LinkRow link={l} onEdit={() => setEditing(editing === l.id ? null : l.id)} off={l.off ? 'Off · file is Restricted' : undefined} onRevoke={() => revoke(l)} onUndo={() => undo(l)}
                    lead={<label className="vbl-tick"><input type="checkbox" checked={picked.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select ${l.label || l.token}`} /></label>}
                    {...(l.kind && setRow(l))}
                    extra={l.kind ? setExtra(l) : <>
                      <button type="button" className="vb-hit-y vbl-chip min-w-0 max-w-[min(240px,100%)]" title="Open this drop’s Share dialog"
                        onClick={() => l.file && openShareDialog({ slug: l.slug, name: l.file.name })}><span className="block truncate py-px">{l.file?.name ?? 'Deleted drop'}{l.file?.trashed ? ' · in Trash' : ''}</span></button>
                      {l.file && !l.file.trashed && <button type="button" className="vb-hit-y vbm-text !h-6 !text-[12px]" onClick={() => navigate(`/file/${l.slug}`)}>Open drop</button>}
                    </>} />
                  {listing === l.id && l.set && <li className="pb-3 pl-[52px] text-[12.5px] leading-[1.7] text-black/60 dark:text-white/60"><ul id={`vbl-files-${l.id}`}>
                    {l.set.names.map((n, i) => <li key={i} className="truncate">{n}</li>)}{l.set.files > l.set.names.length && <li>and {l.set.files - l.set.names.length} more</li>}{!l.set.files && <li>None of its files can be opened right now.</li>}
                  </ul></li>}
                  {editing === l.id && <li><LinkForm wide initial={l} busy={busy} submitLabel="Save" onSubmit={(b) => void save(l, b)} onCancel={() => setEditing(null)} /></li>}
                </Fragment>))}
                {shownDefaults.slice(0, batches.count).map((d) => <DefaultRow key={d.slug} link={d} />)}
              </ul>
            )}
          {batches.sentinel}
        </div>
      </div>
    </section>
  );
}
