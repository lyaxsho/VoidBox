import { pieces } from '../lib/search';
import type { FileItem } from '../types';
import { Globe, FolderOpen, Lock } from './icons';
import MiddleName from './MiddleName';

/** Text with every match marked. */
export default function Matches({ text, query }: { text: string; query: string }) {
  return <>{pieces(text, query).map((part, i) => (i % 2 ? <mark key={i} className="vb-match">{part}</mark> : part))}</>;
}

/** A name on one line: with its matches marked, or shortened in the middle when something else about it matched. */
export function FoundName({ name, query, title }: { name: string; query?: string; /** A note's title, cut at its end. */ title?: boolean }) {
  const q = query?.trim().toLowerCase();
  return q && name.toLowerCase().includes(q)
    ? <span dir="auto" title={name} className="block truncate"><Matches text={name} query={query!} /></span>
    : <MiddleName name={name} title={title} />;
}

/** Where a found drop is, and how it is stored: "Goa trip · Secure". `short`: the storage as an icon only. */
export function FoundIn({ file, folder, path, query, short }: { file: FileItem; folder?: string; path?: string; query: string; short?: boolean }) {
  const secure = file.storage_mode === 'secure', Icon = secure ? Lock : Globe, stored = secure ? 'Secure' : 'Standard';
  return (
    <span className="flex min-w-0 items-center gap-[5px] whitespace-nowrap">
      <FolderOpen size={13} aria-hidden="true" className="flex-none" />
      <span className="min-w-0 truncate" title={path ?? 'My Drops'}>{folder ? <Matches text={folder} query={query} /> : 'My Drops'}</span>
      <span aria-hidden="true" className="opacity-60">·</span>
      <Icon size={13} className="flex-none" aria-hidden={short ? undefined : true} aria-label={short ? stored : undefined} />{!short && stored}
    </span>
  );
}
