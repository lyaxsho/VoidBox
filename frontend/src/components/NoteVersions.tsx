import { useEffect, useState } from 'react';
import { Eye, RefreshCw } from './icons';
import { useToast } from './Toast';
import { dayTime } from '../lib/dates';
import { plural } from '../lib/plural';
import { listVersions, readVersion, type Version } from '../lib/notes';
import type { NoteParts } from '../lib/noteText';
import { formatSize } from './DropsList';

/** What each save replaced, for its owner: Details → Versions. Nothing until the note was edited once. */
export default function NoteVersions({ slug, rev, encrypted, shown, onView }: { slug: string; rev: number; encrypted: boolean; shown: number | null; onView: (v: { rev: number; at: string; parts: NoteParts }) => void }) {
  const toast = useToast();
  const [list, setList] = useState<Version[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [opening, setOpening] = useState<number | null>(null);
  useEffect(() => {
    if (!rev) return;
    let live = true;
    setFailed(false);
    listVersions(slug).then((v) => { if (live) setList(v); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [slug, rev, again]);
  if (!rev) return null;
  const view = async (v: Version) => {
    setOpening(v.rev);
    try { onView({ rev: v.rev, at: v.saved_at, parts: await readVersion(slug, v, encrypted) }); } catch (err) { toast.error((err as Error).message || 'Couldn’t open this version.'); } finally { setOpening(null); }
  };
  return (
    <div className="min-w-0">
      <strong className="font-medium text-[16px]">Versions</strong>
      <p className="vv-sub !whitespace-normal mt-1 mb-3">Kept for 30 days. Only you see them.</p>
      {failed && !list ? <button type="button" className="vv-btn line" onClick={() => setAgain((n) => n + 1)}><RefreshCw size={16} />Couldn’t load them. Try again</button> : (
        <ul className="vv-ver" aria-busy={!list}>
          {(list ?? [{ rev, saved_at: '', size: 0, words: null }] as Version[]).map((v) => (
            <li key={v.rev} className="v">
              {v.saved_at ? <span>{dayTime(v.saved_at)}<small>{v.rev === 0 && 'First version, '}{v.words === null ? formatSize(v.size) : plural(v.words, 'word')}</small></span>
                : <span className="animate-pulse"><i className="block h-3.5 w-32 rounded bg-black/10 dark:bg-white/10" /><i className="mt-2 block h-3 w-20 rounded bg-black/[0.07] dark:bg-white/[0.07]" /></span>}
              {v.current ? <span className="vv-now !flex-none">Now</span> : v.saved_at && (
                <button type="button" className="vv-btn line" aria-pressed={shown === v.rev} disabled={opening !== null} aria-label={`View the version from ${dayTime(v.saved_at)}`} onClick={() => void view(v)}><Eye size={17} />{opening === v.rev ? 'Opening…' : 'View'}</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
