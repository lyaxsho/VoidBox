import { useEffect, useRef, useState, type ReactNode } from 'react';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import { Check, Copy, File, Film, Image, Info, Lock, Plus } from './icons';
import { LinkForm, LinkRow, copyText } from './ShareLinks';
import { checkFilesLink, createFilesLink, createFolderLink, editLink, includeInFolderLinks, linkUrl, listFolderLinks, revokeLink, type NewLinkInput, type SetSummary, type ShareLink } from '../lib/api';
import { refreshFolders } from '../lib/folders';
import { fullDate } from '../lib/dates';
import { formatSize } from './DropsList';
import { useToast } from './Toast';

export interface SharedFile { slug: string; name: string; size?: number; mimetype?: string }
interface Common { onClose: () => void; /** A link changed; these files are off Restricted now. */ onChange: (included: string[]) => void }

const nFiles = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
export const FileIcon = ({ type = '', size = 15 }: { type?: string; size?: number }) => (type.startsWith('image/') ? <Image size={size} /> : type.startsWith('video/') ? <Film size={size} /> : <File size={size} />);

function Shell({ label, title, sub, onClose, children }: { label: string; title: ReactNode; sub?: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal label={label} onClose={onClose} className="vbm-dialog vbm-share-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <h2 className="vbm-h pr-10 flex min-w-0">{title}</h2>
        {sub && <p className="vbm-sub mt-1">{sub}</p>}
        {children}
      </ModalPanel>
    </Modal>
  );
}

/** Restricted files are asked about: in, or out. Nothing changes until the link is made. */
function RestrictedChoice({ s, include, setInclude, folder }: { s: SetSummary; include: boolean; setInclude: (v: boolean) => void; folder?: boolean }) {
  const n = s.restricted.length, one = n === 1, it = one ? 'it' : 'them', all = !folder && n === s.files;
  if (!n) return null;
  const option = (on: boolean, title: string, hint: string) => (
    <label className="vbl-check !items-start py-[7px]"><input type="radio" name="vbl-restricted" className="mt-[3px]" checked={include === on} onChange={() => setInclude(on)} /><span><span className="block font-medium">{title}</span><span className="vbm-row-t2">{hint}</span></span></label>
  );
  return (
    <fieldset className="vbm-ask soft mt-[18px]">
      <legend className="contents"><b className="[overflow-wrap:anywhere]">{!folder && one ? `“${s.restricted[0].name}” is Restricted.` : `${n} of these ${nFiles(s.files)} ${one ? 'is' : 'are'} Restricted.`}</b></legend>
      <div className="mt-1">
        {option(true, `Include ${it}`, `${one ? 'It changes' : 'They change'} to “Only links you made”${folder ? ', so this link can open ' + it : ''}${s.waiting ? `. ${s.waiting === 1 ? 'A link' : `${s.waiting} links`} made earlier for ${it} ${s.waiting === 1 ? 'works' : 'work'} again too` : ''}`)}
        {!all && option(false, `Leave ${it} out`, `${one ? 'It stays' : 'They stay'} Restricted${folder ? `, and people with the link don’t see ${it}` : ''}`)}
      </div>
    </fieldset>
  );
}
const Note = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => <p className="vbm-note mt-3.5">{icon}<span>{children}</span></p>;
const Sealed = ({ n }: { n: number }) => (n ? <Note icon={<Lock size={16} />}>{n === 1 ? '1 encrypted file is' : `${n} encrypted files are`} left out: only your passphrase opens {n === 1 ? 'it' : 'them'}.</Note> : null);

