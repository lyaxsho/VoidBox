import { useCallback, useEffect, useMemo } from 'react';
import { setFolderLook, type FolderNode } from '../lib/folders';

/**
 * Starred folders. Since Phase 6 the star lives on the server (Folder.starred), so it follows the
 * account to every device. Older builds kept stars in this browser (localStorage
 * `voidbox-folder-stars:<userId>`, ids or even top-level names): once the tree is loaded they are
 * pushed to the server one time and the local key is removed.
 */
const keyFor = (userId?: string | null) => `voidbox-folder-stars:${userId ?? ''}`;
const migrated = new Set<string>();

export function useFolderStars(userId: string | null | undefined, folders: FolderNode[], loaded: boolean) {
  useEffect(() => {
    if (!loaded || !userId || migrated.has(userId)) return;
    migrated.add(userId);
    let saved: string[] = [];
    try { const v: unknown = JSON.parse(localStorage.getItem(keyFor(userId)) ?? '[]'); if (Array.isArray(v)) saved = v.filter((x): x is string => typeof x === 'string'); } catch { /* ignore */ }
    if (!saved.length) return;
    const top = new Map(folders.filter((f) => !f.parent_id).map((f) => [f.name.toLowerCase(), f.id]));
    const ids = new Set(saved.map((v) => (v.startsWith('fld_') ? v : top.get(v.toLowerCase()))).filter((v): v is string => !!v));
    const todo = folders.filter((f) => ids.has(f.id) && !f.starred);
    void Promise.allSettled(todo.map((f) => setFolderLook(f.id, { starred: true }))).then((r) => {
      if (r.every((x) => x.status === 'fulfilled')) { try { localStorage.removeItem(keyFor(userId)); } catch { /* ignore */ } }
      else migrated.delete(userId);
    });
  }, [loaded, userId, folders]);

  const starredIds = useMemo(() => folders.filter((f) => f.starred).map((f) => f.id), [folders]);
  const isStarred = useCallback((id: string) => !!folders.find((f) => f.id === id)?.starred, [folders]);
  const toggle = useCallback((id: string) => {
    const f = folders.find((x) => x.id === id);
    if (f) void setFolderLook(id, { starred: !f.starred }).catch(() => {});
  }, [folders]);
  /** Deleted folders take their star with them (server side); kept for the old call sites. */
  const remove = useCallback((_gone: Iterable<string>) => {}, []);
  return { starred: starredIds, isStarred, toggle, remove };
}
