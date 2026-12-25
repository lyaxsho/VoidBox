import { Fragment, startTransition, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import { PrimaryAction } from './approved/controls';
import { AlertTriangle, Check, ChevronDown, Globe, LinkIcon, Lock, ShieldCheck, Users, X } from './icons';
import { getShare, invitePeople, listDropLinks, updateShare, type ShareAccess, type ShareLink, type ShareState } from '../lib/api';
import { sharingBusy, shareSaves } from '../lib/shareSaves';
import { useToast } from './Toast';
import { ShareLinksSection } from './ShareLinks';
import FilePassphrase from './FilePassphrase';
import { FilesShareDialog, FolderShareDialog, type SharedFile } from './SetShareDialog';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function me(): { name: string; email: string } {
  try {
    const u = JSON.parse(localStorage.getItem('voidbox_user') || '{}');
    return { name: `${u.first_name || ''} ${u.last_name || ''}`.trim() || 'You', email: u.email || '' };
  } catch { return { name: 'You', email: '' }; }
}

const initials = (text: string) => (text.match(/\b\w/g) || ['?']).slice(0, 2).join('').toUpperCase();

const ACCESS: Record<ShareAccess, { icon: typeof Lock; title: string; hint: string }> = {
  restricted: { icon: Lock, title: 'Restricted', hint: 'Only you and people you add' },
  links: { icon: LinkIcon, title: 'Only links you made', hint: 'You, people you add, and anyone with a link you made' },
  link: { icon: Globe, title: 'Anyone with the link', hint: 'No sign-in needed to view and download' },
};

/** "Client copy, Telegram group and 2 more". */
function linkNames(links: ShareLink[]): string {
  const names = links.map((l) => l.label || 'Untitled link');
  const parts = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * Drive-style sharing for one drop (docs/sharing-mockups): add people by email, pick general access
 * (Restricted / Only links you made / Anyone with the link, docs/access-mockups), copy the link. Adding people collects addresses first: nothing is
 * sent until Send (docs/trash-mockups, part 4). Every other change saves at once.
 */
export default function ShareDialog({ slug, name, storageMode, onClose, onChange }: {
  slug: string;
  name: string;
  storageMode?: 'secure' | 'standard';
  onClose: () => void;
  /** Called after each saved change, so lists and badges can update. */
  onChange?: (state: ShareState) => void;
}) {
  const toast = useToast();
  const owner = me();
  const [state, setState] = useState<ShareState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState('');
  const [bad, setBad] = useState<string | null>(null);
  /** An email the user tried to add that already has access: noted inline, its row highlighted. */
  const [dupe, setDupe] = useState<string | null>(null);
  /** Addresses waiting for Send. */
  const [pending, setPending] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [days, setDays] = useState<0 | 7 | 30>(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  /** Closing with addresses still waiting asks first. */
  const [leaving, setLeaving] = useState(false);
  /** The person whose removal is being asked about, in place. */
  const [removing, setRemoving] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  /** This drop's share links (null until loaded), and the working ones Restricted would turn off, while asking. */
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [stopping, setStopping] = useState<ShareLink[] | null>(null);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<number>();
  const url = new URL('/file/' + slug, window.location.origin).href;

  /** Set by every change; what the server says replaces it once the last one is saved. */
  const told = useRef(onChange);
  told.current = onChange;
  const changed = useRef(false);
  const [saves] = useState(() => shareSaves<ShareState>(slug, () => getShare(slug), (saved) => {
    setState(saved);
    if (changed.current) { changed.current = false; told.current?.(saved); }
  }));
  useEffect(() => {
    let live = true;
    saves.load().catch((e) => { if (live) setLoadError(e.message); });
    return () => { live = false; window.clearTimeout(copyTimer.current); };
  }, [saves]);

  const save = (patch: { access?: ShareAccess; people?: string[] }, optimistic: ShareState) => {
    // The UI flips at once; the request waits for the ones before it and rolls back on failure.
    setState(optimistic);
    changed.current = true;
    saves.save(() => updateShare(slug, patch)).catch((e: any) => toast.error(e?.message || 'Could not save sharing.'));
  };

  const addPeople = (raw: string) => {
    if (!state) return;
    const parts = raw.split(/[\s,;]+/).map((p) => p.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return;
    const invalid = parts.find((p) => !EMAIL.test(p));
    if (invalid) { setBad(invalid); setDraft(''); setDupe(null); return; }
    const known = new Set([...state.people.map((p) => p.email), ...pending]);
    const mine = owner.email.toLowerCase();
    const fresh = [...new Set(parts.filter((p) => !known.has(p) && p !== mine))];
    const already = parts.find((p) => known.has(p) || p === mine);
    setDraft(''); setBad(null); setDupe(already ?? null);
    if (!fresh.length) return;
    setSendError('');
    setPending([...pending, ...fresh]);
  };

  const cancelInvite = () => { setPending([]); setDraft(''); setBad(null); setDupe(null); setMessage(''); setDays(0); setSendError(''); setLeaving(false); };
  const send = async () => {
    if (sending || !pending.length) return;
    setSending(true); setSendError('');
    try {
      changed.current = true;
      let emailed = 0;
      await saves.save(async () => { const { emailed: n, ...saved } = await invitePeople(slug, { emails: pending, message, days }); emailed = n; return saved; });
      cancelInvite();
      const n = pending.length;
      if (emailed < n) toast.info(`${n === 1 ? 'Added' : `${n} people added`}, but today’s invite emails are used up. Send them the link yourself.`, 7000);
      else toast.success(n === 1 ? 'Invite sent' : `${n} invites sent`);
    } catch (e) { setSendError(e instanceof Error ? e.message : 'Could not send. Try again.'); }
    finally { setSending(false); }
  };
  const close = () => { if (sending) return; if (pending.length || draft.trim()) setLeaving(true); else onClose(); };

  const remove = (email: string) => {
    if (!state) return;
    if (dupe === email) setDupe(null);
    setRemoving(null);
    const people = state.people.filter((p) => p.email !== email);
    void save({ people: people.map((p) => p.email) }, { ...state, people });
  };

  const setAccess = async (access: ShareAccess) => {
    setMenu(false); setStopping(null);
    if (!state || state.access === access) return;
    if (access === 'restricted') {
      // Restricted turns links off, so say which ones first. Unknown links are never turned off silently.
      try {
        const live = (links ?? await listDropLinks(slug)).filter((l) => l.state === 'active');
        if (live.length) { setStopping(live); return; }
      } catch { toast.error('Could not check this file’s links. Try again.'); return; }
    }
    save({ access }, { ...state, access });
  };
  const restrict = () => { setStopping(null); if (state) save({ access: 'restricted' }, { ...state, access: 'restricted' }); };
  /** The server moved the drop off Restricted because a link was made. */
  const linkMade = (access: ShareAccess) => {
    if (!state || state.access === access || sharingBusy(slug)) return; // a newer change tells
    const next = { ...state, access };
    setState(next); onChange?.(next);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); addPeople(draft); }
    else if (e.key === 'Backspace' && !draft) { if (bad) setBad(null); else setPending(pending.slice(0, -1)); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(url); } catch { /* clipboard blocked: the link is still shown */ }
    setCopied(true);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    if (state && state.access !== 'link') toast.success('Link copied. Only people with access can open it.');
  };

  const current = ACCESS[state?.access ?? 'restricted'];
  const errId = 'vbm-share-err';
  // Highlight for the row of an email that was re-added (bleeds into the gutter so text stays put).
  const hl = ' -mx-2 px-2 rounded-xl bg-[rgba(168,157,233,.14)] ring-1 ring-[rgba(168,157,233,.45)] transition-colors';

  return (
    <Modal label={`Share ${name}`} onClose={close} className="vbm-dialog vbm-share-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={close} />
        <h2 className="vbm-h pr-10 flex min-w-0" title={name}><span className="shrink-0 whitespace-pre">Share “</span><span className="truncate">{name}</span>”</h2>
        <p className="vbm-sub mt-1">{storageMode === 'secure' ? 'Secure · in your Telegram channel' : 'Standard · in VoidBox’s channel'}</p>

        {loadError ? <div className="mt-5"><FieldError>{loadError}</FieldError></div> : !state ? (
          <p role="status" className="vbm-sub mt-6">Loading sharing…</p>
        ) : (<>
          {state.encrypted && <p className="vbm-note mt-4"><Lock size={16} /><span><b>This file is encrypted.</b> A link or an invite alone won’t open it: people also need the file passphrase you set below. With it they can read and download this file, and nothing else. Never send the passphrase of your encrypted folders, it opens all of them.</span></p>}
          <label className="vbm-label mt-[18px]" htmlFor="vbm-share-input">Add people by email</label>
          <div className="vbm-share-add" data-invalid={bad ? 'true' : undefined} onClick={() => inputRef.current?.focus()}>
            {pending.map((email) => <span key={email} className="vbm-pchip"><span className="min-w-0 truncate">{email}</span><button type="button" aria-label={`Remove ${email}`} disabled={sending} onClick={() => setPending(pending.filter((p) => p !== email))}><X size={13} /></button></span>)}
            {bad && <span className="vbm-pchip bad">{bad}<button type="button" aria-label={`Remove ${bad}`} onClick={() => setBad(null)}><X size={13} /></button></span>}
            <input id="vbm-share-input" ref={inputRef} type="email" inputMode="email" autoComplete="off" value={draft}
              placeholder={bad || pending.length ? '' : 'name@example.com'} aria-invalid={bad ? true : undefined} aria-describedby={bad ? errId : undefined}
              onChange={(e) => { setDraft(e.target.value); setLeaving(false); if (dupe) setDupe(null); if (/[,;\s]$/.test(e.target.value)) addPeople(e.target.value); }}
              onKeyDown={onKey} onBlur={() => draft.trim() && addPeople(draft)} />
          </div>
          {bad && <FieldError id={errId}>“{bad}” isn’t a full email address.</FieldError>}
          {!bad && dupe && (
            <p role="status" className="vbm-sub mt-[7px] text-[12.5px] break-words [overflow-wrap:anywhere]">
              {dupe === owner.email.toLowerCase() ? 'That’s you: you already own this drop.' : pending.includes(dupe) ? `${dupe} is already in the box.` : `${dupe} already has access.`}
            </p>
          )}

          {leaving && (
            <div role="alert" className="vbm-ask mt-3">{pending.length ? `${pending.length === 1 ? 'This invite hasn’t' : `These ${pending.length} invites haven’t`} been sent.` : 'You typed an address, but nobody was invited.'}
              <div className="mt-2.5 flex justify-end gap-2">
                <button type="button" className="vbm-btn sm" autoFocus onClick={() => setLeaving(false)}>Keep editing</button>
                <button type="button" className="vbm-btn-del sm" onClick={onClose}>Close without sending</button>
              </div>
            </div>
          )}

          {pending.length > 0 ? (<>
            <label className="vbm-label mt-[18px]" htmlFor="vbm-share-msg">Message (optional)</label>
            <textarea id="vbm-share-msg" className="vbm-area" rows={3} maxLength={500} value={message} disabled={sending} onChange={(e) => setMessage(e.target.value)} />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[13.5px]">
              <span id="vbm-share-ends">Access ends</span>
              <span className="vbm-pick" role="radiogroup" aria-labelledby="vbm-share-ends">
                {([[0, 'Never'], [7, '7 days'], [30, '30 days']] as const).map(([d, text]) => (
                  <button key={d} type="button" role="radio" aria-checked={days === d} disabled={sending} onClick={() => setDays(d)}>{text}</button>
                ))}
              </span>
            </div>
            <p className="vbm-note mt-3.5"><AlertTriangle size={16} /><span>They get an email, and can view and download this file. Anyone without a VoidBox account signs up first.</span></p>
            {sendError && <FieldError>{sendError}</FieldError>}
            <div className="mt-5 flex items-center justify-end gap-3">
              <button type="button" className="vbm-btn" disabled={sending} onClick={cancelInvite}>Cancel</button>
              <PrimaryAction type="button" className="vbm-primary-auto" disabled={sending} onClick={() => void send()}>{sending ? 'Sending…' : `Send ${pending.length === 1 ? 'invite' : `${pending.length} invites`}`}</PrimaryAction>
            </div>
          </>) : (<>
          <span className="vbm-label mt-[18px]">People with access</span>
          <ul className="vbm-people">
            <li className={'vbm-person' + (dupe && dupe === owner.email.toLowerCase() ? hl : '')}>
              <span className="vbm-pav">{initials(owner.name)}</span>
              <span className="vbm-row-t"><span className="vbm-row-t1">{owner.name} (you)</span><span className="vbm-row-t2">{owner.email}</span></span>
              <span className="vbm-row-t2">Owner</span>
            </li>
            {state.people.map((p) => (
              <Fragment key={p.email}>
              <li className={'vbm-person' + (dupe === p.email ? hl : '')}>
                <span className="vbm-pav g">{initials(p.name || p.email)}</span>
                <span className="vbm-row-t">
                  <span className="vbm-row-t1 truncate">{p.name || p.email}</span>
                  <span className="vbm-row-t2 block [overflow-wrap:anywhere]">{p.has_account ? (p.name ? p.email : 'VoidBox account') : 'Invited · access starts when they sign up'}{p.until && ` · access ends ${new Date(p.until).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`}</span>
                </span>
                {removing !== p.email && <button type="button" className="vbm-btn sm" onClick={() => setRemoving(p.email)} aria-label={`Remove ${p.email}`}>Remove</button>}
              </li>
              {removing === p.email && (
                <li role="alert" className="vbm-ask mb-2">Remove {p.name?.split(' ')[0] || p.email}? They lose access to this file right away.
                  <div className="mt-2.5 flex justify-end gap-2">
                    <button type="button" className="vbm-btn sm" autoFocus onClick={() => setRemoving(null)}>Keep</button>
                    <button type="button" className="vbm-btn-del sm" onClick={() => remove(p.email)}>Remove access</button>
                  </div>
                </li>
              )}
              </Fragment>
            ))}
          </ul>

          <span className="vbm-label mt-[18px]" id="vbm-share-access">Who can open it</span>
          <div className="vbm-ga">
            <span className={'vbm-ga-ic' + (state.access === 'restricted' ? '' : ' on')}><current.icon size={17} /></span>
            <span className="flex-1 min-w-0">
              <button type="button" className="vb-hit-y vbm-ga-sel" aria-haspopup="menu" aria-expanded={menu} aria-describedby="vbm-share-access" onClick={() => setMenu((m) => !m)}>
                {current.title} <ChevronDown size={15} />
              </button>
              <span className="vbm-row-t2 block">{state.encrypted && state.access === 'link' ? 'Anyone with the link, who also needs the passphrase' : current.hint}</span>
            </span>
          </div>
          {menu && (
            <div className="vbm-menu wide" role="menu" aria-labelledby="vbm-share-access" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(false); } }}>
              {(['restricted', 'links', 'link'] as const).filter((value) => value !== 'links' || !state.encrypted).map((value) => {
                const { icon: Icon, title, hint } = ACCESS[value], on = state.access === value;
                return (
                  <button key={value} type="button" role="menuitemradio" aria-checked={on} autoFocus={on} className={on ? 'on' : ''} onClick={() => void setAccess(value)}>
                    <Icon size={16} /><span><span className="block">{title}</span><small>{hint}</small></span>{on && <Check size={16} className="ml-auto" />}
                  </button>
                );
              })}
            </div>
          )}
          {stopping && (
            <div role="alert" className="vbm-ask mt-2.5"><b>Restrict this file?</b> {stopping.length === 1 ? '1 link stops' : `${stopping.length} links stop`} working right away: {linkNames(stopping)}. People you added keep access. Change it back and the {stopping.length === 1 ? 'link works' : 'links work'} again.
              <div className="mt-2.5 flex justify-end gap-2">
                <button type="button" className="vbm-btn sm" autoFocus onClick={() => setStopping(null)}>{stopping.length === 1 ? 'Keep link on' : 'Keep links on'}</button>
                <button type="button" className="vbm-btn-del sm" onClick={restrict}>Restrict</button>
              </div>
            </div>
          )}

          {state.encrypted
            ? <FilePassphrase slug={slug} initial={!!state.has_passphrase} />
            : <ShareLinksSection slug={slug} access={state.access} links={links} setLinks={setLinks} onMade={linkMade} onCopyDefault={copy} defaultCopied={copied} />}

          {storageMode === 'secure' && (
            <p className="vbm-note mt-3.5"><ShieldCheck size={16} /><span>This drop stays in your private Telegram channel. People you share it with open it through VoidBox’s server, which reads it with your linked session.</span></p>
          )}

          <div className="mt-5 flex items-center justify-end gap-3">
            <button type="button" className="vbm-btn" onClick={close}>Done</button>
          </div>
          </>)}
        </>)}
      </ModalPanel>
    </Modal>
  );
}

