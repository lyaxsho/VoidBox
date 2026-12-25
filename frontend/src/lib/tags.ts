/** The tags somebody already uses, for "Add tag". */
import type { FileItem } from '../types';

export interface KnownTag { tag: string; files: number }
/** `plain`: only from files that aren't encrypted. A tag that lives in encrypted folders alone is never offered for a file the server can read. */
export function knownTags(files: Pick<FileItem, 'tags' | 'encrypted'>[], plain: boolean): KnownTag[] {
  const n = new Map<string, number>();
  for (const f of files) if (!plain || !f.encrypted) for (const t of new Set(f.tags ?? [])) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].map(([tag, count]) => ({ tag, files: count })).sort((a, b) => b.files - a.files || a.tag.localeCompare(b.tag));
}
/** What to offer for what was typed: tags that start with it, then those that hold it. `make`: the new tag it would be, unless there is one already. */
export function suggestTags(known: KnownTag[], have: string[], typed: string, most = 5): { list: KnownTag[]; make: string } {
  const q = typed.replace(/\s+/g, ' ').trim(), low = q.toLowerCase(), mine = new Set(have.map((t) => t.toLowerCase()));
  const open = known.filter((k) => !mine.has(k.tag.toLowerCase()) && k.tag.toLowerCase().includes(low));
  const list = [...open.filter((k) => k.tag.toLowerCase().startsWith(low)), ...open.filter((k) => !k.tag.toLowerCase().startsWith(low))].slice(0, most);
  return { list, make: q && !mine.has(low) && !known.some((k) => k.tag.toLowerCase() === low) ? q : '' };
}
