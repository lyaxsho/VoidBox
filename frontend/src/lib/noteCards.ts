/**
 * The start of a note for its card and row, and the search inside notes. The list brings both for the
 * account's own plain notes. An encrypted note is opened on this device, only while the encrypted folders
 * are unlocked, and what was read is kept in memory only: locking and signing out drop it.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { FileItem } from '../types';
import { onLeaveAccount, sameAccount } from './account';
import { matchIn, parseNote, snippetOf, wordCount } from './noteText';
import { searchNotes } from './notes';
import { getCachedNoteContent } from './previewCache';
import { entries, getVault, subscribeVault, useVault } from './vault';

export type NoteStart = NonNullable<FileItem['note']>;
interface Held { rev: number; card: NoteStart | null; text: string; secret: boolean }

const held = new Map<string, Held>(), asked = new Map<string, Promise<void>>(), listeners = new Set<() => void>();
let version = 0;
const tell = () => { version++; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const drop = (all: boolean) => {
  let any = false;
  for (const [slug, h] of held) if (all || h.secret) any = held.delete(slug);
  if (any) tell();
};
subscribeVault(() => { if (getVault().status !== 'open') drop(false); });
onLeaveAccount(() => drop(true));

const slugOf = (f: FileItem) => f.slug || f.id;
/** Bigger ones would hold up the whole list for a few lines of text. */
const MOST = 1024 * 1024, AT_ONCE = 3;
let busy = 0;
const waiting: (() => void)[] = [];

/** Reads one note, a few at a time. Resolves when it is in `held`, or can't be, also for who asks while it is being read. */
function read(file: FileItem): Promise<void> {
  const slug = slugOf(file), rev = file.note_rev ?? 0, id = `${slug}@${rev}`;
  if (held.get(slug)?.rev === rev) return Promise.resolve();
  let job = asked.get(id);
  if (!job) asked.set(id, job = readNow(file, slug, rev).finally(() => { asked.delete(id); tell(); }));
  return job;
}
async function readNow(file: FileItem, slug: string, rev: number): Promise<void> {
  const secret = !!file.encrypted, same = sameAccount();
  if (busy >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  busy++;
  try {
    if (secret && !entries.has(slug)) return;
    const text = await getCachedNoteContent(slug, rev, secret);
    if (!same() || (secret && !entries.has(slug))) return; // locked or signed out while it was read
    const { title, body } = parseNote(file.name, text);
    held.set(slug, { rev, secret, card: { title, snippet: snippetOf(body), words: wordCount(body) }, text: secret ? `${title}\n${body}` : '' });
  } catch {
    if (same() && (!secret || entries.has(slug))) held.set(slug, { rev, secret, card: null, text: '' });
  } finally {
    busy--; waiting.shift()?.();
  }
}

/** A note's title and first lines. Undefined: not here yet; null: can't be read. `near`: it is on screen or almost. */
export function useNote(file: FileItem, near = true): NoteStart | null | undefined {
  useSyncExternalStore(subscribe, () => version, () => 0);
  const slug = slugOf(file), rev = file.note_rev ?? 0, h = held.get(slug), have = h?.rev === rev ? h.card : undefined;
  const wanted = file.type === 'note' && !file.note && have === undefined && near && (file.size ?? 0) <= MOST && !file.tg_missing;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (wanted) void read(file); }, [wanted, slug, rev, version]);
  return file.type !== 'note' ? undefined : file.note ?? have;
}

export interface NoteHits { /** The words around the match, by slug. */ found: Map<string, string>; busy: boolean; failed: boolean }
const NONE: NoteHits = { found: new Map(), busy: false, failed: false };
/** The notes among `files` (the account's own, without what is locked) that hold `q` in their text. */
export function useNoteHits(files: FileItem[], q: string): NoteHits {
  const { status } = useVault();
  const [hits, setHits] = useState<NoteHits & { q: string }>({ ...NONE, q: '' });
  const find = q.trim().length >= 2 ? q.trim() : '';
  useEffect(() => {
    if (!find) { setHits((h) => (h.q ? { ...NONE, q: '' } : h)); return; }
    const stop = new AbortController();
    const notes = files.filter((f) => f.type === 'note' && !f.shared_with_me), secret = notes.filter((f) => f.encrypted);
    const id = setTimeout(() => {
      const plain = notes.length > secret.length ? searchNotes(find, stop.signal).then((rows) => rows.map((r) => [r.slug, r.match ?? ''] as const)) : Promise.resolve([]);
      const own = Promise.all(secret.map(read)).then(() => secret.flatMap((f) => {
        const h = held.get(slugOf(f)), match = h?.text ? matchIn(h.text.slice(h.text.indexOf('\n') + 1), find) : null;
        return match ? [[slugOf(f), match] as const] : [];
      }));
      void Promise.allSettled([plain, own]).then((all) => {
        if (stop.signal.aborted) return;
        setHits({ q: find, busy: false, failed: all.some((r) => r.status === 'rejected'), found: new Map(all.flatMap((r) => (r.status === 'fulfilled' ? [...r.value] : []))) });
      });
    }, 180);
    return () => { clearTimeout(id); stop.abort(); };
  }, [files, find, status]);
  // Locked meanwhile: nothing from inside stays, not even for the moment before the search runs again.
  if (!find) return NONE;
  return hits.q === find ? hits : { ...NONE, busy: files.some((f) => f.type === 'note') };
}
