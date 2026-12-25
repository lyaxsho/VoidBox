import { useEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react';
import { Check, Copy, ExternalLink, Eye, LinkIcon, Lock, MoreHorizontal, Plus } from './icons';
import { PrimaryAction } from './approved/controls';
import { FieldError } from './ModalKit';
import { createLink, editLink, fileUrl, linkUrl, listDropLinks, revokeLink, type NewLinkInput, type ShareAccess, type ShareLink } from '../lib/api';
import { inShareOrder } from '../lib/shareSaves';
import { useToast } from './Toast';

/** "in 3 d", "2 h ago" style, short. */
export function shortWhen(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const ms = new Date(iso).getTime() - now;
  const a = Math.abs(ms);
  const [n, u] = a < 3600e3 ? [Math.max(1, Math.round(a / 60e3)), 'min'] : a < 864e5 ? [Math.round(a / 3600e3), 'h'] : [Math.round(a / 864e5), 'd'];
  return ms >= 0 ? `in ${n} ${u}` : `${n} ${u} ago`;
}
export const STATE_LABEL: Record<ShareLink['state'], string> = { active: 'Active', expired: 'Expired', revoked: 'Revoked', limit: 'Limit reached' };

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

const PRESETS: [string, number | null][] = [['Never', 0], ['1 day', 1], ['7 days', 7], ['30 days', 30], ['Custom', null]];

/** New / edit form (inline, no second modal). */
export function LinkForm({ initial, busy, onSubmit, onCancel, submitLabel, wide, first, hint, title, placeholder = 'e.g. Client review', children }: {
  /** The whole dialog is this form (first link to a folder, several files): no box, password and limit folded away. */
  first?: boolean;
  hint?: string; placeholder?: string;
  /** Several files: a title that receivers see takes the place of the name. Left as it was, the server picks it. */
  title?: string;
  /** Between the fields and the buttons. */
  children?: ReactNode;
  /** Two columns, on the Links page. */
  wide?: boolean;
  initial?: ShareLink; busy?: boolean; submitLabel: string;
  onSubmit: (body: NewLinkInput) => void; onCancel: () => void;
}) {
  const asTitle = title !== undefined || initial?.kind === 'files', startName = title ?? (asTitle ? initial?.title : initial?.label) ?? '';
  const [label, setLabel] = useState(startName);
  const [more, setMore] = useState(!first);
  const [preset, setPreset] = useState<number | null | 'keep'>(initial ? 'keep' : 7);
  const [custom, setCustom] = useState('');
  const [pwOn, setPwOn] = useState(!!initial?.has_password);
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [max, setMax] = useState(initial?.max_downloads ? String(initial.max_downloads) : '');
  const [err, setErr] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: NewLinkInput = asTitle ? (label.trim() && label !== startName ? { title: label } : {}) : { label };
    if (preset === null) {
      const d = new Date(custom);
      if (!custom || isNaN(d.getTime()) || d.getTime() <= Date.now()) return setErr('Pick a date in the future.');
      body.expires_at = d.toISOString();
    } else if (preset !== 'keep') body.expires_in_days = preset;
    if (pwOn && (pw || !initial?.has_password)) {
      if (pw.length < 8) return setErr('Password needs at least 8 characters.');
      body.password = pw;
    } else if (!pwOn && initial?.has_password) body.password = null;
    if (max) {
      const n = Number(max);
      if (!Number.isInteger(n) || n < 1) return setErr('Max downloads must be a whole number.');
      body.max_downloads = n;
    } else if (initial?.max_downloads) body.max_downloads = null;
    setErr('');
    onSubmit(body);
  };
  return (
    <form className={first ? 'mt-[18px]' : 'vbl-form' + (wide ? ' wide' : '')} onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      {initial && <b className="vbl-form-h">Edit “{startName || 'Untitled link'}”</b>}
      <div className="vbl-form-in">
      <div>
      <label className="vbm-label" htmlFor="vbl-label">{asTitle ? 'Title' : first ? 'Link name (optional)' : 'Name (optional)'}</label>
      <div className="vbm-field"><input id="vbl-label" value={label} maxLength={60} placeholder={placeholder} aria-describedby={hint ? 'vbl-label-hint' : undefined} onChange={(e) => setLabel(e.target.value)} autoFocus={!first} /></div>
      {hint && <p id="vbl-label-hint" className="vbm-row-t2 mt-1.5">{hint}</p>}
      </div>
      <div>
      <span className="vbm-label">Expires</span>
      <div className="vbl-seg" role="radiogroup" aria-label="Link expires">
        {initial && <button type="button" role="radio" aria-checked={preset === 'keep'} className={preset === 'keep' ? 'on' : ''} onClick={() => setPreset('keep')}>Keep · {shortWhen(initial.expires_at)}</button>}
        {PRESETS.map(([t, d]) => (
          <button key={t} type="button" role="radio" aria-checked={preset === d} className={preset === d ? 'on' : ''} onClick={() => setPreset(d)}>{t}</button>
        ))}
      </div>
      {preset === null && <div className="vbm-field mt-2"><input type="datetime-local" aria-label="Link expires on" value={custom} onChange={(e) => setCustom(e.target.value)} /></div>}
      </div>
      {!more ? <button type="button" className="vbm-text inline-flex h-10 items-center gap-1.5 justify-self-start" onClick={() => setMore(true)}><Plus size={14} />Password or download limit</button> : (<>
      <div>
      {wide && <span className="vbm-label">Password</span>}
      <label className="vbl-check"><input type="checkbox" checked={pwOn} onChange={(e) => setPwOn(e.target.checked)} />Require a password</label>
      {pwOn && (
        <div className="vbm-field mt-2"><Lock size={16} />
          <input type={showPw ? 'text' : 'password'} aria-label="Link password" autoComplete="new-password" value={pw} maxLength={128}
            placeholder={initial?.has_password ? 'Leave empty to keep the current password' : 'At least 8 characters'} onChange={(e) => setPw(e.target.value)} />
          <button type="button" className="vbl-icon" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw((s) => !s)}><Eye size={16} /></button>
        </div>
      )}
      </div>
      <div>
      <label className="vbm-label" htmlFor="vbl-max">Download limit (optional)</label>
      <div className="vbm-field"><input id="vbl-max" inputMode="numeric" value={max} placeholder="No limit" onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} /></div>
      </div>
      </>)}
      </div>
      {children}
      {err && <FieldError>{err}</FieldError>}
      {first ? (
        <div className="mt-5 flex items-center justify-end gap-3">
          <button type="button" className="vbm-btn" onClick={onCancel}>Cancel</button>
          <button type="submit" className="vbm-btn vbl-go main" disabled={busy}>{busy ? 'Creating…' : submitLabel}</button>
        </div>
      ) : <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
        {initial && <span className="vbm-row-t2 mr-auto">The address stays the same.</span>}
        <button type="button" className="vbm-btn sm" onClick={onCancel}>Cancel</button>
        <button type="submit" className="vbm-btn sm vbl-go" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
      </div>}
    </form>
  );
}

