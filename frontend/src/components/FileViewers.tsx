// In-browser viewers for file types the browser can't show on its own: archives, spreadsheets,
// Word documents, CSV, fonts, HEIC photos and unknown files that turn out to be text.
// Heavy parsers (mammoth, read-excel-file, heic2any) load only when such a file is opened.
import React, { useEffect, useMemo, useState } from 'react';
import { listZip, type ZipEntry } from '../lib/zipList';
import { Archive, ChevronDown, ChevronRight, Code, File as FileIcon, FileText, Film, FolderOpen, Image as ImageIcon, Music, Search } from './icons';
import { formatSize } from './DropsList';
import { ExtractIcon, summarizeZip, type ArchiveSummary } from './ExtractDialog';
import { fullDate } from '../lib/dates';

const card = 'mx-auto w-full max-w-3xl mb-6 rounded-2xl border border-black/10 dark:border-white/10 overflow-hidden bg-white text-black dark:bg-[#0b0b0d] dark:text-white';
const bar = 'flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-black/10 dark:border-white/10 text-xs text-black/60 dark:text-white/60';
const muted = 'mx-auto max-w-lg text-center text-neutral-600 dark:text-neutral-400 mb-6';

export function Note({ children }: { children: React.ReactNode }) {
  return <div className={muted} role="status">{children}</div>;
}

/** Fetches the file (whole, or the first `limit` bytes) once per URL. */
function useBytes(url: string, limit?: number) {
  const [state, setState] = useState<{ data?: ArrayBuffer; error?: string; truncated?: boolean }>({});
  useEffect(() => {
    const request = new AbortController();
    setState({});
    fetch(url, { headers: limit ? { Range: `bytes=0-${limit - 1}` } : {}, signal: request.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.arrayBuffer();
        const total = Number(/\/(\d+)$/.exec(res.headers.get('content-range') || '')?.[1] || 0);
        setState({ data: limit && data.byteLength > limit ? data.slice(0, limit) : data, truncated: res.status === 206 && total > data.byteLength });
      })
      .catch((err) => { if (!request.signal.aborted) setState({ error: String(err?.message || err) }); });
    return () => request.abort();
  }, [url, limit]);
  return state;
}

// ── Archives ────────────────────────────────────────────────────────────────────────────────
function entryIcon(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (/^(png|jpe?g|gif|webp|avif|svg|bmp|heic|ico|tiff?)$/.test(ext)) return ImageIcon;
  if (/^(mp4|mov|mkv|webm|avi|m4v|wmv|flv)$/.test(ext)) return Film;
  if (/^(mp3|wav|flac|aac|m4a|ogg|opus)$/.test(ext)) return Music;
  if (/^(zip|rar|7z|tar|gz|bz2|xz|jar|apk)$/.test(ext)) return Archive;
  if (/^(js|jsx|ts|tsx|py|go|rs|java|kt|c|h|cpp|cs|rb|php|swift|json|html?|css|scss|sh|sql|ya?ml|xml|toml)$/.test(ext)) return Code;
  if (/^(txt|md|pdf|docx?|rtf|odt|csv|xlsx?|pptx?)$/.test(ext)) return FileText;
  return FileIcon;
}

interface TreeNode { name: string; path: string; children: Map<string, TreeNode>; entry?: ZipEntry; size: number; files: number }

function buildTree(entries: ZipEntry[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: new Map(), size: 0, files: 0 };
  for (const e of entries) {
    const parts = e.name.split('/').filter(Boolean);
    let node = root;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      let child = node.children.get(part);
      if (!child) { child = { name: part, path: parts.slice(0, i + 1).join('/'), children: new Map(), size: 0, files: 0 }; node.children.set(part, child); }
      if (last && !e.dir) child.entry = e;
      node = child;
    });
    if (!e.dir) {
      let walk: TreeNode | undefined = root;
      for (const part of parts) { walk.size += e.size; walk.files += 1; walk = walk.children.get(part); if (!walk) break; }
    }
  }
  return root;
}

