/** A CSV or TSV file as a table: sort by a column, filter the rows, pick a cell and copy it. Only the rows on screen are drawn. */
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import FindBox from './FindBox';
import { ChevronDown, Copy, FileText } from './icons';
import { Marked } from './NoteSnippet';
import { copyText } from './ShareLinks';
import { CopyButton, ViewCard } from './TextViews';
import { useToast } from './Toast';
import { plural } from '../lib/plural';
import { arrange, csvTable, nextSort, type Sort } from '../lib/table';
import './viewer.css';

const MORE = 12;
export default function CsvTableView({ text, name, part }: { text: string; name: string; part?: boolean }) {
  const table = useMemo(() => csvTable(text, name), [text, name]);
  const [typed, setTyped] = useState(''), q = useDeferredValue(typed).trim();
  const [sort, setSort] = useState<Sort | null>(null);
  /** The picked cell: a row by its number in the file, so it stays picked when the order changes. */
  const [cell, setCell] = useState<{ no: number; column: number } | null>(null);
  const rows = useMemo(() => arrange(table, q, sort), [table, q, sort]);
  const box = useRef<HTMLDivElement>(null), focus = useRef(false), toast = useToast();
  const [view, setView] = useState({ top: 0, height: 600, row: 41 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => { const row = el.querySelector<HTMLElement>('tbody tr[data-row]')?.offsetHeight; setView((v) => ({ ...v, height: el.clientHeight || v.height, row: row || v.row })); };
    size();
    const watch = new ResizeObserver(size);
    watch.observe(el);
    return () => watch.disconnect();
  }, [rows.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = Math.max(0, Math.min(Math.floor(view.top / view.row) - MORE, rows.length - 1)), last = Math.min(rows.length, Math.ceil((view.top + view.height) / view.row) + MORE);
  const scrollTo = (top: number) => { if (box.current) box.current.scrollTop = top; setView((v) => ({ ...v, top })); };
  useEffect(() => { scrollTo(0); }, [q, sort]);

  const at = cell ? rows.findIndex((r) => r.no === cell.no) : -1, value = at >= 0 ? rows[at].cells[cell!.column] ?? '' : '';
  const pick = (row: number, column: number) => {
    if (!rows[row]) return;
    focus.current = true;
    setCell({ no: rows[row].no, column });
    const y = row * view.row, head = 45;
    if (y < view.top) scrollTo(y); else if (y + view.row + head > view.top + view.height) scrollTo(y + view.row + head - view.height);
  };
  useEffect(() => {
    if (!focus.current) return;
    const td = box.current?.querySelector<HTMLElement>('td.sel');
    if (td) { focus.current = false; td.focus({ preventScroll: true }); td.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  });
  const copyCell = () => void copyText(value).then((ok) => (ok ? toast.success('Cell copied') : toast.error('Couldn’t copy the cell.')));
  const onKey = (e: React.KeyboardEvent) => {
    if (!(e.target instanceof HTMLTableCellElement) || at < 0 && e.key !== 'Enter' && !e.key.startsWith('Arrow')) return;
    const c = cell?.column ?? 0, r = at < 0 ? 0 : at, end = table.head.length - 1, page = Math.max(1, Math.floor(view.height / view.row) - 2);
    const to: Record<string, [number, number]> = { ArrowDown: [Math.min(rows.length - 1, r + 1), c], ArrowUp: [Math.max(0, r - 1), c], ArrowRight: [r, Math.min(end, c + 1)], ArrowLeft: [r, Math.max(0, c - 1)],
      Home: [e.ctrlKey ? 0 : r, 0], End: [e.ctrlKey ? rows.length - 1 : r, end], PageDown: [Math.min(rows.length - 1, r + page), c], PageUp: [Math.max(0, r - page), c] };
    if (to[e.key]) { e.preventDefault(); pick(...(at < 0 ? [0, 0] as [number, number] : to[e.key])); }
    else if (e.key === 'Escape') { e.stopPropagation(); setCell(null); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !String(window.getSelection() ?? '')) { e.preventDefault(); copyCell(); }
  };
  const kind = /\.tsv$/i.test(name) ? 'TSV' : 'CSV', all = table.rows.length;
  if (!table.head.length || !text.trim()) return <ViewCard Icon={FileText} kind={kind} count="0 rows" tools={null}><p className="vv-pad vv-mut">This file is empty.</p></ViewCard>;
  const widths = table.width.map((w) => `calc(${Math.min(40, Math.max(6, w))}ch + 29px)`), number = `calc(${String(all).length}ch + 29px)`;
  const order = sort ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined;
  return (
    <ViewCard Icon={FileText} kind={kind} count={q ? `${rows.length.toLocaleString()} of ${plural(all, 'row')}` : `${plural(all, 'row')}, ${plural(table.head.length, 'column')}`}
      tools={<><FindBox label="Filter rows" value={typed} onChange={setTyped} /><CopyButton label="Copy all" part={part} text={() => text} /></>}>
      {(part || table.cut) && <div className="vv-say" role="status"><span>This file is large, so only its first {plural(all, 'row')} are shown. Sorting and filtering look at these.</span></div>}
      {!rows.length ? <p className="vv-pad vv-mut">{q ? `No row has “${q}”.` : 'There are no rows under the header.'}</p> : (
        <div ref={box} className="vv-tab" data-arrows="" onKeyDown={onKey} onScroll={(e) => { const top = e.currentTarget.scrollTop; setView((v) => (Math.abs(v.top - top) < view.row * 4 ? v : { ...v, top })); }}>
          <table role="grid" aria-rowcount={rows.length + 1} aria-colcount={table.head.length + 1} style={{ width: `calc(${[number, ...widths].join(' + ')})` }}>
            <colgroup><col style={{ width: number }} />{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
            <thead><tr aria-rowindex={1}><th className="no" scope="col"><span className="sr-only">Row</span></th>
              {table.head.map((h, i) => (
                <th key={i} scope="col" className={table.number[i] ? 'num' : undefined} aria-sort={sort?.column === i ? order : undefined}>
                  <button type="button" title={h} onClick={() => setSort((s) => nextSort(s, i))}><span className="truncate">{h}</span><ChevronDown size={14} className="flex-none" /></button></th>
              ))}</tr></thead>
            <tbody>
              {first > 0 && <tr aria-hidden="true"><td colSpan={table.head.length + 1} style={{ height: first * view.row, padding: 0, border: 0 }} /></tr>}
              {rows.slice(first, last).map((r, n) => (
                <tr key={r.no} data-row="" aria-rowindex={first + n + 2}><td className="no">{r.no}</td>
                  {table.head.map((_, i) => {
                    const on = cell?.no === r.no && cell.column === i, v = r.cells[i] ?? '';
                    return <td key={i} role="gridcell" tabIndex={on || (at < 0 && !first && !n && !i) ? 0 : -1} aria-selected={on} title={v.length > 40 ? v.slice(0, 500) : undefined} onClick={() => pick(first + n, i)}
                      className={`${table.number[i] ? 'num ' : ''}${on ? 'sel' : ''}`}><Marked text={v.slice(0, 200)} find={q} mark="vv-hit" /></td>;
                  })}</tr>
              ))}
              {last < rows.length && <tr aria-hidden="true"><td colSpan={table.head.length + 1} style={{ height: (rows.length - last) * view.row, padding: 0, border: 0 }} /></tr>}
            </tbody>
          </table>
        </div>
      )}
      {at >= 0 && (
        <div className="vv-cell"><span role="status">{table.head[cell!.column]}, row {cell!.no.toLocaleString()} · <b>{value.slice(0, 300) || 'empty'}</b></span>
          <button type="button" className="vv-btn line word" onClick={copyCell}><Copy size={16} />Copy cell</button></div>
      )}
    </ViewCard>
  );
}
