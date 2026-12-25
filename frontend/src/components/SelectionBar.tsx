import { useEffect, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from './icons';

export interface BarAction {
  label: string;
  /** Under the icon on a phone, where the label is too long. */
  short?: string;
  /** The key that does the same. */
  hotkey?: string;
  Icon: ComponentType<{ size: number }>;
  run: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** What to do with the picked files: floats over the bottom of the page, and on a phone takes the tab bar's place.
 *  Used by My Drops, Media and Trash. While it shows, <html> has `vb-picking` (index.css: ticks, tab bar, room below the list). */
export default function SelectionBar({ label, count, total, allPicked, hidden, onAll, onClear, actions }: {
  label: string; count: number; total: number; allPicked: boolean;
  /** While files are being dragged: the drop targets are in the same place. */
  hidden?: boolean;
  onAll: () => void; onClear: () => void; actions: (BarAction | false | undefined)[];
}) {
  const picking = count > 0, still = useReducedMotion();
  useEffect(() => {
    if (!picking) return;
    document.documentElement.classList.add('vb-picking');
    return () => document.documentElement.classList.remove('vb-picking');
  }, [picking]);
  return createPortal(<AnimatePresence>{picking && !hidden && (
    <motion.div role="toolbar" aria-label={label} className="vb-pickbar vb-drop-surface"
      initial={{ opacity: 0, y: still ? 0 : 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: still ? 0 : 10 }} transition={{ duration: 0.16 }}>
      <div className="vb-pickbar-head">
        <button type="button" className="vb-pickbar-x" onClick={onClear} aria-label="Clear selection (Esc)" title="Clear selection (Esc)"><X size={17} /></button>
        <span role="status">{count.toLocaleString()} selected</span>
        <button type="button" className="vb-pickbar-all" disabled={allPicked} onClick={onAll} title="Select all (Ctrl+A)">Select all {total.toLocaleString()}</button>
      </div>
      <div className="vb-pickbar-acts">
        {actions.map((a) => a && (
          <button key={a.label} type="button" disabled={a.disabled} onClick={a.run} className={a.danger ? 'danger' : undefined}
            aria-label={a.label + (a.hotkey ? ` (${a.hotkey})` : '')} title={a.hotkey && `${a.label} (${a.hotkey})`}>
            <a.Icon size={17} />{a.short ? <><span className="max-lg:hidden">{a.label}</span><span className="lg:hidden">{a.short}</span></> : <span>{a.label}</span>}
          </button>
        ))}
      </div>
    </motion.div>
  )}</AnimatePresence>, document.body);
}
