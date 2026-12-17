// Windows File Explorer style "View" menu (Phase 4, user: "use icons like in windows").
// Options + glyphs follow Explorer; the menu itself is VoidBox glass.
import React, { useEffect, useRef, useState } from 'react';
import { VIEW_MODES, type ViewMode } from '../lib/viewMode';
import { Check, ChevronDown } from './icons';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
export function ViewGlyph({ mode, size = 16 }: { mode: ViewMode; size?: number }) {
  const body = (() => {
    switch (mode) {
      case 'xl': return <rect x="3.5" y="3.5" width="13" height="13" rx="1.5" {...S} />;
      case 'lg': return <>{[[3, 3], [11, 3], [3, 11], [11, 11]].map(([x, y]) => <rect key={`${x}${y}`} x={x + 0.5} y={y + 0.5} width="5.5" height="5.5" rx="1" {...S} />)}</>;
      case 'md': return <>{[3, 8, 13].flatMap((y) => [3, 8, 13].map((x) => <rect key={`${x}${y}`} x={x} y={y} width="3.6" height="3.6" rx=".6" {...S} />))}</>;
      case 'sm': return <>{[4, 9, 14].flatMap((y) => [3, 11].map((x) => <g key={`${x}${y}`}><rect x={x} y={y - 1.3} width="2.6" height="2.6" rx=".4" {...S} /><path d={`M${x + 4} ${y}h3`} {...S} /></g>))}</>;
      case 'list': return <>{[4.5, 8.5, 12.5, 16].map((y) => <g key={y}><path d={`M3 ${y}h.01M6 ${y}h4`} {...S} /><path d={`M12 ${y}h.01M15 ${y}h3`} {...S} /></g>)}</>;
      case 'details': return <><path d="M3 4.5h14M3 8.5h14M3 12h14M3 15.5h14" {...S} /><path d="M10 3v14M14 3v14" {...S} strokeWidth={1} opacity=".6" /></>;
    }
  })();
  return <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">{body}</svg>;
}

export default function ViewMenu({ value, onChange, starredOnTop }: { value: ViewMode; onChange: (m: ViewMode) => void;
  /** Phase 6: "Starred on top" switch at the end of the menu (My Drops only). */
  starredOnTop?: { on: boolean; set: (on: boolean) => void } }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  const label = VIEW_MODES.find((m) => m.id === value)?.label ?? 'View';
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const els = Array.from(root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"],[role="menuitemcheckbox"]') ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    els[(i + (e.key === 'ArrowDown' ? 1 : els.length - 1)) % els.length]?.focus();
  };
  return (
    <div ref={root} className="relative">
      <button ref={btn} type="button" aria-haspopup="menu" aria-expanded={open} title={`View: ${label}`} aria-label={`View: ${label}`}
        onClick={() => setOpen((o) => !o)}
        className="vb-glass-pill inline-flex h-[42px] items-center gap-1.5 px-3.5 text-black/80 dark:text-white/85 hover:text-black dark:hover:text-white">
        <ViewGlyph mode={value} /><span className="hidden sm:inline text-[13.5px] font-medium">View</span><ChevronDown size={14} />
      </button>
      {open && (
        <div role="menu" aria-label="View" onKeyDown={move}
          className="vb-glass-strong absolute right-0 top-[calc(100%+8px)] z-50 w-[230px] rounded-[16px] p-1.5 shadow-[0_24px_60px_rgba(0,0,0,.45)]">
          {VIEW_MODES.map((m, i) => (
            <React.Fragment key={m.id}>
              {i === 4 && <div role="separator" className="my-1 h-px bg-black/[0.08] dark:bg-white/[0.1]" />}
              <button type="button" role="menuitemradio" aria-checked={value === m.id} tabIndex={-1}
                onClick={() => { onChange(m.id); setOpen(false); btn.current?.focus(); }}
                className="flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] text-black/80 dark:text-white/85 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus:bg-black/[0.05] dark:focus:bg-white/[0.08] focus:outline-none">
                <span className="w-4 flex-none">{value === m.id && <Check size={14} strokeWidth={2} />}</span>
                <ViewGlyph mode={m.id} />
                <span className="flex-1">{m.label}</span>
              </button>
            </React.Fragment>
          ))}
          {starredOnTop && <>
            <div role="separator" className="my-1 h-px bg-black/[0.08] dark:bg-white/[0.1]" />
            <button type="button" role="menuitemcheckbox" aria-checked={starredOnTop.on} tabIndex={-1}
              onClick={() => starredOnTop.set(!starredOnTop.on)}
              className="flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] text-black/80 dark:text-white/85 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus:bg-black/[0.05] dark:focus:bg-white/[0.08] focus:outline-none">
              <span className="flex-1">Starred on top</span>
              <span aria-hidden="true" className={`relative h-[21px] w-9 flex-none rounded-full transition-colors ${starredOnTop.on ? 'bg-gradient-to-b from-[#e2deff] to-[#b9b1f5]' : 'bg-black/15 dark:bg-white/15'}`}>
                <span className={`absolute top-[2.5px] size-4 rounded-full bg-white shadow transition-[left] ${starredOnTop.on ? 'left-[17.5px]' : 'left-[2.5px]'}`} />
              </span>
            </button>
          </>}
        </div>
      )}
    </div>
  );
}
