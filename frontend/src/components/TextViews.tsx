/** Text and JSON files on their page: find, copy, and only the lines on screen drawn. */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFind } from './FindBox';
import { ChevronDown, Code, Copy, FileText, type IconProps } from './icons';
import LineView, { type LineViewHandle } from './LineView';
import { copyText } from './ShareLinks';
import { useToast } from './Toast';
import { countWords, textLines } from '../lib/find';
import { VALUE, insideText, jsonLines, lineLength, linePieces, lineText, type JsonLines, type JsonMistake } from '../lib/jsonLines';
import { plural } from '../lib/plural';
import './viewer.css';

export const range = (n: number) => { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = i; return a; };

/** The card every text viewer has: what it is, its tools, then the text. */
export function ViewCard({ Icon, kind, count, tools, children }: { Icon: (p: IconProps) => ReactNode; kind: string; count: string; tools: ReactNode; children: ReactNode }) {
  return (
    <div className="vv-card">
      <div className="vv-bar"><span className="what"><Icon size={16} /><b>{kind}</b><span role="status">{count}</span></span>{tools}</div>
      {children}
    </div>
  );
}
export function CopyButton({ label = 'Copy', text, part }: { label?: string; text: () => string; /** Only the start of the file is here. */ part?: boolean }) {
  const toast = useToast();
  return (
    <button type="button" className="vv-btn" aria-label={label} onClick={() => void copyText(text()).then((ok) => (ok ? toast.success(part ? 'Copied the part that is shown' : 'Copied') : toast.error('Couldn’t copy. Select the text and copy it yourself.')))}>
      <Copy size={16} /><span className="vv-lbl">{label}</span>
    </button>
  );
}
const Printer = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 9V4h10v5M7 17H5a2 2 0 01-2-2v-4a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2h-2M7 14h10v6H7z" /></svg>;
/** Prints the text alone, black on white, from a page nobody sees. */
function printText(title: string, text: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.append(frame);
  const win = frame.contentWindow!, d = win.document, pre = d.createElement('pre');
  d.title = title; pre.textContent = text;
  pre.style.cssText = 'margin:0;color:#000;background:#fff;font:11pt/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere';
  d.body.append(pre);
  const gone = () => setTimeout(() => frame.remove(), 500);
  win.addEventListener('afterprint', gone, { once: true });
  setTimeout(gone, 5 * 60_000); // a browser that never says so
  win.focus(); win.print();
}
export const FirstPart = () => <div className="vv-say" role="status"><span>This file is large, so only its first 2 MB are shown. Download it to see all of it.</span></div>;

function useLines(lines: string[]) {
  const view = useRef<LineViewHandle>(null), lineAt = useCallback((i: number) => lines[i], [lines]);
  const find = useFind(lines.length, lineAt, (h) => view.current?.reveal(h.line, h.from));
  return { view, find, all: useMemo(() => range(lines.length), [lines]), lengthOf: useCallback((i: number) => lines[i].length, [lines]) };
}

export function TextView({ text, name, part }: { text: string; name: string; part?: boolean }) {
  const lines = useMemo(() => textLines(text), [text]), words = useMemo(() => countWords(text), [text]);
  const { view, find, all, lengthOf } = useLines(lines);
  return (
    <ViewCard Icon={FileText} kind="Text" count={`${plural(words, 'word')}, ${plural(lines.length, 'line')}`} tools={<>{find.box}<CopyButton part={part} text={() => text} />
      <button type="button" className="vv-btn" aria-label="Print" onClick={() => printText(name, text)}><Printer /><span className="vv-lbl">Print</span></button></>}>
      {part && <FirstPart />}
      {lines.length ? <LineView handle={view} lines={all} lengthOf={lengthOf} className="vv-txt" label="Text" draw={(i, a, b) => <span className="c">{find.mark(i, a, lines[i].slice(a, b)) || '\u200b'}</span>} />
        : <p className="vv-pad vv-mut">This file is empty.</p>}
    </ViewCard>
  );
}

