import FuseButton from './approved/FuseButton/FuseButton';
import { useToast } from './Toast';
import { Trash2 } from './icons';
import { refreshFolders } from '../lib/folders';
import { trashRequest } from '../lib/trash';

/** A move to Trash that can still be taken back. A deleted folder's files, and files picked with it, have operations of their own. */
export interface PendingUndo { operation: string; operations?: string[]; count: number; expiresAt: number; detail?: string }
export const UNDO_MS = 10_000;

/** "Moved to Trash" with Undo, until the fuse has burned down. */
export default function TrashUndo({ undo, onDone, onRestored }: {
  undo: PendingUndo;
  /** Over, one way or the other. */
  onDone: (operation: string) => void;
  onRestored: () => void;
}) {
  const toast = useToast();
  const restore = async () => {
    try {
      const data = await trashRequest<{ restored: number }>('/restore', { operations: undo.operations ?? [undo.operation] });
      // A deleted folder's Undo brings its folders back too (server side, same ids).
      void refreshFolders().catch(() => {});
      toast.info(data.restored ? 'Restored from Trash' : 'No matching files in Trash');
      onRestored();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not restore'); }
    onDone(undo.operation);
  };
  return (
    <aside className="vb-glass vb-above-bar fixed bottom-24 lg:bottom-6 right-6 z-[100001] flex items-center gap-3 rounded-full py-2 pl-4 pr-2 text-sm text-black dark:text-white">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-black/[0.07] dark:bg-white/[0.12]" aria-hidden="true"><Trash2 size={14} /></span>
      <span role="status" className="min-w-0 max-w-[60vw] sm:max-w-[320px]"><span className="block font-medium leading-snug">Moved to Trash</span>
        <span className="block truncate text-[12.5px] text-black/60 dark:text-white/60">{undo.detail ?? `${undo.count} ${undo.count === 1 ? 'file' : 'files'}`} · 30 days to restore</span></span>
      <FuseButton key={undo.operation} startArmed size="sm" fuseColor="#cfc9ff" undoWindow={Math.max(1, undo.expiresAt - Date.now())} pauseOnHover={false}
        onUndo={() => void restore()} onFuseEnd={() => onDone(undo.operation)} />
    </aside>
  );
}