// ── One dialog for the whole app: any page calls openShareDialog(file); App renders <ShareHost>. ──
type SetTarget = { folder: { id: string; name: string } } | { files: SharedFile[]; /** Picked, but encrypted or somebody else's. */ leftOut?: number };
const SHARE_SET_EVENT = 'vb-open-share-set';
/** Share a whole folder, or several files with one link. */
export const openSetShare = (what: SetTarget) => window.dispatchEvent(new CustomEvent<SetTarget>(SHARE_SET_EVENT, { detail: what }));
interface ShareTarget { slug: string; name: string; storage_mode?: 'secure' | 'standard' }
const SHARE_EVENT = 'vb-open-share';
/** Fired after a share change is saved: { slug, state }; nothing in it when the change was to a link of a folder or several files. */
export const SHARE_CHANGED_EVENT = 'vb-share-changed';

export function openShareDialog(file: ShareTarget) {
  window.dispatchEvent(new CustomEvent<ShareTarget>(SHARE_EVENT, { detail: file }));
}

export function ShareHost({ onChanged, onIncluded }: { onChanged?: (slug: string, state: ShareState) => void; /** These files are off Restricted now. */ onIncluded?: (slugs: string[]) => void }) {
  const [set, setSet] = useState<SetTarget | null>(null);
  const [target, setTarget] = useState<ShareTarget | null>(null);
  useEffect(() => {
    const open = (e: Event) => setTarget((e as CustomEvent<ShareTarget>).detail);
    const openSet = (e: Event) => setSet((e as CustomEvent<SetTarget>).detail);
    window.addEventListener(SHARE_EVENT, open); window.addEventListener(SHARE_SET_EVENT, openSet);
    return () => { window.removeEventListener(SHARE_EVENT, open); window.removeEventListener(SHARE_SET_EVENT, openSet); };
  }, []);
  // Re-rendering the whole file list for one badge is the slow part of a share change (~400 ms
  // at 4x CPU on the Library). The list is hidden behind the modal anyway, so saved changes are
  // held while the dialog is open and handed on once, as a transition, when it closes.
  const pending = useRef<{ slug: string; state: ShareState } | null>(null);
  const isOpen = useRef(false);
  isOpen.current = !!target;
  const publish = (change: { slug: string; state: ShareState }) => startTransition(() => {
    onChanged?.(change.slug, change.state);
    window.dispatchEvent(new CustomEvent(SHARE_CHANGED_EVENT, { detail: change }));
  });
  const close = () => {
    isOpen.current = false;
    setTarget(null);
    const change = pending.current;
    pending.current = null;
    if (change) publish(change);
  };
  if (set) {
    const done = { onClose: () => setSet(null), onChange: (included: string[]) => startTransition(() => { if (included.length) onIncluded?.(included); window.dispatchEvent(new CustomEvent(SHARE_CHANGED_EVENT)); }) };
    return 'folder' in set ? <FolderShareDialog key={set.folder.id} folder={set.folder} {...done} /> : <FilesShareDialog files={set.files} leftOut={set.leftOut} {...done} />;
  }
  if (!target) return null;
  return <ShareDialog key={target.slug} slug={target.slug} name={target.name} storageMode={target.storage_mode}
    onClose={close} onChange={(state) => {
      const change = { slug: target.slug, state };
      if (isOpen.current) pending.current = change; // a save that lands after closing goes out at once
      else publish(change);
    }} />;
}

