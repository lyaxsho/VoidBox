/** The box of "Find in file" and "Filter rows": what is typed, how much was found, and the way through it. */
import { ChevronDown, ChevronUp, Search, X } from './icons';

export default function FindBox({ label, value, onChange, count = '', steps, onNext, onPrevious }: {
  label: string; value: string; onChange: (v: string) => void; count?: string; steps?: boolean; onNext?: () => void; onPrevious?: () => void;
}) {
  return (
    <div className="vv-find" role="search">
      <Search size={15} className="flex-none" />
      <input type="text" value={value} placeholder={label} aria-label={label} enterKeyHint="search" autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) onPrevious?.(); else onNext?.(); }
          else if (e.key === 'Escape' && value) { e.preventDefault(); e.stopPropagation(); onChange(''); }
        }} />
      <span className="n" role="status">{count}</span>
      {steps && <><button type="button" aria-label="Previous match" onClick={onPrevious}><ChevronUp size={16} /></button><button type="button" aria-label="Next match" onClick={onNext}><ChevronDown size={16} /></button></>}
      {value && !steps && <button type="button" aria-label="Clear" onClick={(e) => { onChange(''); e.currentTarget.closest('.vv-find')?.querySelector('input')?.focus(); }}><X size={14} /></button>}
    </div>
  );
}
