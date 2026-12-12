import { useRef, useState } from 'react';
import { FileItem } from '../types';
import { BASE_URL, getDownloadToken } from '../lib/api';

export function useUserFiles() {
  const [files, setFiles] = useState<FileItem[]>([]);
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
  /** Always gets fresh data (after uploads, trash, renames). If a load is already running, one more
   *  runs right after it, so changes made meanwhile are included; extra calls share that follow-up. */
  const fetchUserFiles = (_user_id: string): Promise<void> => {
    if (inflight.current) {
      queued.current ??= inflight.current.catch(() => {}).then(() => { queued.current = null; return fetchUserFiles(_user_id); });
      return queued.current;
    }
    const run = loadFiles().finally(() => { inflight.current = null; });
    inflight.current = run;
    return run;
  };
  /** Page visits and tab focus: reuse a list fetched in the last `maxAgeMs` instead of refetching. */
  const fetchIfStale = (user_id: string, maxAgeMs = 30_000): Promise<void> => {
    if (inflight.current) return inflight.current;
    if (fetchedAt.current && Date.now() - fetchedAt.current < maxAgeMs) return Promise.resolve();
    return fetchUserFiles(user_id);
  };

  const loadFiles = async (): Promise<void> => {
    const token = localStorage.getItem('voidbox_token');
    setLoading(true);
    try {
      // lite=1: thumbnails come as small cached image URLs instead of inline data, which kept the
      // list response at tens of KB per drop.
      const res = await fetch(`${BASE_URL}/mydrops?lite=1`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(res.status >= 500 ? 'VoidBox couldn’t load your drops right now.' : 'Couldn’t load your drops.');
      const data = await res.json();
      const dl = getDownloadToken();
      const list: FileItem[] = (data.files || []).map((f: FileItem & { has_thumbnail?: boolean }) => {
        if (!f.has_thumbnail || f.thumbnail) return f;
        // Restricted drops need the viewer's download token; public ones still cache fine with it.
        const q = dl ? `?token=${encodeURIComponent(dl)}` : '';
        return { ...f, thumbnail: `${BASE_URL}/thumb/${encodeURIComponent(f.slug || f.id)}${q}` };
      });
      setFiles(list);
      setError(null);
      fetchedAt.current = Date.now();
    } catch (err) {
      setError(!navigator.onLine ? 'You’re offline.' : err instanceof Error && !/fetch/i.test(err.message) ? err.message : 'Couldn’t reach VoidBox.');
      throw err;
    } finally {
      setLoading(false);
      setHasFetched(true);
    }
  };

  const authHeaders = (): HeadersInit => {
    const token = localStorage.getItem('voidbox_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  /** Apply the server-confirmed update without rolling back edits to other drops. */
  const updateFile = async (slug: string, patch: Partial<Pick<FileItem, 'folder' | 'starred' | 'tags' | 'name'>>) => {
    const res = await fetch(`${BASE_URL}/mydrops/${encodeURIComponent(slug)}`, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify(patch) });
    if (!res.ok) {
      throw new Error((await res.json().catch(() => ({}))).error || 'Could not update the drop');
    }
    const { file } = await res.json();
    setFiles((prev) => prev.map((current) => ((current.slug || current.id) === slug ? { ...current, name: file.name ?? current.name, folder: file.folder, starred: file.starred, tags: file.tags } : current)));
  };

  const createFolder = async (name: string): Promise<string[]> => {
    const res = await fetch(`${BASE_URL}/folders`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ name }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not create the folder');
    return data.folders || [];
  };

  const renameFolder = async (from: string, name: string): Promise<string[]> => {
    const res = await fetch(`${BASE_URL}/folders/${encodeURIComponent(from)}`, {
      method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ name }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not rename the folder');
    setFiles(current => current.map(file => file.folder === from ? { ...file, folder: name } : file));
    return data.folders;
  };

  const deleteFolder = async (name: string): Promise<string[]> => {
    const res = await fetch(`${BASE_URL}/folders/${encodeURIComponent(name)}`, { method: 'DELETE', headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not delete the folder');
    setFiles(current => current.map(file => file.folder === name ? { ...file, folder: '' } : file));
    return data.folders || [];
  };

  return { renameFolder, deleteFolder, files, setUserFiles, fetchUserFiles, fetchIfStale, error, loading, hasFetched, updateFile, createFolder };
}
