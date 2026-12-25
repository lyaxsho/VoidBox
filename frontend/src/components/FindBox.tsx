/** "Find in file": what is typed, "1 of 3", and the way through the matches. */
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Search, X } from './icons';
import { MOST_HITS, findIn, firstOn, type Hit } from '../lib/find';

/** `show` is called with the match to bring into view. */
export function useFind(count: number, lineAt: (i: number) => string, show: (h: Hit) => void) {
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed);
  const hits = useMemo(() => findIn(count, lineAt, q), [count, lineAt, q]);
  const [at, setAt] = useState(0);
  const go = (n: number) => { if (!hits.length) return; const to = (n + hits.length) % hits.length; setAt(to); show(hits[to]); };
  useEffect(() => { setAt(0); if (hits.length) show(hits[0]); }, [hits]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = hits[at];
  /** Text from a line, with its matches marked. `from`: where in the line it starts. */
  const mark = (line: number, from: number, text: string): ReactNode => {
    let i = hits.length ? firstOn(hits, line) : -1;
    if (i < 0) return text;
    const out: ReactNode[] = [], to = from + text.length;
    let done = from;
    for (; i < hits.length && hits[i].line === line && hits[i].from < to; i++) {
      const a = Math.max(hits[i].from, from), b = Math.min(hits[i].to, to);
      if (b <= a) continue;
      if (a > done) out.push(text.slice(done - from, a - from));
      out.push(<mark key={a} className={`vv-hit${hits[i] === now ? ' now' : ''}`}>{text.slice(a - from, b - from)}</mark>);
      done = b;
    }
    if (done < to) out.push(text.slice(done - from));
    return out;
  };
  const box = <FindBox label="Find in file" value={typed} onChange={setTyped} onNext={() => go(at + 1)} onPrevious={() => go(at - 1)}
    count={!q ? '' : !hits.length ? 'None' : `${(at + 1).toLocaleString()} of ${hits.length === MOST_HITS ? `${MOST_HITS.toLocaleString()}+` : hits.length.toLocaleString()}`} steps={hits.length > 1} />;
  return { box, mark };
}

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
