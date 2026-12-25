/** The first lines of a note on its card, with the words that were searched for marked. */
import { memo, type ReactNode } from 'react';
import { noteLines } from '../lib/noteLines';
import './viewer.css';

/** Text with every match marked, in search results. */
export function Marked({ text, find, mark = 'vb-match' }: { text: string; find?: string; mark?: string }): ReactNode {
  const q = find?.replace(/\s+/g, ' ').trim();
  if (!q) return text;
  return text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')).map((part, i) => (i % 2 ? <mark key={i} className={mark}>{part}</mark> : part));
}

/** `match`: the words around what was found, shown when the first lines don't hold it. */
export default memo(function NoteSnippet({ snippet, find, match }: { snippet: string; find?: string; match?: string }) {
  const lines = noteLines(snippet), q = find?.replace(/\s+/g, ' ').trim().toLowerCase();
  const elsewhere = !!q && !!match && !lines.some((l) => l.text.toLowerCase().includes(q));
  return (
    <div className="vv-snip" aria-hidden="true">
      {elsewhere ? <p><Marked text={match} find={find} /></p>
        : lines.map((l, i) => l.kind === 'head' ? <p key={i}><b><Marked text={l.text} find={find} /></b></p>
          : <p key={i}>{(l.kind === 'on' || l.kind === 'off') && <span className={`box ${l.kind}`} />}<Marked text={l.text} find={find} /></p>)}
    </div>
  );
});