/** The address with Copy, and who it opens for. */
function Address({ link }: { link: ShareLink }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const url = linkUrl(link.token);
  const copy = async () => { if (!await copyText(url)) return; setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), 1600); };
  return (<>
    <span className="vbm-label mt-[18px]" id="vbl-set-link">Link</span>
    <div className="vbl-copy">
      <span className="vbl-url" title={url}>{url.replace(/^https?:\/\//, '')}</span>
      <button type="button" className="vbm-btn vbl-go main" aria-describedby="vbl-set-link" onClick={() => void copy()}>{copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy'}</button>
    </div>
    <p className="vbm-row-t2 mt-1.5">Opens for anyone who has it{link.has_password && ' and its password'}{link.expires_at && ` · ends ${fullDate(link.expires_at)}`}</p>
  </>);
}

/** Share a whole folder (docs/phase4b-mockups): the first link is the dialog's only question; after that, its links. */
export function FolderShareDialog({ folder, onClose, onChange }: Common & { folder: { id: string; name: string } }) {
  const toast = useToast();
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [s, setS] = useState<SetSummary | null>(null);
  const [error, setError] = useState('');
  /** null: the list. 'first': no link works yet. Or 'new', or the id of the link being edited. */
  const [mode, setMode] = useState<string | null>(null);
  const [include, setInclude] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    listFolderLinks(folder.id).then((r) => {
      if (!live) return;
      const kept = r.links.filter((l) => l.state !== 'revoked');
      setLinks(kept); setS(r.summary); if (!kept.some((l) => l.state === 'active')) setMode('first');
    }, (e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [folder.id]);

  const put = (l: ShareLink) => setLinks((cur) => (cur?.some((x) => x.id === l.id) ? cur.map((x) => (x.id === l.id ? l : x)) : [l, ...(cur ?? [])]));
  const changed = (included: string[] = []) => { void refreshFolders().catch(() => {}); onChange(included); };
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); } catch (e) { toast.error(e instanceof Error ? e.message : 'Something went wrong. Try again.'); } finally { setBusy(false); } };
  const create = (body: NewLinkInput) => run(async () => {
    const slugs = mode === 'first' && include ? s!.restricted.map((f) => f.slug) : [];
    const { summary, ...link } = await createFolderLink(folder.id, { ...body, ...(slugs.length && { include: slugs }) });
    put(link); setS(summary); setMode(null); changed(slugs);
    toast.success(await copyText(linkUrl(link.token)) ? 'Link created and copied.' : 'Link created.');
  });
  const save = (id: string, body: NewLinkInput) => run(async () => { put(await editLink(id, body)); setMode(null); changed(); toast.success('Link saved.'); });
  const revoke = (l: ShareLink) => run(async () => { put(await revokeLink(l.id)); changed(); toast.success('Link revoked. People using it now see “This link was turned off”.'); });
  const undo = (l: ShareLink) => run(async () => { put(await editLink(l.id, { revoked: false })); changed(); });
  const includeAll = () => run(async () => {
    const slugs = s!.restricted.map((f) => f.slug);
    setS(await includeInFolderLinks(folder.id, slugs)); changed(slugs);
  });

  const title = <><span className="shrink-0 whitespace-pre">Share “</span><span className="truncate" title={folder.name}>{folder.name}</span>”</>;
  const out = s?.restricted ?? [], first = mode === 'first', newest = links?.find((l) => l.state === 'active');
  const deep = s && s.deeper.files > 0 ? `, ${s.deeper.files} of them in ${s.deeper.folders === 1 ? `“${s.deeper.name}”` : `${s.deeper.folders} folders`}` : '';
  const sub = s ? `${nFiles(s.files)}${first ? deep : out.length ? `, ${s.files - out.length} of them in these links` : ''} · ${formatSize(s.bytes)}` : undefined;
  const invited = out.some((f) => f.people > 0);
  return (
    <Shell label={`Share ${folder.name}`} title={title} sub={sub} onClose={onClose}>
      {error ? <div className="mt-5"><FieldError>{error}</FieldError></div> : !s || !links ? <p role="status" className="vbm-sub mt-6">Loading sharing…</p>
        : first ? (
          <LinkForm first busy={busy} submitLabel="Create link" placeholder="e.g. Family" hint={`Only you see this name. People see “${folder.name}”.`} onSubmit={(b) => void create(b)} onCancel={onClose}>
            <RestrictedChoice folder s={s} include={include} setInclude={setInclude} />
            <Sealed n={s.sealed} />
            <Note icon={<Info size={16} />}>Files you add to this folder later show up too, unless they’re Restricted.</Note>
          </LinkForm>
        ) : (<>
          {newest && <Address key={newest.id} link={newest} />}
          <div className="mt-[14px] flex min-h-10 items-center justify-between">
            <span className="vbm-label !mb-0">Share links</span>
            {mode !== 'new' && <button type="button" className="vbm-btn sm inline-flex items-center gap-1.5" onClick={() => setMode('new')}><Plus size={14} />New link</button>}
          </div>
          {mode === 'new' && <LinkForm busy={busy} submitLabel="Create link" placeholder="e.g. Family" onSubmit={(b) => void create(b)} onCancel={() => setMode(null)} />}
          <ul className="vbl-list">
            {links.map((l) => (mode === l.id
              ? <li key={l.id}><LinkForm initial={l} busy={busy} submitLabel="Save" placeholder="e.g. Family" onSubmit={(b) => void save(l.id, b)} onCancel={() => setMode(null)} /></li>
              : <LinkRow key={l.id} menu link={l} onEdit={() => setMode(l.id)} onRevoke={() => void revoke(l)} onUndo={() => void undo(l)} />))}
          </ul>
          {out.length > 0 && (
            <div className="vbm-ask soft mt-3.5 [overflow-wrap:anywhere]"><b>{out.length === 1 ? '1 file isn’t' : `${out.length} files aren’t`} in these links.</b> {out.length === 1 ? `“${out[0].name}” is` : 'They’re'} Restricted, so only you{invited && ' and people you added'} can open {out.length === 1 ? 'it' : 'them'}.
              <div className="mt-2.5 flex justify-end"><button type="button" className="vbm-btn sm" disabled={busy} onClick={() => void includeAll()}>Include {out.length === 1 ? 'it' : 'them'}</button></div>
            </div>
          )}
          <Sealed n={s.sealed} />
          <div className="mt-5 flex items-center justify-end gap-3"><button type="button" className="vbm-btn" onClick={onClose}>Done</button></div>
        </>)}
    </Shell>
  );
}

