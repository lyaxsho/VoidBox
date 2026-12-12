import { useState } from 'react';
import { FileItem } from '../types';
import { BASE_URL, getDownloadToken } from '../lib/api';

export function useUserFiles() {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasFetched, setHasFetched] = useState(false);

  const setUserFiles = (newFiles: FileItem[]) => {
    setFiles(newFiles);
  };

  const fetchUserFiles = async (_user_id: string): Promise<void> => {
    const token = localStorage.getItem('voidbox_token');
    setLoading(true);
    try {
      // lite=1: thumbnails come as small cached image URLs instead of inline data, which kept the
      // list response at tens of KB per drop.
      const res = await fetch(`${BASE_URL}/mydrops?lite=1`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Failed to fetch user files');
      const data = await res.json();
      const dl = getDownloadToken();
      const list: FileItem[] = (data.files || []).map((f: FileItem & { has_thumbnail?: boolean }) => {
        if (!f.has_thumbnail || f.thumbnail) return f;
        // Restricted drops need the viewer's download token; public ones still cache fine with it.
        const q = dl ? `?token=${encodeURIComponent(dl)}` : '';
        return { ...f, thumbnail: `${BASE_URL}/thumb/${encodeURIComponent(f.slug || f.id)}${q}` };
      });
      setFiles(list);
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
  const updateFile = async (slug: string, patch: Partial<Pick<FileItem, 'folder' | 'starred' | 'tags'>>) => {
    const res = await fetch(`${BASE_URL}/mydrops/${encodeURIComponent(slug)}`, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify(patch) });
    if (!res.ok) {
      throw new Error((await res.json().catch(() => ({}))).error || 'Could not update the drop');
    }
    const { file } = await res.json();
    setFiles((prev) => prev.map((current) => ((current.slug || current.id) === slug ? { ...current, folder: file.folder, starred: file.starred, tags: file.tags } : current)));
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

  return { renameFolder, deleteFolder, files, setUserFiles, fetchUserFiles, loading, hasFetched, updateFile, createFolder };
}