/** Lines with their numbers, as the file has them. */
function RawLines({ lines, find, view, all, lengthOf, mistake }: { lines: string[]; mistake?: JsonMistake } & ReturnType<typeof useLines>) {
  return (
    <LineView handle={view} lines={all} lengthOf={lengthOf} className="vv-code raw" label="Text of the file"
      draw={(i, a, b, first) => {
        const text = lines[i].slice(a, b), wrong = mistake && mistake.line - 1 === i ? mistake.character - 1 : -1;
        return <><span className="g">{first ? i + 1 : ''}</span><span className="c">{wrong >= a && wrong < b && wrong < lines[i].length
          ? <>{find.mark(i, a, text.slice(0, wrong - a))}<mark className="vv-hit now wrong">{text[wrong - a]}</mark>{find.mark(i, wrong + 1, text.slice(wrong - a + 1))}</> : find.mark(i, a, text) || '\u200b'}</span></>;
      }} />
  );
}
function RawJson({ text, part, mistake, tools }: { text: string; part?: boolean; mistake?: JsonMistake; tools?: ReactNode }) {
  const lines = useMemo(() => textLines(text.replace(/^\ufeff/, '')), [text]), own = useLines(lines);
  return (
    <ViewCard Icon={Code} kind="JSON" count={plural(lines.length, 'line')} tools={<>{tools}{own.find.box}<CopyButton part={part} text={() => text} /></>}>
      {part ? <FirstPart /> : mistake && <div className="vv-say warn" role="status"><span><b>This file has a mistake in it</b> at line {mistake.line.toLocaleString()}, character {mistake.character.toLocaleString()}, so it’s shown as it is.</span></div>}
      <RawLines {...own} lines={lines} mistake={part ? undefined : mistake} />
    </ViewCard>
  );
}
/** What shows with some lines folded: a folded line keeps the line that closes it. */
export function openLines(o: JsonLines, shut: Set<number>): ArrayLike<number> {
  if (!shut.size) return range(o.count);
  const out: number[] = [];
  for (let i = 0; i < o.count; i++) { out.push(i); if (shut.has(i)) i = o.end[i] - 1; }
  return out;
}
function NiceJson({ o, tools }: { o: JsonLines; tools: ReactNode }) {
  const [shut, setShut] = useState<Set<number>>(new Set());
  const view = useRef<LineViewHandle>(null), lines = useMemo(() => openLines(o, shut), [o, shut]);
  const lineAt = useCallback((i: number) => lineText(o, i), [o]), lengthOf = useCallback((i: number) => lineLength(o, i), [o]);
  const find = useFind(o.count, lineAt, (h) => {
    const over = [...shut].filter((f) => f < h.line && h.line < o.end[f]); // it is inside something folded
    if (over.length) { setShut(new Set([...shut].filter((f) => !over.includes(f)))); requestAnimationFrame(() => view.current?.reveal(h.line, h.from)); } else view.current?.reveal(h.line, h.from);
  });
  return (
    <ViewCard Icon={Code} kind="JSON" count={plural(o.count, 'line')} tools={<>{tools}{find.box}<CopyButton text={() => { const all: string[] = []; for (let i = 0; i < o.count; i++) all.push(lineText(o, i)); return all.join('\n'); }} /></>}>
      <LineView handle={view} lines={lines} lengthOf={lengthOf} className="vv-code" label="JSON, one value on each line"
        draw={(i, a, b, first) => {
          const opens = o.kind[i] === VALUE.open, closed = shut.has(i);
          let at = 0;
          return <>
            <span className="g">{first ? i + 1 : ''}</span>
            {opens && first ? <button type="button" className={`f${closed ? ' shut' : ''}`} aria-expanded={!closed} aria-label={`${closed ? 'Unfold' : 'Fold'} line ${i + 1}, ${insideText(o, i)}`}
              onClick={() => setShut((s) => { const next = new Set(s); if (!next.delete(i)) next.add(i); return next; })}><ChevronDown size={14} /></button> : <span className="f" />}
            <span className="c">{linePieces(o, i).map((p, n) => {
              const from = at; at += p.text.length;
              const x = Math.max(a, from), y = Math.min(b, at);
              return y > x && <span key={n} className={p.kind || undefined}>{find.mark(i, x, p.text.slice(x - from, y - from))}</span>;
            })}{closed && <span className="more">{insideText(o, i)}</span>}</span>
          </>;
        }} />
    </ViewCard>
  );
}
export function JsonText({ text, part }: { text: string; part?: boolean }) {
  const [raw, setRaw] = useState(false), read = useMemo(() => (part ? null : jsonLines(text)), [text, part]);
  if (!text.trim()) return <ViewCard Icon={Code} kind="JSON" count="0 lines" tools={null}><p className="vv-pad vv-mut">This file is empty.</p></ViewCard>;
  if (!read || !('count' in read)) return <RawJson text={text} part={part} mistake={read ?? undefined} />;
  const tools = (
    <div className="vv-seg" role="group" aria-label="View">
      <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)}>Formatted</button>
      <button type="button" aria-pressed={raw} onClick={() => setRaw(true)}>Raw</button>
    </div>
  );
  return raw ? <RawJson text={text} tools={tools} /> : <NiceJson o={read} tools={tools} />;
}
