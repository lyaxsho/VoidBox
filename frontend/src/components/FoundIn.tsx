import type { FileItem } from '../types';
import { matchAcross, nameParts } from '../lib/fileName';
import { Globe, FolderOpen, Lock } from './icons';
import MiddleName from './MiddleName';
import { Marked } from './NoteSnippet';

/** A name on one line, shortened in the middle, with its matches marked. */
export function FoundName({ name, query, title }: { name: string; query?: string; /** A note's title, cut at its end. */ title?: boolean }) {
  const q = query?.trim().toLowerCase();
  if (!q || !name.toLowerCase().includes(q)) return <MiddleName name={name} title={title} />;
  const [start, end] = title ? [name, ''] : nameParts(name), cut = start.length;
  if (!end) return <span dir="auto" title={name} className="block truncate"><Marked text={name} find={query} /></span>;
  // A match may lie across the two parts: then each part marks its half.
  const across = matchAcross(name, cut, q), [from, to] = across ?? [cut, cut];
  return (
    <span dir="auto" title={name} className="vb-mid">
      <span><Marked text={name.slice(0, from)} find={query} />{across && <mark className="vb-match">{name.slice(from, cut)}</mark>}</span>
      <span>{across && <mark className="vb-match">{name.slice(cut, to)}</mark>}<Marked text={name.slice(to)} find={query} /></span>
    </span>
  );
}

/** Where a found drop is, and how it is stored: "Goa trip · Secure". `short`: the storage as an icon only. */
export function FoundIn({ file, folder, path, query, short }: { file: FileItem; folder?: string; path?: string; query: string; short?: boolean }) {
  const secure = file.storage_mode === 'secure', Icon = secure ? Lock : Globe, stored = secure ? 'Secure' : 'Standard';
  return (
    <span className="flex min-w-0 items-center gap-[5px] whitespace-nowrap">
      <FolderOpen size={13} aria-hidden="true" className="flex-none" />
      <span className="min-w-0 truncate" title={path ?? 'My Drops'}>{folder ? <Marked text={folder} find={query} /> : 'My Drops'}</span>
      <span aria-hidden="true" className="opacity-60">·</span>
      <Icon size={13} className="flex-none" aria-hidden={short ? undefined : true} aria-label={short ? stored : undefined} />{!short && stored}
    </span>
  );
}
