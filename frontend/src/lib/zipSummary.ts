import type { ZipEntry } from './zipList.ts';

// ── ZIP summary (same rules as backend/src/extract.ts, so the dialog can say what will happen) ──
export interface ArchiveSummary { files: number; folders: number; bytes: number; skipped: { path: string; reason: string }[]; strips: boolean }
export const archiveBaseName = (name: string) => name.replace(/\.(zip|tar\.gz|tgz|tar)$/i, '') || name;
const SKIP_NAMES = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|\.git)(\/|$)/i;
/** As on the server (backend/src/limits.ts EXTRACT.maxDepth and maxEntries). */
const MAX_DEPTH = 32, MAX_FILES = 10_000;

function safePath(raw: string): string | null {
  const p = raw.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}
export function summarizeZip(entries: ZipEntry[], archiveName: string): ArchiveSummary {
  const skipped: ArchiveSummary['skipped'] = [];
  const good: { rel: string; size: number }[] = [];
  let systemDirs = false;
  for (const e of entries) {
    if (e.dir || e.name.endsWith('/')) continue;
    const rel = safePath(e.name);
    if (!rel) { skipped.push({ path: e.name, reason: 'unsafe path' }); continue; }
    if (SKIP_NAMES.test(rel)) { systemDirs = true; continue; }
    if (rel.split('/').length > MAX_DEPTH) { skipped.push({ path: rel.slice(0, 300), reason: 'too many folders deep' }); continue; }
    good.push({ rel, size: e.size });
  }
  if (systemDirs) skipped.push({ path: '__MACOSX / .DS_Store', reason: 'system files' });
  const tops = new Set(good.map((g) => g.rel.split('/')[0]));
  const only = [...tops][0];
  const strips = tops.size === 1 && good.every((g) => g.rel.includes('/')) && only.toLowerCase() === archiveBaseName(archiveName).trim().toLowerCase();
  const dirs = new Set<string>();
  for (const g of good.slice(0, MAX_FILES)) {
    const placed = strips ? g.rel.slice(only.length + 1) : g.rel;
    const parts = placed.split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/').toLowerCase());
  }
  return { files: Math.min(good.length, MAX_FILES), folders: dirs.size, bytes: good.reduce((s, g) => s + g.size, 0), skipped, strips };
}
