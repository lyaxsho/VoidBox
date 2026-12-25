import { motion } from 'framer-motion';
import { shownName } from '../lib/fileName';
import type { FileItem } from '../types';
import { IconAction } from './approved/controls';
import { X, ArrowRight } from './icons';
import { fileKind, formatSize } from './DropsList';

interface Props {
  name: string;
  files: FileItem[];
  onClose: () => void;
  onOpenFolder: () => void;
  onPeekFile: (f: FileItem) => void;
}

const MAX = 12;

/** Quick Look for a folder: what is inside, without leaving My Drops. */
export default function FolderPeek({ name, files, onClose, onOpenFolder, onPeekFile }: Props) {
  const total = files.reduce((sum, f) => sum + (f.size || 0), 0);
  const shown = files.slice(0, MAX);
  return (
    <motion.aside
      initial={{ opacity: 0, scale: 0.95, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, y: 6 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      onClick={(e) => e.stopPropagation()}
      className="relative w-[min(92vw,600px)] max-h-[82dvh] overflow-y-auto flex flex-col gap-4 vb-drop-surface p-5 rounded-[24px] border border-black/[0.1] dark:border-white/[0.14] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] text-black dark:text-white"
    >
      <div className="flex items-center gap-2.5">
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <strong className="font-medium text-[16px] truncate">{name}</strong>
          <span className="text-[12.5px] text-black/52 dark:text-white/52">{files.length} {files.length === 1 ? 'drop' : 'drops'} · {formatSize(total)}</span>
        </span>
        <IconAction type="button" autoFocus onClick={onClose} aria-label="Close Quick Look" className="w-10 h-10 rounded-[12px] flex items-center justify-center bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.1] dark:hover:bg-white/[0.12]"><X size={14} /></IconAction>
      </div>

      {files.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-black/15 dark:border-white/15 py-10 text-center text-[14px] text-black/52 dark:text-white/52">This folder is empty. Drag drops onto it to fill it.</p>
      ) : (
        <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {shown.map((f) => {
            const { Icon } = fileKind(f);
            return (
              <li key={f.slug || f.id}>
                <button type="button" onClick={() => onPeekFile(f)} title={shownName(f)}
                  className="w-full flex flex-col overflow-hidden rounded-[14px] border border-black/[0.08] dark:border-white/[0.09] text-left hover:border-black/25 dark:hover:border-white/25">
                  <span className="h-[72px] flex items-center justify-center bg-black/[0.04] dark:bg-[#0c0c0f] overflow-hidden">
                    {f.thumbnail ? <img src={f.thumbnail} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <Icon size={22} className="opacity-70" />}
                  </span>
                  <span className="px-2.5 py-2 text-[12.5px] truncate">{shownName(f)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {files.length > MAX && <p className="text-[12.5px] text-black/52 dark:text-white/52 -mt-1">and {files.length - MAX} more</p>}

      <div className="flex items-center gap-2 pt-1">
        <span className="mr-auto text-[12.5px] text-black/45 dark:text-white/45">Click a drop to preview it · Space closes</span>
        <button type="button" onClick={onOpenFolder}
          className="h-11 px-5 rounded-[14px] inline-flex items-center gap-2 text-[14.5px] font-semibold text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105">
          Open folder <ArrowRight size={15} />
        </button>
      </div>
    </motion.aside>
  );
}