/** Small pill: "Only me" / "N people" / "Link". Drops from before sharing fall back like the server does. */
export function AccessBadge({ file }: { file: { access?: ShareAccess; storage_mode?: string; shared_count?: number; shared_with_me?: boolean } }) {
  const access = file.access ?? (file.storage_mode === 'standard' ? 'link' : 'restricted');
  if (access === 'link') return <span className="vb-access link" title="Anyone with the link"><Globe size={12} />Link</span>;
  if (file.shared_with_me) return <span className="vb-access" title="Shared with you"><Users size={12} />Shared</span>;
  if (access === 'links') return <span className="vb-access link" title="Only links you made"><LinkIcon size={12} />Your links</span>;
  const n = file.shared_count ?? 0;
  return n
    ? <span className="vb-access" title={`Restricted · you and ${n} ${n === 1 ? 'person' : 'people'}`}><Users size={12} />{n} {n === 1 ? 'person' : 'people'}</span>
    : <span className="vb-access" title="Restricted · only you"><Lock size={12} />Only me</span>;
}

/** One line saying who can open a drop (preview page, media Sharing tab). */
export function AccessLine({ access, sharedCount, role }: { access: ShareAccess; sharedCount: number; role?: 'owner' | 'viewer' }) {
  const cls = 'flex items-center gap-2 text-[13.5px] text-black/60 dark:text-white/60';
  if (access === 'link') return <p className={cls}><Globe size={15} className="flex-none" />Anyone with the link can view and download</p>;
  if (role !== 'owner') return <p className={cls}><Users size={15} className="flex-none" />Shared with you · only people the owner added can open it</p>;
  if (access === 'links') return <p className={cls}><LinkIcon size={15} className="flex-none" />Only links you made · you{sharedCount ? `, ${sharedCount} ${sharedCount === 1 ? 'person' : 'people'}` : ''} and anyone with one of them</p>;
  return sharedCount
    ? <p className={cls}><Users size={15} className="flex-none" />Restricted · you and {sharedCount} {sharedCount === 1 ? 'person' : 'people'}</p>
    : <p className={cls}><Lock size={15} className="flex-none" />Restricted · only you can open it in VoidBox</p>;
}
