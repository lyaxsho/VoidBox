// What kind of file it is, for choosing how to show it.
import { ZIP_LIKE } from './zipList';

const CODE_EXTS = new Set([
  'md','markdown','html','htm','css','scss','less','sass',
  'js','jsx','ts','tsx','mjs','cjs',
  'py','rb','go','rs','java','kt','swift',
  'c','h','cpp','cc','cxx','hpp','cs','m','mm',
  'php','sh','bash','zsh','fish','sql',
  'json','xml','yaml','yml','toml','ini','env','conf','log',
  'r','lua','pl','vim','dockerfile','makefile',
]);

export function getFileExt(name: string | undefined): string {
  if (!name) return '';
  return name.split('.').pop()?.toLowerCase() || '';
}

function isCodeMimetype(mime: string | undefined): boolean {
  if (!mime) return false;
  const m = mime.toLowerCase();
  if (m === 'text/plain') return false; // notes handled separately
  if (m.startsWith('text/')) return true;
  if (m === 'application/json' || m === 'application/xml' || m === 'application/javascript') return true;
  return false;
}

export function isCodeFile(fileInfo: { name?: string; mimetype?: string } | null | undefined): boolean {
  if (!fileInfo) return false;
  if (CODE_EXTS.has(getFileExt(fileInfo.name))) return true;
  return isCodeMimetype(fileInfo.mimetype);
}

export const isJson = (info?: { name?: string; mimetype?: string } | null): boolean => getFileExt(info?.name) === 'json' || info?.mimetype === 'application/json';

const EXT_TO_PRISM_LANG: Record<string, string> = {
  md: 'markdown', markdown: 'markdown',
  html: 'markup', htm: 'markup', xml: 'markup',
  css: 'css', scss: 'scss', less: 'less', sass: 'sass',
  js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'tsx',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust',
  java: 'java', kt: 'kotlin', swift: 'swift',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp',
  cs: 'csharp', m: 'objectivec', mm: 'objectivec',
  php: 'php', sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash',
  sql: 'sql', json: 'json',
  yaml: 'yaml', yml: 'yaml', toml: 'toml',
  ini: 'ini', env: 'ini', conf: 'ini',
  log: 'text', r: 'r', lua: 'lua', pl: 'perl', vim: 'text',
  dockerfile: 'docker', makefile: 'makefile',
};

export function getPrismLang(ext: string): string {
  const lang = EXT_TO_PRISM_LANG[ext.toLowerCase()] || 'text';
  // Prism's markdown grammar breaks table rendering (pipes display block). Use plain text in source view —
  // the Preview toggle still renders markdown properly.
  if (lang === 'markdown') return 'text';
  return lang;
}

/** Phones often upload with an empty or generic type (HEIC, MKV, files from other apps). Guess from the name so they still preview. */
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', ogv: 'video/ogg',
  avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg', mts: 'video/mp2t', m2ts: 'video/mp2t',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
};
export function withMime<T extends { name?: string; mimetype?: string } | null | undefined>(info: T): T {
  if (!info) return info;
  const guess = MIME_BY_EXT[getFileExt(info.name)];
  // Browsers often send Markdown as plain text.
  const vague = !info.mimetype || info.mimetype === 'application/octet-stream' || (info.mimetype === 'text/plain' && guess === 'text/markdown');
  if (!vague) return info;
  return guess ? { ...info, mimetype: guess } : info;
}

/** Files up to this size are fetched whole into a blob (cached, instant re-open). */
export const BLOB_PREVIEW_MAX = 20 * 1024 * 1024;

/** Largest file previewed inline, by type. Video, audio, images and PDFs stream from the server
 *  (PDF.js reads ranges), archives read only their index, text shows its first 2 MB: no cap.
 *  Only formats parsed whole in the browser have one. */
const WHOLE_FILE_MAX: Record<string, number> = { docx: 30 * 1024 * 1024, xlsx: 30 * 1024 * 1024, font: 20 * 1024 * 1024, heic: 60 * 1024 * 1024 };
export function previewKind(info: { name?: string; mimetype?: string } | null | undefined): string {
  if (!info) return 'none';
  const ext = getFileExt(info.name);
  const mime = info.mimetype || '';
  if (/^(heic|heif)$/.test(ext) || /image\/hei[cf]/.test(mime)) return 'heic';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  if (/^(csv|tsv)$/.test(ext) || mime === 'text/csv') return 'csv';
  if (/^(ttf|otf|woff2?)$/.test(ext) || mime.startsWith('font/')) return 'font';
  if (/\.(tar|tar\.gz|tgz)$/i.test(info.name || '')) return 'tar';
  if (mime === 'application/zip' || mime === 'application/x-zip-compressed' || ZIP_LIKE.test(info.name || '')) return 'archive';
  return 'other';
}
export function previewLimit(mimetype?: string, name?: string): number {
  return WHOLE_FILE_MAX[previewKind({ mimetype, name })] ?? Infinity;
}
/** Whether the viewer reads better on a wider page. */
export const isWide = (f: { name: string; mimetype?: string }) => !/^(image|audio|application\/octet-stream)/.test(withMime(f).mimetype ?? '');
