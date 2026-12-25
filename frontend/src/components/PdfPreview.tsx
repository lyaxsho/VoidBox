import { LiquidGlass } from './VaultSurfaces';
import GradualBlur from './approved/GradualBlur/GradualBlur';
import { IconAction } from './approved/controls';
import { useEffect, useRef, useState } from 'react';
// Legacy build: the modern pdf.js 6 build calls Map.prototype.getOrInsertComputed, Math.sumPrecise and
// Promise.try without polyfills, so PDFs never render on iOS Safari and older Chrome/Android.
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, Plus } from './icons';
import { withPass } from '../lib/zipList';

GlobalWorkerOptions.workerSrc = workerUrl;

interface CanvasProps {
  document: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  thumbnail?: boolean;
  maxHeight?: number;
}

function PdfCanvas({ document, pageNumber, width, thumbnail = false, maxHeight }: CanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let rendering: RenderTask | undefined;
    setReady(false);
    setFailed(false);

    void document.getPage(pageNumber).then((page) => {
      if (cancelled) return;
      const original = page.getViewport({ scale: 1 });
      const displayScale = Math.min(width / original.width, (maxHeight ?? (thumbnail ? 74 : 4500)) / original.height);
      const viewport = page.getViewport({ scale: displayScale });
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(8_000_000 / (viewport.width * viewport.height)));
      canvas.width = Math.max(1, Math.floor(viewport.width * pixelRatio));
      canvas.height = Math.max(1, Math.floor(viewport.height * pixelRatio));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      rendering = page.render({ canvas, viewport, transform: [pixelRatio, 0, 0, pixelRatio, 0, 0] });
      return rendering.promise;
    }).then(() => {
      if (!cancelled) setReady(true);
    }).catch(() => {
      if (!cancelled) setFailed(true);
    });

    return () => {
      cancelled = true;
      rendering?.cancel();
    };
  }, [document, pageNumber, width, thumbnail, maxHeight]);

  return (
    <>
      {failed && !thumbnail && <p className="p-6 text-sm" role="status">This page could not be rendered. Use Download to open the PDF.</p>}
      {!ready && !failed && !thumbnail && <p className="p-6 text-sm" role="status">Rendering page {pageNumber}…</p>}
      <canvas
        ref={canvasRef}
        className={ready ? 'block bg-white' : 'invisible absolute'}
        role={thumbnail ? undefined : 'img'}
        aria-label={thumbnail ? undefined : `PDF page ${pageNumber}`}
        aria-hidden={thumbnail || !ready ? true : undefined}
      />
    </>
  );
}

export default function PdfPreview({ url, compact = false }: { url: string; compact?: boolean }) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(100);
  const [fitWidth, setFitWidth] = useState(420);
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDocument(null);
    setFailed(false);
    let active = true;
    const loading = getDocument({ url, withCredentials: withPass(url) === 'include' });
    void loading.promise.then((pdf) => {
      if (active) setDocument(pdf);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      void loading.destroy().catch(() => {});
    };
  }, [url]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !document) return;
    const updateWidth = () => setFitWidth(Math.max(140, Math.min(700, viewport.clientWidth - 32)));
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [document]);

  if (failed) return <p className="px-6 py-12 text-center text-sm text-neutral-600 dark:text-neutral-400" role="status">This PDF could not be opened in the preview. Use Download to open the file separately.</p>;
  if (!document) return <p className="px-6 py-12 text-center text-sm" role="status">Loading PDF…</p>;

  const goToPage = (next: number) => {
    const destination = Math.min(document.numPages, Math.max(1, next));
    setPage(destination);
    setPageInput(String(destination));
    viewportRef.current?.scrollTo(0, 0);
  };
  const firstThumb = Math.max(1, Math.min(page - 2, document.numPages - 4));
  const thumbnails = Array.from({ length: Math.min(5, document.numPages) }, (_, index) => firstThumb + index);
  if (compact) return <div className="relative grid size-full place-items-center"><PdfCanvas document={document} pageNumber={1} width={240} maxHeight={176} /></div>;

  const control = 'inline-grid place-items-center min-h-9 min-w-9 rounded-full hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-40';

  return (
    <div className="relative min-w-0 rounded-[20px] overflow-hidden border border-black/10 dark:border-white/10">
      <div className="flex min-w-0 bg-neutral-100 dark:bg-neutral-950">
        <div className="relative hidden w-[92px] shrink-0 border-r border-black/10 dark:border-white/10 lg:block">
        <nav id="vb-pdf-pages" aria-label="PDF pages" className="flex h-[560px] flex-col items-center gap-1 overflow-y-auto p-2">
          {thumbnails.map((number) => (
            <button key={number} type="button" onClick={() => goToPage(number)} aria-label={`Go to page ${number}`}
              aria-current={number === page ? 'page' : undefined}
              className={`grid place-items-center gap-1 rounded-lg p-1.5 w-full hover:bg-black/5 dark:hover:bg-white/10 ${number === page ? 'bg-black/10 dark:bg-white/10' : ''}`}>
              <span className="relative grid place-items-center w-full h-[74px]"><PdfCanvas document={document} pageNumber={number} width={60} thumbnail /></span>
              <span className="text-xs tabular-nums text-neutral-600 dark:text-neutral-400">{number}</span>
            </button>
          ))}
        </nav>
        <GradualBlur position="bottom" height={20} strength={1.5} container="#vb-pdf-pages" autoHide />
        </div>
        <div ref={viewportRef} className="min-w-0 flex-1 overflow-auto h-[560px] p-4 pb-20 overscroll-contain [scrollbar-gutter:stable]">
          <div className="relative grid place-items-center min-w-full w-max text-neutral-600 dark:text-neutral-400">
            <PdfCanvas document={document} pageNumber={page} width={fitWidth * zoom / 100} />
          </div>
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-0 right-0 flex justify-center lg:pl-[92px]">
        <div role="group" aria-label="PDF controls" className="pointer-events-auto relative vb-liquid-host rounded-full px-1.5 flex items-center gap-1 text-xs">
          <LiquidGlass radius={24} strong />
          <button type="button" className={control} aria-label="Previous page" disabled={page === 1} onClick={() => goToPage(page - 1)}><ChevronLeft size={16} /></button>
          <form className="flex items-center gap-1.5 tabular-nums" onSubmit={(event) => {
            event.preventDefault();
            const next = Number.parseInt(pageInput, 10);
            goToPage(Number.isFinite(next) ? next : page);
          }}>
            <input aria-label="Page number" inputMode="numeric" value={pageInput} onChange={(event) => setPageInput(event.target.value)}
              onBlur={() => setPageInput(String(page))} className="w-10 bg-transparent text-center rounded-md px-1 min-h-8" />
            <span> / {document.numPages}</span>
          </form>
          <button type="button" className={control} aria-label="Next page" disabled={page === document.numPages} onClick={() => goToPage(page + 1)}><ChevronRight size={16} /></button>
          <span className="h-5 mx-1 border-l border-black/10 dark:border-white/15" aria-hidden="true" />
          <button type="button" className={control} aria-label="Zoom out" disabled={zoom <= 75} onClick={() => setZoom((value) => value - 25)}><span aria-hidden="true" className="text-lg">−</span></button>
          <button type="button" className={control + ' tabular-nums'} aria-label={`Zoom ${zoom} percent, reset zoom`} onClick={() => setZoom(100)}>{zoom}%</button>
          <IconAction type="button" className={control} aria-label="Zoom in" disabled={zoom >= 200} onClick={() => setZoom((value) => value + 25)}><Plus size={15} /></IconAction>
        </div>
      </div>
    </div>
  );
}