/** One link for several picked files. They are fixed once the link is made. */
export function FilesShareDialog({ files, leftOut = 0, onClose, onChange }: Common & { files: SharedFile[]; leftOut?: number }) {
  const toast = useToast();
  const [s, setS] = useState<SetSummary | null>(null);
  const [error, setError] = useState('');
  const [include, setInclude] = useState(true);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<ShareLink | null>(null);
  useEffect(() => {
    let live = true;
    checkFilesLink(files.map((f) => f.slug)).then((r) => { if (live) setS(r); }, (e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [files]);
  const shut = new Set(s?.restricted.map((f) => f.slug)), going = include ? files : files.filter((f) => !shut.has(f.slug));
  const shown = link ? going : files, bytes = shown.reduce((n, f) => n + (f.size || 0), 0);
  const create = async (body: NewLinkInput) => {
    setBusy(true);
    try {
      const slugs = include ? [...shut] : [];
      const made = await createFilesLink(files.map((f) => f.slug), { ...body, ...(slugs.length && { include: slugs }) });
      setLink(made); onChange(slugs);
      toast.success(await copyText(linkUrl(made.token)) ? 'Link created and copied.' : 'Link created.');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not create the link.'); } finally { setBusy(false); }
  };
  const title = `Share ${nFiles(shown.length)}`;
  return (
    <Shell label={title} title={title} sub={`${shown.length === 1 ? 'One link for it' : 'One link for all of them'} · ${formatSize(bytes)}`} onClose={onClose}>
      <ul className="vbl-list !mt-3.5 max-h-[212px] overflow-y-auto" tabIndex={shown.length > 4 ? 0 : undefined} aria-label="Files in this link">
        {shown.map((f) => (
          <li key={f.slug} className="vbl-row !py-1.5 shrink-0"><span className="vbl-ic"><FileIcon type={f.mimetype} /></span><span className="vbm-row-t min-w-0"><span className="vbm-row-t1 truncate" title={f.name}>{f.name}</span></span><span className="vbm-row-t2 shrink-0 pr-1">{formatSize(f.size ?? 0)}</span></li>
        ))}
      </ul>
      {error ? <div className="mt-5"><FieldError>{error}</FieldError></div> : !s ? <p role="status" className="vbm-sub mt-6">Checking these files…</p> : link ? (<>
        <Address link={link} />
        <Note icon={<Info size={16} />}>This link stays with these files. Change or revoke it on the Links page.</Note>
        <div className="mt-5 flex items-center justify-end gap-3"><button type="button" className="vbm-btn" onClick={onClose}>Done</button></div>
      </>) : (
        <LinkForm first busy={busy} submitLabel="Create link" title={nFiles(files.length)} placeholder="" hint="People who open the link see this title." onSubmit={(b) => void create(b)} onCancel={onClose}>
          <RestrictedChoice s={s} include={include} setInclude={setInclude} />
          {leftOut > 0 && <Note icon={<Lock size={16} />}>{leftOut === 1 ? '1 more file you picked is' : `${leftOut} more files you picked are`} left out: encrypted files and files from other people can’t be in your link.</Note>}
        </LinkForm>
      )}
    </Shell>
  );
}
