import { linkOpens } from '../lib/fileActions';
import FlipCard from './approved/FlipCard/FlipCard';
import { getCachedNoteContent, getQuickPreviewText, getVideoPoster } from '../lib/previewCache';
import { getDownloadUrl } from '../lib/api';
import { shownName } from '../lib/fileName';
import { parseNote } from '../lib/noteText';
import { lazy, Suspense, useEffect, useState } from 'react';
import FadeContent from './approved/FadeContent/FadeContent';
import { IconAction } from './approved/controls';
import { openShareDialog } from './ShareDialog';
import { motion } from 'framer-motion';
import type { FileItem } from '../types';
import { useFolders } from '../lib/folders';
import { X, Download, Link as LinkIcon, Star, ArrowRight, UserPlus } from './icons';

import { dropSize, fileKind, relativeTime, expiryLabel } from './DropsList';

const PdfPreview = lazy(() => import('./PdfPreview'));

interface Props {
  file: FileItem;
  onClose: () => void;
  onOpen: (f: FileItem) => void;
  onDownload: (f: FileItem) => void;
  onCopyLink: (f: FileItem) => void;
  onStar: (f: FileItem) => void;
  onTags?: (f: FileItem, tags: string[]) => void;
}

/** Side preview for the selected drop in My Drops grid view (V2-Drops board). */
function DropPeek({ file, onClose, onOpen, onDownload, onCopyLink, onStar, onTags }: Props) {
  // Quick Look box is sized to its content: images and posters at their own size (never upscaled).
  const [view, setView] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => { const on = () => setView({ w: window.innerWidth, h: window.innerHeight }); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  const { label, Icon } = fileKind(file);
  const exp = expiryLabel(file.expiry_at);
  const [details, setDetails] = useState(false);
  const [brokenImage, setBrokenImage] = useState<string>();
  const [media, setMedia] = useState<{ image?: string; text?: string; error?: boolean }>({});
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const tags = file.tags ?? [];
  const slug = file.slug || file.id, name = shownName(file);
  const kindWord = file.mimetype?.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(file.name) ? 'image'
    : file.mimetype?.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name) ? 'video'
    : file.mimetype?.startsWith('audio/') ? 'audio' : 'file';
  const isPdf = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isText = !isPdf && (file.type === 'note' || file.mimetype?.startsWith('text/') ||
    /\.(txt|md|csv|tsv|log|json|xml|yaml|yml|js|jsx|ts|tsx|py|css|html|sh|sql|ini|toml)$/i.test(file.name));
  const previewUrl = getDownloadUrl(slug, { preview: true });
  const thumbnail = file.thumbnail !== brokenImage ? file.thumbnail : undefined;
  const source = thumbnail || (kindWord === 'image' ? previewUrl : media.image);

  useEffect(() => {
    const request = new AbortController();
    const update = (value: typeof media) => {
      if (!request.signal.aborted) setMedia(value);
    };
    if (isText) {
      if (file.content != null || file.size === 0) update({ text: file.content ?? '' });
      else {
        const text = file.type === 'note' ? getCachedNoteContent(slug, file.note_rev, !!file.encrypted).then(all => parseNote(file.name, all).body) : getQuickPreviewText(slug, request.signal);
        void text.then(value => update({ text: value })).catch(() => update({ error: true }));
      }
    } else if (kindWord === 'video' && !thumbnail) {
      void getVideoPoster(slug).then(image => update(image ? { image } : { error: true }))
        .catch(() => update({ error: true }));
    }
    return () => request.abort();
  }, [file.content, file.encrypted, file.name, file.note_rev, file.size, file.type, isText, kindWord, slug, thumbnail]);
  const folderPath = useFolders().pathTo(file.folder_id ?? null).map((f) => f.name).join(' / ');
  const rows: [string, string][] = [
    ['Type', file.type === 'note' ? 'Note' : `${label.toUpperCase()} ${kindWord}`],
    ['Size', dropSize(file)],
    ['Uploaded', relativeTime(file.created_at || file.uploadedAt)],
    ...(file.edited_at ? [['Edited', relativeTime(file.edited_at)] as [string, string]] : []),
    ['Stored', file.storage_mode === 'secure' ? 'Secure' : 'Standard'],
    ['Deletes', exp.text],
    ['Folder', folderPath || 'My Drops'],
  ];
  const isAudio = kindWord === 'audio';
  const maxW = Math.min(560, view.w * 0.92 - 40), maxH = Math.min(view.h * 0.56, 420);
  const fit = (w: number, h: number) => { const k = Math.min(1, maxW / w, maxH / h); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; };
  const isVisual = !isPdf && !isText && (kindWord === 'image' || kindWord === 'video');
  let box = isPdf ? fit(420, 300) : isText ? fit(460, 240) : isAudio ? fit(360, 120)
    : isVisual ? (natural ? fit(natural.w, natural.h) : fit(320, 200)) : fit(300, 160);
  // The details face needs room to be readable.
  if (details) box = { w: Math.max(box.w, 300), h: Math.max(box.h, 196) };
  const panelW = Math.min(view.w * 0.92, Math.max(400, box.w + 40));
  const action = 'w-full h-[44px] rounded-[14px] border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.08]';
  const addTag = () => {
    const v = draft.trim();
    if (v && !tags.includes(v) && onTags) onTags(file, [...tags, v].slice(0, 12));
    setDraft(''); setAdding(false);
  };

  const loading = <span role="status" className="text-xs opacity-65">Loading preview…</span>;
  const unavailable = <div className="grid justify-items-center gap-2 text-sm"><Icon size={24} />
    <span>{isAudio ? 'Audio file' : media.error || brokenImage ? 'Preview unavailable' : label.toUpperCase()}</span>
  </div>;
  const preview = <div className="flex size-full items-center justify-center overflow-hidden">
    {isPdf ? <Suspense fallback={loading}><PdfPreview url={previewUrl} compact /></Suspense>
      : isText ? (media.text !== undefined
        ? <pre className="m-0 size-full overflow-hidden whitespace-pre-wrap break-words p-3 text-left font-mono text-[11px] leading-relaxed">{media.text || 'Empty file'}</pre>
        : media.error ? unavailable : loading)
      : source && source !== brokenImage ? <img src={source} alt={kindWord === 'video' ? 'Video thumbnail' : 'Image preview'}
          draggable={false} onError={() => setBrokenImage(source)}
          onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth) setNatural({ w: i.naturalWidth, h: i.naturalHeight }); }}
          className="pointer-events-none size-full object-contain" />
      : (kindWord === 'video' || kindWord === 'image') && !media.error && !brokenImage ? loading : unavailable}
  </div>;

  return (
    <motion.aside
      key={file.slug || file.id}
      initial={{ opacity: 0, scale: 0.94, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: 6 }}
      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      aria-label={`Quick Look: ${name}`}
      onClick={(e) => e.stopPropagation()}
      style={{ width: panelW }}
      className="relative max-h-[88dvh] overflow-y-auto flex flex-col gap-3.5 vb-drop-surface p-5 rounded-[24px] border border-black/[0.1] dark:border-white/[0.14] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] text-black dark:text-white"
    >
      <FadeContent trigger="mount" duration={0.22} initialOpacity={0.88} className="flex flex-col gap-3">
      <div className="flex items-center gap-2.5">
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <strong className="font-medium text-[15.5px] truncate">{name}</strong>
          <span className="text-[12.5px] text-black/52 dark:text-white/52">{dropSize(file)}</span>
        </span>
        <IconAction type="button" autoFocus onClick={onClose} aria-label="Close Quick Look" className="w-10 h-10 rounded-[12px] flex items-center justify-center bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.1] dark:hover:bg-white/[0.12]"><X size={14} /></IconAction>
      </div>

      <FlipCard className="vb-peek-flip" flipped={details} onFlipChange={setDetails} flipOnClick draggable
        tilt tiltMax={2} glare glareOpacity={0.1} shadow hoverScale={1} radius={16}
        width={box.w} height={box.h} dragDistance={Math.max(box.w, box.h) * 2.4}
        ariaLabel={details ? 'Flip to preview' : 'Flip to file details'}
        background="var(--vb-drop-bg)" color="var(--vb-drop-ink)"
        front={preview}
        back={<dl className="px-3 py-1.5">
          {rows.map(([key, value]) => (
            <div key={key} className="flex justify-between gap-3 py-1 text-[13px]">
              <dt className="opacity-60">{key}</dt>
              <dd className="truncate text-right">{value}</dd>
            </div>
          ))}
        </dl>} />
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((t) => (
          <button key={t} type="button" disabled={!onTags} onClick={() => onTags?.(file, tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`}
            className="text-[12px] px-2.5 py-1 rounded-full border border-black/14 dark:border-white/14 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]">{t}</button>
        ))}
        {onTags && (adding ? (
          <input autoFocus value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} onBlur={addTag}
            onKeyDown={(e) => { if (e.key === 'Enter') addTag(); if (e.key === 'Escape') { e.stopPropagation(); setDraft(''); setAdding(false); } }}
            aria-label="New tag" className="text-[12px] w-24 px-2.5 py-1 rounded-full border border-dashed border-black/25 dark:border-white/25 bg-transparent" />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="text-[12px] px-2.5 py-1 rounded-full border border-dashed border-black/25 dark:border-white/25 text-black/60 dark:text-white/60">+ tag</button>
        ))}
        <span className="ml-auto text-[11.5px] text-black/45 dark:text-white/45">Click the preview to flip for details · Space closes</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="mr-auto text-[14px] text-black/55 dark:text-white/55 tabular">{dropSize(file)} · {rows[0]?.[1] ?? label}</span>
        {!file.shared_with_me && <IconAction type="button" onClick={() => openShareDialog({ slug: file.slug || file.id, name, storage_mode: file.storage_mode })} aria-label="Share" title="Share" className={`${action} !w-11`}><UserPlus size={17} /></IconAction>}
        {linkOpens(file) && <IconAction type="button" onClick={() => onCopyLink(file)} aria-label="Copy share link" title="Copy share link" className={`${action} !w-11`}><LinkIcon size={17} /></IconAction>}
        <IconAction type="button" onClick={() => onDownload(file)} aria-label="Download" title="Download" disabled={file.type === 'note'} className={`${action} !w-11 disabled:opacity-40`}><Download size={17} /></IconAction>
        <IconAction type="button" onClick={() => onStar(file)} aria-label={file.starred ? 'Remove star' : 'Star'} aria-pressed={!!file.starred} title={file.starred ? 'Remove star' : 'Star'} className={`${action} !w-11`}>
          <Star size={17} className={file.starred ? 'fill-current' : ''} />
        </IconAction>
        <button type="button" onClick={() => onOpen(file)}
          className="h-11 px-5 rounded-[14px] inline-flex items-center gap-2 text-[14.5px] font-semibold text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105">
          Open file <ArrowRight size={15} />
        </button>
      </div>
      </FadeContent>
    </motion.aside>
  );
}

export default DropPeek;