/** Opens the address in a new tab, to see exactly what the other person gets. */
export const OpenLink = ({ href, name }: { href: string; name: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="vbm-btn sm" aria-label={`Open ${name} in a new tab`}><ExternalLink size={14} />Open</a>
);

/** One link row: label, token, lock, chips, Copy, Open, Edit, Revoke / Undo. `off`: its file is Restricted; the text says so in place of Copy.
 *  `menu`: Open, Edit and Revoke behind ••• (Share dialog, where the row is narrow). */
export function LinkRow({ link, off, onEdit, onRevoke, onUndo, extra, lead, menu, title, icon, kind }: {
  menu?: boolean;
  /** Links page, for a folder or several files: its name, picture and first chip. */
  title?: string; icon?: ReactNode; kind?: ReactNode;
  link: ShareLink; off?: string; lead?: React.ReactNode; onEdit?: () => void; onRevoke?: () => void; onUndo?: () => void; extra?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [more, setMore] = useState(false);
  const name = title || link.label || 'Untitled link';
  const t = useRef<number>();
  useEffect(() => () => window.clearTimeout(t.current), []);
  const soon = link.expires_at && link.state === 'active' && new Date(link.expires_at).getTime() - Date.now() < 864e5;
  const copy = async () => { await copyText(linkUrl(link.token)); setCopied(true); window.clearTimeout(t.current); t.current = window.setTimeout(() => setCopied(false), 1500); };
  return (
    <li className={'vbl-row vbl-link' + (link.state !== 'active' ? ' ended' : off ? ' off' : '')}
      onKeyDown={(e) => { if (more && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMore(false); } }}>
      {lead}
      <span className="vbl-ic">{icon ?? (link.has_password ? <Lock size={15} /> : <LinkIcon size={15} />)}</span>
      <span className="vbm-row-t min-w-0">
        <span className="vbm-row-t1 truncate">{name} <span className="vbl-tok">/s/{link.token.slice(0, 6)}…</span></span>
        <span className="vbl-chips">
          {kind}
          {link.has_password && <span className="vbl-chip accent inline-flex items-center gap-1"><Lock size={11} />Password</span>}
          {link.state !== 'active' ? <span className="vbl-chip">{STATE_LABEL[link.state]}</span>
            : <span className={'vbl-chip' + (soon ? ' warn' : '')}>{link.expires_at ? `Expires ${shortWhen(link.expires_at)}` : 'No expiry'}</span>}
          <span className="vbl-chip">{link.max_downloads ? `${link.downloads}/${link.max_downloads} downloads` : `${link.downloads} download${link.downloads === 1 ? '' : 's'}`}</span>
          <span className="vbm-row-t2">{link.last_used_at ? `Used ${shortWhen(link.last_used_at)}` : 'Not used yet'}</span>
          {extra}
        </span>
      </span>
      <span className="vbl-acts">
        {link.state === 'revoked' ? (onUndo && <button type="button" className="vbm-text" onClick={onUndo}>Undo</button>) : (<>
          {off ? <span className="vbl-chip mr-1">{off}</span> : <button type="button" className={'vbm-btn sm' + (copied ? ' vbm-btn-ok' : '')} onClick={copy} aria-label={`Copy link ${link.label || link.token.slice(0, 6)}`}>
            {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy'}
          </button>}
          {menu ? <button type="button" className="vbl-more" aria-label={`More for ${name}`} aria-expanded={more} onClick={() => setMore((m) => !m)}><MoreHorizontal size={18} /></button> : (<>
            {!off && link.state === 'active' && <OpenLink href={linkUrl(link.token)} name={name} />}
            {onEdit && <button type="button" className="vbm-btn sm" aria-label={`Edit ${name}`} onClick={onEdit}>Edit</button>}
            {onRevoke && <button type="button" className="vbm-btn sm danger" aria-label={`Revoke ${name}`} onClick={onRevoke}>Revoke</button>}
          </>)}
        </>)}
      </span>
      {more && link.state !== 'revoked' && (
        <div className="vbl-moremenu" role="group" aria-label={`Actions for ${name}`}>
          {!off && link.state === 'active' && <OpenLink href={linkUrl(link.token)} name={name} />}
          {onEdit && <button type="button" className="vbm-btn sm" onClick={() => { setMore(false); onEdit(); }}>Edit</button>}
          {onRevoke && <button type="button" className="vbm-btn sm danger" onClick={() => { setMore(false); onRevoke(); }}>Revoke</button>}
        </div>
      )}
    </li>
  );
}

/** The share dialog's Links part: the drop's normal address + its share links, which are off while it is Restricted. */
export function ShareLinksSection({ slug, access, links, setLinks, onMade, onCopyDefault, defaultCopied }: {
  slug: string; access: ShareAccess; links: ShareLink[] | null; setLinks: Dispatch<SetStateAction<ShareLink[] | null>>;
  /** After a link is made, with the setting the server left the drop on. */
  onMade: (access: ShareAccess) => void; onCopyDefault: () => void; defaultCopied: boolean;
}) {
  const toast = useToast();
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<null | 'ask' | 'new' | string>(null);
  const restricted = access === 'restricted';
  const waiting = restricted ? (links ?? []).filter((l) => l.state === 'active').length : 0;
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    listDropLinks(slug).then((l) => { if (live) setLinks(l.filter((x) => x.state !== 'revoked')); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [slug, setLinks]);
  const put = (l: ShareLink) => setLinks((cur) => cur ? (cur.some((x) => x.id === l.id) ? cur.map((x) => x.id === l.id ? l : x) : [l, ...cur]) : [l]);
  const create = async (body: NewLinkInput) => {
    setBusy(true);
    try {
      const { access: now, ...l } = await inShareOrder(slug, () => createLink(slug, body));
      put(l); setMode(null); onMade(now);
      const ok = await copyText(linkUrl(l.token));
      toast.success(ok ? 'Link created and copied.' : 'Link created.');
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const save = async (id: string, body: NewLinkInput) => {
    setBusy(true);
    try { put(await editLink(id, body)); setMode(null); toast.success('Link saved.'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const revoke = async (l: ShareLink) => {
    put({ ...l, state: 'revoked' });
    try { put(await revokeLink(l.id)); toast.success('Link revoked. People using it now see “This link was turned off”.'); }
    catch (e: any) { put(l); toast.error(e.message); }
  };
  const undo = async (l: ShareLink) => { try { put(await editLink(l.id, { revoked: false } as any)); } catch (e: any) { toast.error(e.message); } };

  return (
    <>
      <span className="vbm-label mt-[18px]" id="vbl-main">Link</span>
      <div className="vbl-copy">
        <span className="vbl-url" title={fileUrl(slug)}>{fileUrl(slug).replace(/^https?:\/\//, '')}</span>
        <PrimaryAction type="button" className="vbl-copy-go" onClick={onCopyDefault} aria-describedby="vbl-main">{defaultCopied ? <Check size={16} /> : <Copy size={16} />} {defaultCopied ? 'Copied' : 'Copy'}</PrimaryAction>
      </div>
      <p className="vbm-row-t2 mt-1.5">{access === 'link' ? 'Opens for anyone' : 'Opens for you and people you add'}</p>
      <div className="mt-[14px] flex min-h-10 items-center justify-between">
        <span className="vbm-label !mb-0">Share links</span>
        {mode !== 'new' && mode !== 'ask' && <button type="button" className="vbm-btn sm inline-flex items-center gap-1.5" onClick={() => setMode(restricted ? 'ask' : 'new')}><Plus size={14} />New link</button>}
      </div>
      {mode === 'ask' && (
        <div role="alert" className="vbm-ask soft mt-2.5"><b>This file is Restricted.</b> Anyone who gets this link will be able to open it. The normal address stays private.{waiting > 0 && ` Your ${waiting === 1 ? 'other link works' : `${waiting} other links work`} again too.`}
          <div className="mt-2.5 flex justify-end gap-2">
            <button type="button" className="vbm-btn sm" autoFocus onClick={() => setMode(null)}>Cancel</button>
            <button type="button" className="vbm-btn sm vbl-go" onClick={() => setMode('new')}>Make link</button>
          </div>
        </div>
      )}
      {mode === 'new' && <LinkForm busy={busy} submitLabel="Create link" onSubmit={create} onCancel={() => setMode(null)} />}
      <ul className="vbl-list">
        {links === null ? (failed ? <li className="vbl-none" role="status">Could not load the links. Close this and try again.</li> : <li className="vbl-none vbl-wait" role="status"><span className="sr-only">Loading links…</span></li>)
          : !links.length ? <li className="vbl-none">None yet. A share link can have its own password, end date and download limit.</li> : links.map((l) => mode === l.id
          ? <li key={l.id}><LinkForm initial={l} busy={busy} submitLabel="Save" onSubmit={(b) => save(l.id, b)} onCancel={() => setMode(null)} /></li>
          : <LinkRow key={l.id} menu link={l} off={restricted && l.state === 'active' ? 'Off' : undefined} onEdit={() => setMode(l.id)} onRevoke={() => revoke(l)} onUndo={() => undo(l)} />)}
      </ul>
      {waiting > 0 && <p className="vbm-note mt-2.5"><Lock size={16} /><span>Links are off while this file is Restricted.</span></p>}
    </>
  );
}
