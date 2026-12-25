/** A CSV file as a table: its first row names the columns and is not a row of its own. */
import { parseDelimited } from './tableData.ts';

export interface Row { /** Its number in the file, 1 for the first row under the header. It stays with the row when the table is sorted. */ no: number; cells: string[] }
export interface CsvTable { head: string[]; rows: Row[]; /** Columns of numbers: right-aligned, and sorted as numbers. */ number: boolean[]; /** The widest text of each column, in letters. */ width: number[]; cut: boolean }
export const MOST_ROWS = 50_000;

export const delimiterOf = (text: string, name: string) => (/\.tsv$/i.test(name) ? '\t' : [',', ';', '\t'].map((d) => [d, text.slice(0, 2000).split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]);
/** "1,240", "₹ 6,500.50", "12 %"; NaN for anything else. */
export function asNumber(v: string): number {
  const t = v.trim().replace(/^([-+]?)\s*[$€£₹¥]\s*/, '$1').replace(/\s*%$/, '');
  if (!/^[-+]?(\d+|\d{1,3}(,\d{2,3})+)?(\.\d+)?(e[-+]?\d+)?$/i.test(t) || !/\d/.test(t)) return NaN;
  return Number(t.replace(/,/g, ''));
}
export function csvTable(text: string, name: string, most = MOST_ROWS): CsvTable {
  const all = parseDelimited(text.replace(/^\ufeff/, ''), delimiterOf(text, name), most + 2);
  const body = all.slice(1), cut = body.length > most, rows: Row[] = [];
  for (const cells of body.slice(0, most)) if (cells.length > 1 || cells[0]) rows.push({ no: rows.length + 1, cells });
  let columns = all[0]?.length ?? 0;
  for (const r of rows) columns = Math.max(columns, r.cells.length);
  const head = Array.from({ length: columns }, (_, i) => all[0][i]?.trim() || `Column ${i + 1}`);
  const width = head.map((h) => h.length + 3), numbers = head.map(() => 0), filled = head.map(() => 0);
  for (const r of rows) r.cells.forEach((c, i) => {
    if (!c) return;
    filled[i]++;
    if (!Number.isNaN(asNumber(c))) numbers[i]++;
    if (c.length > width[i]) width[i] = c.length;
  });
  return { head, rows, width, cut, number: head.map((_, i) => filled[i] > 0 && numbers[i] / filled[i] >= 0.8) };
}
export interface Sort { column: number; dir: 1 | -1 }
/** Up, down, then the file's own order again. */
export const nextSort = (now: Sort | null, column: number): Sort | null => (now?.column !== column ? { column, dir: 1 } : now.dir === 1 ? { column, dir: -1 } : null);
const words = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export function arrange(t: CsvTable, q: string, sort: Sort | null): Row[] {
  const low = q.trim().toLowerCase();
  const rows = low ? t.rows.filter((r) => r.cells.some((c) => c.toLowerCase().includes(low))) : t.rows;
  if (!sort) return rows;
  const { column, dir } = sort, number = t.number[column];
  // Empty cells, and words in a column of numbers, stay at the end whichever way it goes.
  const keyed = rows.map((r) => { const v = r.cells[column] ?? '', n = number ? asNumber(v) : 0; return { r, v, n, last: !v.trim() || Number.isNaN(n) }; });
  return keyed.sort((a, b) => Number(a.last) - Number(b.last) || (a.last ? a.r.no - b.r.no : dir * (number ? a.n - b.n : words.compare(a.v, b.v)) || a.r.no - b.r.no)).map((k) => k.r);
}
