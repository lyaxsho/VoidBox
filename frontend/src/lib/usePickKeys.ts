import { useEffect, useRef } from 'react';

interface Keys { picking: boolean; clear: () => void; all: () => void; trash: () => void; /** With exactly one file picked. */ rename?: () => void }

/** Drive's keys for picked files: Esc lets go, Ctrl/Cmd+A picks all, Delete trashes, F2 renames. Not while typing or with a dialog open. */
export function usePickKeys(keys: Keys) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null, k = latest.current;
      if (e.defaultPrevented || (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable], [role="dialog"], dialog[open]'))) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      const run = e.key === 'Escape' ? k.picking && k.clear : e.key === 'Delete' || e.key === 'Backspace' ? k.picking && k.trash
        : (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' ? k.all : e.key === 'F2' && k.rename;
      if (run) { e.preventDefault(); run(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
