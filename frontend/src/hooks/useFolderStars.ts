import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { FolderNode } from '../lib/folders';

/**
 * Starred folders, kept in this browser (localStorage `voidbox-folder-stars:<userId>`), by folder id.
 * Older builds stored top-level folder NAMES there: once the tree is loaded, names are swapped for
 * the matching top-level folder's id (one time; unknown names are dropped).
 */
const listeners = new Set<() => void>();
const keyFor = (userId?: string | null) => `voidbox-folder-stars:${userId ?? ''}`;
const read = (key: string): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
};
let cache: { key: string; raw: string | null; ids: string[] } = { key: '', raw: null, ids: [] };
const snapshot = (key: string) => {
  const raw = localStorage.getItem(key);
  if (cache.key !== key || cache.raw !== raw) cache = { key, raw, ids: read(key) };
  return cache.ids;
};
const write = (key: string, ids: string[]) => { localStorage.setItem(key, JSON.stringify(ids)); listeners.forEach((l) => l()); };

export function useFolderStars(userId: string | null | undefined, folders: FolderNode[], loaded: boolean) {
  const key = keyFor(userId);
  const ids = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => snapshot(key));

  // One-time name → id migration (ids look like "fld_…").
  useEffect(() => {
    if (!loaded || !userId) return;
    const saved = read(key);
    if (!saved.some((v) => !v.startsWith('fld_'))) return;
    const top = new Map(folders.filter((f) => !f.parent_id).map((f) => [f.name.toLowerCase(), f.id]));
    const next = [...new Set(saved.map((v) => (v.startsWith('fld_') ? v : top.get(v.toLowerCase()))).filter((v): v is string => !!v))];
    write(key, next);
  }, [key, loaded, userId, folders]);

  const isStarred = useCallback((id: string) => ids.includes(id), [ids]);
  const toggle = useCallback((id: string) => {
    const cur = read(key);
    write(key, cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }, [key]);
  const remove = useCallback((gone: Iterable<string>) => {
    const drop = new Set(gone);
    write(key, read(key).filter((x) => !drop.has(x)));
  }, [key]);
  return { starred: ids, isStarred, toggle, remove };
}
