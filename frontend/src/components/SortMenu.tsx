import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, ChevronUp } from './icons';

/** Sort menu (WAI-ARIA menu button): arrow keys move between options, Esc closes and returns focus. Choosing the current
 *  one again turns the order around. */
export default function SortMenu<K extends string>({ labels, value, dir, hint, onChoose, className }: {
  labels: Record<K, string>; value: K; dir: 'asc' | 'desc';
  /** Says which way it is sorted, beside the current option. */
  hint: (key: K, dir: 'asc' | 'desc') => string;
  onChoose: (key: K) => void; className: string;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
  const close = (refocus: boolean) => { setOpen(false); if (refocus) buttonRef.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    // Focus the checked option when the menu opens (keyboard and pointer alike, as native menus do).
    const id = requestAnimationFrame(() => (items().find(item => item.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus());
    const handler = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('[data-sort-menu]')) setOpen(false); };
    window.addEventListener('mousedown', handler);
    return () => { cancelAnimationFrame(id); window.removeEventListener('mousedown', handler); };
  }, [open]);
  const onMenuKey = (event: KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (event.key === 'ArrowDown') next = (index + 1) % list.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + list.length) % list.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = list.length - 1;
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    else if (event.key === 'Tab') { close(false); return; }
    if (next < 0) return;
    event.preventDefault();
    list[next]?.focus();
  };
  return (
    <div data-sort-menu className="relative">
      <button ref={buttonRef} type="button" id="vb-sort-button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? 'vb-sort-menu' : undefined} aria-label={`Sort by ${labels[value]}, ${hint(value, dir).toLowerCase()}`}
        onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); } }}
        className={className}>
        {labels[value]}
        {dir === 'asc' ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={menuRef} id="vb-sort-menu" role="menu" aria-labelledby="vb-sort-button" onKeyDown={onMenuKey}
            initial={{ opacity: 0, y: -6, scale: 0.98, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 mt-2 w-48 rounded-xl vb-drop-surface z-30 p-1.5"
          >
            {(Object.keys(labels) as K[]).map((k) => (
              <button key={k} type="button" role="menuitemradio" aria-checked={value === k} tabIndex={-1}
                onClick={() => onChoose(k)}
                className="w-full flex items-center justify-between px-3 h-10 rounded-xl text-sm text-black/80 dark:text-white/85 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus-visible:bg-black/[0.05] dark:focus-visible:bg-white/[0.08]"
              >
                <span className="flex items-center gap-2">{value === k ? <Check size={14} /> : <span className="w-[14px]" />}{labels[k]}</span>
                {value === k && <span className="text-xs text-black/60 dark:text-white/60">{hint(k, dir)}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
