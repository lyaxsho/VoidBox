import { useEffect, useRef, useState } from 'react';
import { FileItem } from '../types';
import { onLeaveAccount, sameAccount } from '../lib/account';
import { BASE_URL, thumbUrl } from '../lib/api';
import { GONE_EVENT, shiftDrops, refreshFolders } from '../lib/folders';
import { baseOf } from '../lib/noteText';
import { engine, isEncrypted, useVaultRows } from '../lib/vault';

export function useUserFiles() {
  const [rows, setFiles] = useState<FileItem[]>([]);
  const latest = useRef(rows);
  useEffect(() => { latest.current = rows; }, [rows]);
  useEffect(() => {
    const gone = (e: Event) => {
      const { slugs = [], folders = [] } = (e as CustomEvent<{ slugs?: string[]; folders?: string[] }>).detail, s = new Set(slugs), d = new Set(folders);
      const out = (f: FileItem) => s.has(f.slug || f.id) || (!!f.folder_id && d.has(f.folder_id));
      shiftDrops(latest.current.filter(out).map((f) => ({ from: f.folder_id, size: f.size })));
      setFiles((prev) => prev.filter((f) => !out(f)));
    };
    window.addEventListener(GONE_EVENT, gone);
    return () => window.removeEventListener(GONE_EVENT, gone);
  }, []);
  // Encrypted drops get their real names here, and only here: locking takes them back everywhere.
  const files = useVaultRows(rows);
  const [loading, setLoading] = useState(false);
  const [hasFetched, setHasFetched] = useState(false);
  // Last load failed (offline, server error). The previous list stays on screen; pages show a Retry.
  const [error, setError] = useState<string | null>(null);
  // One request at a time: App, My Drops and Dashboard all asked on start, so /mydrops ran 3-5 times
  // per load (each a ~300 ms round trip to the API). Callers now share the in-flight request.
  const inflight = useRef<Promise<void> | null>(null);
  const fetchedAt = useRef(0);

  const setUserFiles = (newFiles: FileItem[]) => {
    setFiles(newFiles);
  };

  const queued = useRef<Promise<void> | null>(null);
  useEffect(() => onLeaveAccount(() => {
    inflight.current = queued.current = null;
    fetchedAt.current = 0;
    setFiles([]); setHasFetched(false); setLoading(false); setError(null);
  }), []);
  /** Always gets fresh data (after uploads, trash, renames). If a load is already running, one more
   *  runs right after it, so changes made meanwhile are included; extra calls share that follow-up. */
  const fetchUserFiles = (_user_id: string): Promise<void> => {
    if (inflight.current) {
      queued.current ??= next(_user_id, inflight.current);
      return queued.current;
    }
    const run: Promise<void> = loadFiles().finally(() => { if (inflight.current === run) inflight.current = null; });
    inflight.current = run;
    return run;
  };
  const next = (id: string, after: Promise<void>): Promise<void> => {
    const same = sameAccount();
    return after.catch(() => {}).then(() => { if (!same()) return; queued.current = null; return fetchUserFiles(id); });
  };
  /** Page visits and tab focus: reuse a list fetched in the last `maxAgeMs` instead of refetching. */
  const fetchIfStale = (user_id: string, maxAgeMs = 30_000): Promise<void> => {
    if (inflight.current) return inflight.current;
    if (fetchedAt.current && Date.now() - fetchedAt.current < maxAgeMs) return Promise.resolve();
    return fetchUserFiles(user_id);
  };

  const loadFiles = async (): Promise<void> => {
    const token = localStorage.getItem('voidbox_token');
    const same = sameAccount(); // a list that comes after its account left is dropped
    setLoading(true);
    try {
      // lite=1: thumbnails come as small cached image URLs instead of inline data, which kept the
      // list response at tens of KB per drop.
      const res = await fetch(`${BASE_URL}/mydrops?lite=1`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(res.status >= 500 ? 'VoidBox couldn’t load your drops right now.' : 'Couldn’t load your drops.');
      const data = await res.json();
      if (!same()) return;
      const list: FileItem[] = (data.files || []).map((f: FileItem & { has_thumbnail?: boolean }) => {
        if (!f.has_thumbnail || f.thumbnail) return f;
        return { ...f, thumbnail: thumbUrl(f.slug || f.id) };
      });
      // Asked before a change, with another load waiting: that one has it right.
      if (!queued.current || !fetchedAt.current) setFiles(list);
      setError(null);
      // Every mutation (upload, trash, restore, extract) reloads this list: keep folder counts in step.
      void refreshFolders().catch(() => {});
      fetchedAt.current = Date.now();
    } catch (err) {
      if (!same()) return;
      setError(!navigator.onLine ? 'You’re offline.' : err instanceof Error && !/fetch/i.test(err.message) ? err.message : 'Couldn’t reach VoidBox.');
      throw err;
    } finally {
      if (same()) { setLoading(false); setHasFetched(true); }
    }
  };

  const authHeaders = (): HeadersInit => {
    const token = localStorage.getItem('voidbox_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  /** Apply the server-confirmed update without rolling back edits to other drops. */
  const updateFile = async (slug: string, patch: Partial<Pick<FileItem, 'folder' | 'folder_id' | 'starred' | 'tags' | 'name'>>) => {
    if (patch.name !== undefined && isEncrypted(rows.find((f) => (f.slug || f.id) === slug))) {
      // The server can't read these names, so the same-name check it does for other files happens here.
      const key = (n?: string) => (n ?? '').normalize('NFC').toLowerCase();
      const me = files.find((f) => (f.slug || f.id) === slug), wanted = key(patch.name);
      if (key(me?.name) !== wanted && files.some((f) => f !== me && isEncrypted(f) && (f.folder_id ?? null) === (me?.folder_id ?? null) && key(f.name) === wanted)) {
        throw new Error(`There’s already a file named “${patch.name}” here. Choose another name.`);
      }
      const enc = await (await engine()).rename(slug, patch.name);
      setFiles((prev) => prev.map((f) => ((f.slug || f.id) === slug ? { ...f, enc } : f)));
      const { name: _sealed, ...rest } = patch;
      if (!Object.keys(rest).length) return;
      patch = rest;
    }
    const row = rows.find((f) => (f.slug || f.id) === slug);
    if (patch.tags && isEncrypted(row)) { // sealed with the drop, like its name
      const enc = await (await engine()).setTags(slug, patch.tags);
      setFiles((prev) => prev.map((f) => ((f.slug || f.id) === slug ? { ...f, enc } : f)));
      const { tags: _sealed, ...rest } = patch;
      if (!row?.tags?.length && !Object.keys(rest).length) return;
      patch = { ...rest, ...(row?.tags?.length && { tags: [] }) }; // readable ones from before are sealed now too
    }
    const res = await fetch(`${BASE_URL}/mydrops/${encodeURIComponent(slug)}`, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify(patch) });
    if (!res.ok) {
      throw new Error((await res.json().catch(() => ({}))).error || 'Could not update the drop');
    }
    const { file } = await res.json();
    setFiles((prev) => prev.map((current) => ((current.slug || current.id) === slug ? { ...current, name: file.name ?? current.name, ...(current.note && file.name && file.name !== current.name && { note: { ...current.note, title: baseOf(file.name) } }), folder_id: file.folder_id ?? null, starred: file.starred, tags: file.tags } : current)));
    // Folder counts (sidebar, cards) change when a drop moves.
    if (row && file.folder_id !== undefined) shiftDrops([{ from: row.folder_id, to: file.folder_id, size: row.size }]);
    if ('folder_id' in patch || 'folder' in patch) void refreshFolders().catch(() => {});
  };

  /** The same change for many drops in one request. Resolves with how many were changed. */
  const updateMany = async (slugs: string[], patch: { folder_id?: string | null; starred?: boolean }): Promise<number> => {
    let changed = 0;
    try {
      for (let i = 0; i < slugs.length; i += 2000) { // the most the server takes at once
        const res = await fetch(`${BASE_URL}/mydrops/update`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ slugs: slugs.slice(i, i + 2000), ...patch }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not update these files');
        const done = new Set<string>(data.updated);
        changed += done.size;
        if ('folder_id' in patch) shiftDrops(latest.current.filter((f) => done.has(f.slug || f.id)).map((f) => ({ from: f.folder_id, to: patch.folder_id, size: f.size })));
        setFiles((prev) => prev.map((f) => (done.has(f.slug || f.id) ? { ...f, ...patch } : f)));
      }
    } finally { if ('folder_id' in patch && changed) void refreshFolders().catch(() => {}); }
    return changed;
  };

  return { files, setUserFiles, fetchUserFiles, fetchIfStale, error, loading, hasFetched, updateFile, updateMany };
}
