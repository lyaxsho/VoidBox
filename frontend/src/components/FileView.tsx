// What a file looks like on a page: one set of viewers for a file's own page, share links and shared folders.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Code, Eye } from './icons';
import { ArchiveView, CsvView, DocxView, FontView, HeicView, JsonView, Note, SheetView, SniffView, TarView, TEXT_LIMIT, useBytes } from './FileViewers';
import { htmlPreview } from '../lib/htmlPreview';
import { getFileExt, getPrismLang, isCodeFile, isJson, previewKind, previewLimit, withMime } from '../lib/fileKind';

const PdfPreview = lazy(() => import('./PdfPreview'));
const CodeBlock = lazy(() => import('./CodeBlock'));
const MarkdownView = lazy(() => import('./MarkdownView'));

/** Source code, with the finished page next to it for Markdown and HTML. Nothing in the file runs. */
export function SourceView({ name, text, theme }: { name?: string; text: string; theme: 'dark' | 'light' }) {
  /** A preview that went to another page is put back: it only ever shows the file. */
  const [frameKey, setFrameKey] = useState(0);
  const frameSeen = useRef(false);
  const [viewMode, setViewMode] = useState<'source' | 'rendered' | null>(null);
  // Phones wrap long code lines instead of scrolling sideways.
  const [narrow, setNarrow] = useState(() => window.innerWidth < 640);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const ext = getFileExt(name), lang = ext.toUpperCase();
  const canRender = ext === 'md' || ext === 'markdown' || ext === 'html' || ext === 'htm';
  // A line break at the very end closes the last line; it doesn't start another one.
  const lineCount = text ? text.replace(/\r?\n$/, '').split('\n').length : 0;
  const isMd = ext === 'md' || ext === 'markdown';
  const mode = viewMode ?? (isMd ? 'rendered' : 'source');
  const showRendered = canRender && mode === 'rendered';
  return (
    <div className="mx-auto w-full max-w-3xl mb-6 rounded-2xl border border-neutral-200 dark:border-white/10 overflow-hidden bg-white dark:bg-[#000000]">
      <div className="flex items-center justify-between px-4 py-2 border-b border-neutral-200 dark:border-white/10 text-xs">
        <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400">
          <Code size={13} />
          <span className="uppercase tracking-wider font-semibold">{lang || 'TEXT'}</span>
          <span className="text-neutral-400 dark:text-neutral-600">·</span>
          <span>{lineCount} {lineCount === 1 ? 'line' : 'lines'}</span>
        </div>
        {canRender && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => setViewMode('source')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
                mode === 'source'
                  ? 'bg-neutral-900 dark:bg-white text-white dark:text-black'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/5'
              }`}
            >
              <Code size={12} /> Source
            </button>
            <button
              onClick={() => setViewMode('rendered')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
                mode === 'rendered'
                  ? 'bg-neutral-900 dark:bg-white text-white dark:text-black'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/5'
              }`}
            >
              <Eye size={12} /> Preview
            </button>
          </div>
        )}
      </div>
      {showRendered ? (
        ext === 'html' || ext === 'htm' ? (
          <iframe
            key={frameKey}
            srcDoc={htmlPreview(text)}
            onLoad={() => { if (frameSeen.current) { frameSeen.current = false; setFrameKey((k) => k + 1); } else frameSeen.current = true; }}
            sandbox=""
            className="w-full h-[60vh] bg-white"
            title="HTML preview"
          />
        ) : (
          <Suspense fallback={<p role="status" className="p-6 text-center text-sm text-neutral-500">Opening document…</p>}>
            <MarkdownView source={text} className="p-6 max-w-none text-neutral-900 dark:text-neutral-100" />
          </Suspense>
        )
      ) : (
        <div className="max-h-[60vh] overflow-auto">
          <Suspense fallback={<pre className="m-0 px-4 py-3 text-[13px] leading-[1.55] font-mono whitespace-pre-wrap [overflow-wrap:anywhere] sm:whitespace-pre">{text}</pre>}>
            <CodeBlock code={text} language={getPrismLang(ext)} theme={theme} wrap={narrow} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
function SourceFile({ url, name, theme }: { url: string; name: string; theme: 'dark' | 'light' }) {
  const { data, error } = useBytes(url);
  if (error) return <Note>Couldn’t load this file. Download it to open it.</Note>;
  return data ? <SourceView name={name} text={new TextDecoder().decode(data)} theme={theme} /> : <Note>Loading source…</Note>;
}

/** The preview of any file at an address that sends its bytes. `onFail`: the browser can't show it. */
export default function FileView({ url, file, theme, onFail }: { url: string; file: { name: string; size: number; mimetype?: string }; theme: 'dark' | 'light'; onFail: () => void }) {
  const f = withMime(file), type = f.mimetype ?? '', kind = previewKind(f);
  if (f.size > previewLimit(type, f.name)) return <Note>This file is too large to open in the browser (over {Math.round(previewLimit(type, f.name) / 1024 / 1024)} MB). Download it to open it.</Note>;
  if (kind === 'heic') return <HeicView url={url} alt={f.name} />;
  if (kind === 'docx') return <DocxView url={url} />;
  if (kind === 'xlsx') return <SheetView url={url} />;
  if (kind === 'csv') return <CsvView url={url} name={f.name} />;
  if (kind === 'font') return <FontView url={url} name={f.name} />;
  if (kind === 'archive') return <ArchiveView url={url} size={f.size} name={f.name} />;
  if (kind === 'tar') return <TarView name={f.name} size={f.size} />;
  if (type.startsWith('image/')) return <img src={url} alt="" onError={onFail} className="max-h-[60vh] w-full rounded-2xl bg-black/[0.03] object-contain dark:bg-white/5" />;
  if (type.startsWith('video/')) return <video src={url} onError={onFail} controls playsInline className="max-h-[60vh] w-full rounded-2xl bg-black" />;
  if (type.startsWith('audio/')) return <audio src={url} onError={onFail} controls className="w-full" />;
  if (type === 'application/pdf') return <Suspense fallback={<Note>Loading PDF…</Note>}><PdfPreview url={url} /></Suspense>;
  if (isJson(f)) return <JsonView url={url} size={f.size} />;
  if (isCodeFile(f) && f.size <= TEXT_LIMIT) return <SourceFile url={url} name={f.name} theme={theme} />;
  return <SniffView url={url} size={f.size} name={f.name} />;
}
