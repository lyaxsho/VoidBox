import { useEffect, useState } from 'react';
import FileView from './FileView';
import { FileIcon } from './SetShareDialog';
import { publicLinkDownloadUrl, publicPeek, publicSetUrl } from '../lib/api';

/** What a receiver sees of one file. On a link with a download limit only the start, for free: a full preview would be the file itself. */
export default function SharedPreview({ token, grant, id, file, limited, closed }: {
  token: string; grant: string | null; /** Its id in a link to several files. */ id?: string; file: { name: string; size: number; mimetype?: string }; limited: boolean; /** No downloads left: nothing is shown. */ closed: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const type = file.mimetype ?? '', picture = /^(image|video)\//.test(type);
  useEffect(() => {
    if (!limited || closed || picture) return;
    let live = true;
    publicPeek(token, { grant, file: id }).then((t) => { if (live) setText(t); }, () => {});
    return () => { live = false; };
  }, [token, grant, id, limited, closed, picture]);
  const icon = <div className="grid h-[160px] w-full place-items-center rounded-2xl bg-black/[0.03] text-black/40 dark:bg-white/5 dark:text-white/45"><FileIcon type={type} size={44} /></div>;
  if (closed) return id ? <div className="mb-5">{icon}</div> : null;
  if (!limited) return <div className="mb-5 [&>.mb-6]:mb-0">{failed ? icon : <FileView url={publicLinkDownloadUrl(token, { grant, preview: true, file: id })} file={file} theme={document.documentElement.classList.contains('dark') ? 'dark' : 'light'} onFail={() => setFailed(true)} />}</div>;
  if (picture ? failed : !text) return <div className="mb-5">{icon}</div>;
  return (
    <figure className="mb-5 overflow-hidden rounded-2xl border border-black/10 dark:border-white/10">
      {picture ? <img src={publicSetUrl(token, 'thumb', { grant, file: id })} alt="" onError={() => setFailed(true)} className="max-h-[40vh] w-full bg-black/[0.03] object-contain dark:bg-white/5" />
        : <pre className="m-0 max-h-[190px] overflow-hidden whitespace-pre-wrap px-5 pt-4 font-mono text-[13px] leading-relaxed [mask-image:linear-gradient(#000_45%,transparent)] [overflow-wrap:anywhere]">{text}</pre>}
      <figcaption className="vbm-sub border-t border-black/10 px-5 py-3 dark:border-white/10">{picture ? 'This is a small version.' : 'Only the start is shown.'} Looking doesn’t use a download.</figcaption>
    </figure>
  );
}

export type Say = { title: string; text: string; again?: () => void };
/** A message on a link's page: what happened and what to do now. */
export function LinkNote({ say }: { say: Say }) {
  return (
    <div role="status" className="mt-[18px] flex flex-wrap items-center gap-x-3.5 gap-y-2.5 rounded-2xl border border-black/10 bg-[rgba(111,100,214,.09)] px-4 py-3.5 text-[14.5px] leading-normal dark:border-white/[0.11] dark:bg-[rgba(207,201,255,.09)]">
      <span className="min-w-0 flex-[1_1_220px]"><b className="block font-semibold">{say.title}</b>{say.text}</span>
      {say.again && <button type="button" className="vbm-btn !h-[45px]" onClick={say.again}>Try again</button>}
    </div>
  );
}
