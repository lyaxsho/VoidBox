import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, FolderOpen } from './icons';
import SharedBy from './SharedBy';
import { FileIcon } from './SetShareDialog';
import { formatSize } from './DropsList';
import { checkPublicZip, publicLinkDownloadUrl, publicSetUrl, type SharedSet as Shared } from '../lib/api';

const nFiles = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
const ext = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toUpperCase() ?? '';
const about = (f: { name: string; size: number }) => [formatSize(f.size), ext(f.name)].filter(Boolean).join(' · ');

function Thumb({ src, type }: { src?: string; type: string }) {
  const [failed, setFailed] = useState(false);
  return <span className="vbl-ic !size-11 !rounded-xl overflow-hidden">{src && !failed ? <img src={src} alt="" loading="lazy" className="size-full object-cover" onError={() => setFailed(true)} /> : <FileIcon type={type} size={18} />}</span>;
}

/** What a receiver sees of a folder or several files (docs/phase4b-mockups §4). Where they are is in the address, so Back works. */
export default function SharedSet({ token, info, grant, line }: { token: string; info: Shared; grant: string | null; line: string }) {
  const [at, setAt] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /** The file whose preview would not load: its icon is shown. */
  const [broken, setBroken] = useState('');
  const top = useRef<HTMLHeadingElement>(null);
  const { byId, inside, total } = useMemo(() => {
    const byId = new Map(info.folders.map((f) => [f.id, f]));
    const total = new Map<string | null, { n: number; bytes: number }>();
    for (const f of info.files) for (let id: string | null | undefined = f.folder, d = 0; id !== undefined && d < 256; id = id === null ? undefined : byId.get(id)?.parent ?? null, d++) {
      const t = total.get(id) ?? { n: 0, bytes: 0 }; total.set(id, { n: t.n + 1, bytes: t.bytes + f.size });
    }
    return { byId, total, inside: (id: string | null) => ({ folders: info.folders.filter((f) => f.parent === id), files: info.files.filter((f) => f.folder === id) }) };
  }, [info]);
  const file = info.files.find((f) => f.id === at.get('file'));
  const folder = byId.get((file ? file.folder : at.get('folder')) ?? '') ?? null;
  const here = inside(folder?.id ?? null), sum = total.get(folder?.id ?? null) ?? { n: 0, bytes: 0 };
  const path = []; for (let f = folder; f && path.length < 256; f = (f.parent && byId.get(f.parent)) || null) path.unshift(f);
  const go = (to: { folder?: string | null; file?: string }, replace = false) => { setErr(''); setAt(to.file ? { file: to.file } : to.folder ? { folder: to.folder } : {}, { replace }); };
  // The list is replaced under the reader: start at its top, and say where they are.
  const key = file?.id ?? folder?.id ?? '', was = useRef(key);
  useEffect(() => { if (was.current === key) return; was.current = key; window.scrollTo(0, 0); top.current?.focus({ preventScroll: true }); }, [key]);

  const zip = async () => {
    setBusy(true); setErr('');
    try { window.location.assign(await checkPublicZip(token, { grant, folder: folder?.id })); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not start the download.'); } finally { setBusy(false); }
  };
  const footer = <p className="vbm-row-t2 mt-5 text-center">Shared with VoidBox. <Link to="/" className="underline">What’s this?</Link></p>;

  if (file) {
    const i = here.files.indexOf(file), src = publicLinkDownloadUrl(token, { grant, preview: true, file: file.id }), type = file.mimetype, media = broken === file.id ? '' : type, failed = () => setBroken(file.id);
    const step = (n: number, label: string, Icon: typeof ChevronLeft) => (
      <button type="button" className="vbm-btn sm !size-10 !p-0 grid place-items-center disabled:opacity-40" aria-label={label} disabled={!here.files[i + n]} onClick={() => go({ file: here.files[i + n].id }, true)}><Icon size={17} /></button>
    );
    return (<>
      <div className="mb-4 flex min-w-0 items-center gap-2">
        <button type="button" className="vbm-btn sm !h-10 inline-flex min-w-0 items-center gap-1.5" aria-label={`Back to ${folder?.name ?? info.title}`} onClick={() => go({ folder: folder?.id })}><ChevronLeft size={15} className="shrink-0" /><span className="truncate">{folder?.name ?? info.title}</span></button>
        <span className="vbm-row-t2 ml-auto mr-1 shrink-0" role="status">{i + 1} of {here.files.length}</span>
        {step(-1, 'Previous file', ChevronLeft)}{step(1, 'Next file', ChevronRight)}
      </div>
      {media.startsWith('image/') ? <img key={file.id} src={src} alt="" onError={failed} className="mb-5 max-h-[60vh] w-full rounded-2xl bg-black/[0.03] object-contain dark:bg-white/5" />
        : media.startsWith('video/') ? <video key={file.id} src={src} onError={failed} controls playsInline className="mb-5 max-h-[60vh] w-full rounded-2xl bg-black" />
        : media.startsWith('audio/') ? <audio key={file.id} src={src} onError={failed} controls className="mb-5 w-full" />
        : <div className="mb-5 grid h-[160px] w-full place-items-center rounded-2xl bg-black/[0.03] text-black/40 dark:bg-white/5 dark:text-white/45"><FileIcon type={type} size={44} /></div>}
      <div className="flex flex-wrap items-center gap-3.5">
        <div className="min-w-0 flex-[1_1_200px]"><h1 ref={top} tabIndex={-1} className="font-serif text-[28px] leading-tight truncate outline-none" title={file.name}>{file.name}</h1><p className="vbm-sub mt-1">{about(file)}</p></div>
        <a href={publicLinkDownloadUrl(token, { grant, file: file.id })} className="vbm-btn vbl-go main max-sm:w-full"><Download size={16} />Download</a>
      </div>
      {footer}
    </>);
  }
  return (<>
    <SharedBy name={info.shared_by} line={line} />
    <div className="mt-[22px] flex flex-wrap items-end gap-3.5">
      <div className="min-w-0 flex-[1_1_220px]">
        {path.length > 0 && (
          <nav aria-label="Folders" className="vbm-row-t2 !text-[13px] [overflow-wrap:anywhere]">
            <button type="button" className="vb-hit-y underline" onClick={() => go({})}>{info.title}</button>
            {path.map((f, i) => <span key={f.id}> / {i < path.length - 1 ? <button type="button" className="vb-hit-y underline" onClick={() => go({ folder: f.id })}>{f.name}</button> : f.name}</span>)}
          </nav>
        )}
        <h1 ref={top} tabIndex={-1} className="font-serif leading-tight truncate outline-none" style={{ fontSize: 34 }} title={folder?.name ?? info.title}>{folder?.name ?? info.title}</h1>
        <p className="vbm-sub mt-1">{nFiles(sum.n)} · {formatSize(sum.bytes)}</p>
      </div>
      {sum.n > 0 && <button type="button" className="vbm-btn vbl-go main max-sm:w-full" disabled={busy} onClick={() => void zip()}><Download size={16} />{busy ? 'Preparing…' : folder ? 'Download folder' : 'Download all'}</button>}
    </div>
    {err && <p role="alert" className="mt-3 text-[13px] text-[var(--vbm-danger)]">{err}</p>}
    <ul className="vbl-list !mt-4">
      {here.folders.map((f) => (
        <li key={f.id} className="vbl-row !p-0"><button type="button" className="flex min-w-0 flex-1 items-center gap-3.5 py-[9px] text-left" onClick={() => go({ folder: f.id })}>
          <span className="vbl-ic !size-11 !rounded-xl"><FolderOpen size={18} /></span>
          <span className="vbm-row-t min-w-0"><span className="vbm-row-t1 truncate !text-[14.5px]" title={f.name}>{f.name}</span><span className="vbm-row-t2 block">{nFiles(total.get(f.id)?.n ?? 0)} · {formatSize(total.get(f.id)?.bytes ?? 0)}</span></span>
          <span className="vbl-more" aria-hidden="true"><ChevronRight size={18} /></span>
        </button></li>
      ))}
      {here.files.map((f) => (
        <li key={f.id} className="vbl-row !p-0">
          <button type="button" className="flex min-w-0 flex-1 items-center gap-3.5 py-[9px] text-left" onClick={() => go({ file: f.id })}>
            <Thumb type={f.mimetype} src={f.has_thumbnail ? publicSetUrl(token, 'thumb', { grant, file: f.id }) : undefined} />
            <span className="vbm-row-t min-w-0"><span className="vbm-row-t1 truncate !text-[14.5px]" title={f.name}>{f.name}</span><span className="vbm-row-t2 block">{about(f)}</span></span>
          </button>
          <a href={publicLinkDownloadUrl(token, { grant, file: f.id })} className="vbl-more" aria-label={`Download ${f.name}`}><Download size={18} /></a>
        </li>
      ))}
      {!here.folders.length && !here.files.length && <li className="vbl-none">Nothing here yet. Files the owner adds show up on this page.</li>}
    </ul>
    {footer}
  </>);
}
