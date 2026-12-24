export const MAX_ROWS = 2000;
const MAX_COLUMNS = 256, MAX_CELLS = 60_000;

export function parseDelimited(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const add = () => { if (row.length <= MAX_COLUMNS) row.push(cell); cell = ''; }; // one more than fits, so it shows as cut
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) add();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; add(); rows.push(row); row = []; }
    else cell += c;
  }
  if ((cell || row.length) && rows.length < maxRows) { add(); rows.push(row); }
  return rows;
}

/** How much of a table a page can show: rows and columns, and not both at their most. */
export function tableSize(rows: unknown[][]): { rows: number; columns: number; cut: boolean } {
  let widest = 0;
  for (const r of rows) widest = Math.max(widest, r.length);
  const columns = Math.min(widest, MAX_COLUMNS);
  const shown = Math.min(rows.length, MAX_ROWS, Math.max(1, Math.floor(MAX_CELLS / Math.max(1, columns))));
  return { rows: shown, columns, cut: columns < widest || shown < rows.length };
}