function sortedChildren(node: TreeNode) {
  return [...node.children.values()].sort((a, b) => Number(!!a.entry) - Number(!!b.entry) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

function TreeRows({ node, depth, open, toggle }: { node: TreeNode; depth: number; open: Set<string>; toggle: (path: string) => void }) {
  return <>{sortedChildren(node).map((child) => {
    const isDir = !child.entry;
    const expanded = open.has(child.path);
    const Icon = isDir ? FolderOpen : entryIcon(child.name);
    return (
      <React.Fragment key={child.path}>
        <li>
          <button type="button" disabled={!isDir} onClick={() => isDir && toggle(child.path)} aria-expanded={isDir ? expanded : undefined}
            className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13.5px] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] disabled:cursor-default"
            style={{ paddingLeft: 16 + depth * 18 }}>
            <span className="w-3.5 shrink-0 text-black/40 dark:text-white/40">{isDir ? (expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}</span>
            <Icon size={16} className={`shrink-0 ${isDir ? 'text-[#a198d5] dark:text-[#cfc9ff]' : 'text-black/55 dark:text-white/60'}`} />
            <span className="min-w-0 flex-1 truncate" title={child.path}>{child.name}</span>
            <span className="shrink-0 tabular-nums text-[12px] text-black/50 dark:text-white/50">
              {isDir ? `${child.files} ${child.files === 1 ? 'file' : 'files'} · ${formatSize(child.size)}` : formatSize(child.entry!.size)}
            </span>
          </button>
        </li>
        {isDir && expanded && <TreeRows node={child} depth={depth + 1} open={open} toggle={toggle} />}
      </React.Fragment>
    );
  })}</>;
}

const extractBtn = 'inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#a89de9]/50 bg-[#cfc9ff]/[0.14] px-2.5 py-1 text-[12px] font-medium text-[#4b40b0] hover:bg-[#cfc9ff]/[0.24] dark:text-[#e2deff]';

/** ZIP contents. `onExtract` (owner only) adds the Extract button; `onSummary` reports what extracting would create. */
export function ArchiveView({ url, size, fallback, name = '', onExtract, onSummary }: {
  url: string; size: number; fallback?: () => Promise<string[]>;
  name?: string; onExtract?: () => void; onSummary?: (s: ArchiveSummary) => void;
}) {
  const [entries, setEntries] = useState<ZipEntry[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => {
    const request = new AbortController();
    setEntries(null); setError('');
    listZip(url, size, request.signal)
      .then(setEntries)
      .catch(async (err) => {
        if (request.signal.aborted) return;
        try {
          const names = fallback ? await fallback() : null;
          if (names) { setEntries(names.map((name) => ({ name, size: 0, compressed: 0, dir: name.endsWith('/') }))); return; }
        } catch { /* use the first error */ }
        setError(String(err?.message || err));
      });
    return () => request.abort();
  }, [url, size, fallback]);
  const tree = useMemo(() => entries && buildTree(entries), [entries]);
  // Sizes from the server fallback are unknown (0): no summary then, the dialog shows the archive size.
  useEffect(() => { if (entries && onSummary && entries.some((e) => e.size > 0 || e.compressed > 0)) onSummary(summarizeZip(entries, name)); }, [entries]); // eslint-disable-line react-hooks/exhaustive-deps
  // Open the first level by default when it is a single wrapper folder.
  useEffect(() => {
    if (!tree) return;
    const top = [...tree.children.values()];
    setOpen(new Set(top.length === 1 && !top[0].entry ? [top[0].path] : []));
  }, [tree]);
  if (error) return <Note>Couldn't read this archive: {error}. Download it to open it.</Note>;
  if (!entries || !tree) return <Note>Reading archive…</Note>;
  const files = entries.filter((e) => !e.dir);
  const total = files.reduce((sum, e) => sum + e.size, 0);
  const q = query.trim().toLowerCase();
  const matches = q ? files.filter((e) => e.name.toLowerCase().includes(q)).slice(0, 500) : null;
  return (
    <div className={card}>
      <div className={bar}>
        <Archive size={14} />
        <span className="font-semibold uppercase tracking-wider">Archive</span>
        <span>·</span>
        <span>{files.length} {files.length === 1 ? 'file' : 'files'}{total ? ` · ${formatSize(total)} unpacked` : ''}</span>
        <label className="ml-auto flex items-center gap-1.5 rounded-lg border border-black/10 dark:border-white/10 px-2 py-1">
          <Search size={12} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find in archive" aria-label="Find in archive"
            className="w-[9rem] bg-transparent text-[12px] text-black dark:text-white outline-none placeholder:text-black/40 dark:placeholder:text-white/40" />
        </label>
        {onExtract && <button type="button" onClick={onExtract} className={extractBtn}><ExtractIcon size={14} />Extract</button>}
      </div>
      <ul className="max-h-[60vh] overflow-auto py-1">
        {matches ? (matches.length ? matches.map((e) => {
          const Icon = entryIcon(e.name);
          return (
            <li key={e.name} className="flex items-center gap-2.5 px-4 py-2 text-[13.5px]">
              <Icon size={16} className="shrink-0 text-black/55 dark:text-white/60" />
              <span className="min-w-0 flex-1 truncate" title={e.name}>{e.name}</span>
              <span className="shrink-0 tabular-nums text-[12px] text-black/50 dark:text-white/50">{formatSize(e.size)}</span>
            </li>
          );
        }) : <li className="px-4 py-6 text-center text-sm text-black/50 dark:text-white/50">No files match “{query.trim()}”.</li>)
          : files.length ? <TreeRows node={tree} depth={0} open={open} toggle={(path) => setOpen((prev) => { const next = new Set(prev); if (next.has(path)) next.delete(path); else next.add(path); return next; })} />
          : <li className="px-4 py-6 text-center text-sm text-black/50 dark:text-white/50">This archive is empty.</li>}
      </ul>
    </div>
  );
}

/** TAR / TAR.GZ: read start to end only, so there is no list up front (Phase 3 mockup, TAR state). */
export function TarView({ name, size, onExtract }: { name: string; size: number; onExtract?: () => void }) {
  const kind = /\.tar$/i.test(name) ? 'TAR' : 'TAR.GZ';
  return (
    <div className={card}>
      <div className={bar}>
        <Archive size={14} />
        <span className="font-semibold uppercase tracking-wider">Archive</span>
        <span>·</span>
        <span>{kind} · {formatSize(size)}</span>
        {onExtract && <button type="button" onClick={onExtract} className={`${extractBtn} ml-auto`}><ExtractIcon size={14} />Extract</button>}
      </div>
      <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <Archive size={30} className="text-[#a198d5] dark:text-[#cfc9ff]" />
        <p className="max-w-full truncate text-[14px] font-medium" title={name}>{name}</p>
        <p className="max-w-sm text-[13px] text-black/55 dark:text-white/55">
          {kind} archives are read start to end, so the contents are counted while extracting.{onExtract ? '' : ' Download it to open it.'}
        </p>
      </div>
    </div>
  );
}

// ── CSV / TSV ───────────────────────────────────────────────────────────────────────────────
function parseDelimited(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if ((cell || row.length) && rows.length < maxRows) { row.push(cell); rows.push(row); }
  return rows;
}

export function Table({ rows, label, note }: { rows: (string | number | boolean | null | Date)[][]; label: string; note?: string }) {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const show = (v: unknown) => v == null ? '' : v instanceof Date ? fullDate(v) : String(v);
  return (
    <div className={card}>
      <div className={bar}><FileText size={14} /><span className="font-semibold uppercase tracking-wider">{label}</span><span>·</span><span>{rows.length} rows</span>{note && <span className="ml-auto">{note}</span>}</div>
      <div className="max-h-[60vh] overflow-auto">
        <table className="min-w-full border-collapse text-[13px]">
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={i === 0 ? 'sticky top-0 bg-neutral-100 font-semibold dark:bg-[#151518]' : 'odd:bg-black/[0.015] dark:odd:bg-white/[0.02]'}>
                <td className="select-none border-r border-black/10 px-2 py-1.5 text-right tabular-nums text-black/40 dark:border-white/10 dark:text-white/35">{i + 1}</td>
                {Array.from({ length: width }, (_, j) => <td key={j} className="max-w-[24rem] truncate border-r border-black/5 px-3 py-1.5 dark:border-white/5" title={show(r[j])}>{show(r[j])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const TEXT_LIMIT = 2 * 1024 * 1024;

export function CsvView({ url, name }: { url: string; name: string }) {
  const { data, error, truncated } = useBytes(url, TEXT_LIMIT);
  if (error) return <Note>Couldn't load this file ({error}). Download it to open it.</Note>;
  if (!data) return <Note>Loading table…</Note>;
  const text = new TextDecoder().decode(data);
  const delimiter = /\.tsv$/i.test(name) ? '\t' : ([',', ';', '\t'].map((d) => [d, text.slice(0, 2000).split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]);
  const rows = parseDelimited(text, delimiter, 2000);
  return <Table rows={rows} label={/\.tsv$/i.test(name) ? 'TSV' : 'CSV'} note={truncated || rows.length >= 2000 ? 'Showing the start of the file' : undefined} />;
}

// ── Excel ───────────────────────────────────────────────────────────────────────────────────
export function SheetView({ url }: { url: string }) {
  const { data, error } = useBytes(url);
  const [sheets, setSheets] = useState<{ sheet: string; data: unknown[][] }[] | null>(null);
  const [active, setActive] = useState(0);
  const [fail, setFail] = useState('');
  useEffect(() => {
    if (!data) return;
    let live = true;
    import('read-excel-file/browser')
      .then(({ default: readXlsxFile }) => readXlsxFile(new Blob([data])))
      .then((all) => { if (live) setSheets(all as { sheet: string; data: unknown[][] }[]); })
      .catch((err) => { if (live) setFail(String(err?.message || err)); });
    return () => { live = false; };
  }, [data]);
  if (error || fail) return <Note>Couldn't open this spreadsheet ({error || fail}). Download it to open it.</Note>;
  if (!sheets) return <Note>Opening spreadsheet…</Note>;
  const current = sheets[active];
  return (
    <div>
      {sheets.length > 1 && (
        <div className="mx-auto mb-2 flex max-w-3xl flex-wrap gap-1.5">
          {sheets.map((s, i) => <button key={s.sheet + i} type="button" onClick={() => setActive(i)}
            className={`rounded-full border px-3 py-1 text-[12.5px] ${i === active ? 'border-transparent bg-[#e2deff] text-black' : 'border-black/10 dark:border-white/10'}`}>{s.sheet}</button>)}
        </div>
      )}
      <Table rows={(current?.data || []).slice(0, 2000) as (string | number | null)[][]} label={current?.sheet || 'Sheet'}
        note={(current?.data.length || 0) > 2000 ? 'Showing the first 2,000 rows' : undefined} />
    </div>
  );
}

// ── Word ────────────────────────────────────────────────────────────────────────────────────
export function DocxView({ url }: { url: string }) {
  const { data, error } = useBytes(url);
  const [html, setHtml] = useState<string | null>(null);
  const [fail, setFail] = useState('');
  useEffect(() => {
    if (!data) return;
    let live = true;
    Promise.all([import('mammoth/mammoth.browser.min.js'), import('../lib/safeHtml')])
      .then(async ([m, { safeHtml }]: any[]) => safeHtml((await (m.default || m).convertToHtml({ arrayBuffer: data })).value))
      .then((clean: string) => { if (live) setHtml(clean); })
      .catch((err: any) => { if (live) setFail(String(err?.message || err)); });
    return () => { live = false; };
  }, [data]);
  if (error || fail) return <Note>Couldn't open this document ({error || fail}). Download it to open it.</Note>;
  if (html === null) return <Note>Opening document…</Note>;
  return (
    <div className={card}>
      <div className={bar}><FileText size={14} /><span className="font-semibold uppercase tracking-wider">Word document</span><span className="ml-auto">Layout simplified</span></div>
      {/* mammoth does not check links in the document, so its HTML is cleaned first (lib/safeHtml). */}
      <div className="markdown-body prose prose-sm max-h-[70vh] max-w-none overflow-auto p-6 dark:prose-invert" dangerouslySetInnerHTML={{ __html: html || '<p>This document has no text.</p>' }} />
    </div>
  );
}

// ── Fonts ───────────────────────────────────────────────────────────────────────────────────
export function FontView({ url, name }: { url: string; name: string }) {
  const { data, error } = useBytes(url);
  const [family, setFamily] = useState('');
  const [fail, setFail] = useState('');
  useEffect(() => {
    if (!data) return;
    const id = `vb-font-${Math.random().toString(36).slice(2)}`;
    const face = new FontFace(id, data);
    face.load().then((f) => { document.fonts.add(f); setFamily(id); }).catch((err) => setFail(String(err?.message || err)));
    return () => { document.fonts.delete(face); };
  }, [data]);
  if (error || fail) return <Note>Couldn't load this font ({error || fail}).</Note>;
  if (!family) return <Note>Loading font…</Note>;
  return (
    <div className={card}>
      <div className={bar}><FileText size={14} /><span className="font-semibold uppercase tracking-wider">Font</span><span>·</span><span className="truncate">{name}</span></div>
      <div className="flex flex-col gap-4 p-6" style={{ fontFamily: family }}>
        {[56, 32, 20, 15].map((px) => <p key={px} style={{ fontSize: px, lineHeight: 1.15 }} className="break-words">{px > 30 ? 'The quick brown fox' : 'The quick brown fox jumps over the lazy dog. 0123456789'}</p>)}
        <p className="break-all text-[15px] opacity-70">ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz !@#$%&amp;*()</p>
      </div>
    </div>
  );
}

// ── HEIC photos (only Safari decodes them natively) ─────────────────────────────────────────
export function HeicView({ url, alt }: { url: string; alt: string }) {
  const { data, error } = useBytes(url);
  const [src, setSrc] = useState('');
  const [fail, setFail] = useState('');
  useEffect(() => {
    if (!data) return;
    let live = true, made = '';
    const blob = new Blob([data], { type: 'image/heic' });
    // Safari can show HEIC directly; everyone else converts in the browser.
    const probe = new Image();
    probe.onload = () => { if (live) setSrc(made = URL.createObjectURL(blob)); };
    probe.onerror = () => {
      import('heic2any')
        .then(({ default: heic2any }) => heic2any({ blob, toType: 'image/jpeg', quality: 0.9 }))
        .then((out) => { if (live) setSrc(made = URL.createObjectURL(Array.isArray(out) ? out[0] : out)); })
        .catch((err) => { if (live) setFail(String(err?.message || err)); });
    };
    probe.src = made = URL.createObjectURL(blob);
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [data]);
  if (error || fail) return <Note>Couldn't show this HEIC photo ({error || fail}). Download it to open it.</Note>;
  if (!src) return <Note>Converting HEIC photo…</Note>;
  return <img src={src} alt={alt} className="mx-auto mb-6 h-auto max-h-[70vh] max-w-full rounded-xl object-contain" />;
}

// ── Anything else: show it as text if it is text ────────────────────────────────────────────
function looksLikeText(bytes: Uint8Array): boolean {
  if (!bytes.length) return true;
  let odd = 0;
  for (const b of bytes.subarray(0, 4096)) {
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) odd++;
  }
  return odd / Math.min(bytes.length, 4096) < 0.02;
}

export function SniffView({ url, size }: { url: string; size: number }) {
  const { data, error, truncated } = useBytes(url, TEXT_LIMIT);
  if (error) return <Note>No preview for this file type. Download it to open it.</Note>;
  if (!data) return <Note>Checking the file…</Note>;
  const bytes = new Uint8Array(data);
  if (!looksLikeText(bytes)) return <Note>No preview for this file type ({formatSize(size)}). Download it to open it.</Note>;
  return (
    <div className={card}>
      <div className={bar}><FileText size={14} /><span className="font-semibold uppercase tracking-wider">Text</span>{truncated && <span className="ml-auto">Showing the first 2 MB</span>}</div>
      <pre className="m-0 max-h-[60vh] overflow-auto whitespace-pre-wrap break-words p-5 font-mono text-[13px] leading-relaxed">{new TextDecoder().decode(bytes)}</pre>
    </div>
  );
}
