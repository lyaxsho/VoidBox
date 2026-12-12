import { trashRequest } from '../lib/trash';
import { Atmosphere } from './approved/atmosphere';
import { IconAction, DeleteHold, PrimaryAction } from './approved/controls';
import CopyChip from './CopyChip';
import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Download, Clock, Code, Eye, QrCode, X, AlertTriangle, Plus, File as FileIcon, Link as LinkIcon, Star, Database, Calendar, Lock, Globe, UserPlus } from './icons';
import { QRCodeSVG } from 'qrcode.react';
import MediaPreview from './MediaPreview';
import { FileItem, PageType } from '../types';
import PreviewSkeleton from './PreviewSkeleton';
import { AccessLine, openShareDialog, SHARE_CHANGED_EVENT } from './ShareDialog';
import { getDownloadUrl, triggerNativeDownload, trackDownloadProgress, shareOrCopy, BASE_URL, getActiveDownload, unsubscribeDownloadProgress, authHeader, NoAccessError } from '../lib/api';
import { getCachedFileInfo, getCachedNoteContent, getCachedZipList, peekFileInfo, peekNoteContent, invalidatePreviewCache, invalidateFileInfo, peekPreviewUrl, getCachedPreviewUrl } from '../lib/previewCache';
import { useToast } from './Toast';
import type { User } from '../hooks/useAuth';
import { EXPIRY_PRESETS, computeExpiryAt, getMinDateTimeString, type ExpiryPreset } from '../lib/expiryUtils';
import { formatSize } from './DropsList';

const PdfPreview = lazy(() => import('./PdfPreview'));
import { ArchiveView, CsvView, DocxView, FontView, HeicView, Note, SheetView, SniffView } from './FileViewers';
import { ZIP_LIKE } from '../lib/zipList';
const CodeBlock = lazy(() => import('./CodeBlock'));

function DeleteButton({ slug, onDeleted }: { slug: string; fileName?: string; onDeleted: () => void; theme: 'dark' | 'light' }) {
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);

  const doDelete = async () => {
    setDeleting(true);
    try {
      const operation = crypto.randomUUID();
      const result = await trashRequest<{ moved: string[] }>('', { slugs: [slug], operation });
      if (!result.moved.length) throw new Error('File could not be moved to Trash');
      sessionStorage.setItem('voidbox-trash-undo', JSON.stringify({ operation, count: 1, expiresAt: Date.now() + 10000 }));
      invalidatePreviewCache(slug);
      onDeleted();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not move file to Trash');
    } finally { setDeleting(false); }
  };

  return <DeleteHold disabled={deleting} doneLabel="Moved" onHold={() => void doDelete()}>Hold to move to Trash</DeleteHold>;
}

const CODE_EXTS = new Set([
  'md','markdown','html','htm','css','scss','less','sass',
  'js','jsx','ts','tsx','mjs','cjs',
  'py','rb','go','rs','java','kt','swift',
  'c','h','cpp','cc','cxx','hpp','cs','m','mm',
  'php','sh','bash','zsh','fish','sql',
  'json','xml','yaml','yml','toml','ini','env','conf','log',
  'r','lua','pl','vim','dockerfile','makefile',
]);

function getFileExt(name: string | undefined): string {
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

function isCodeFile(fileInfo: any): boolean {
  if (!fileInfo) return false;
  if (CODE_EXTS.has(getFileExt(fileInfo.name))) return true;
  return isCodeMimetype(fileInfo.mimetype);
}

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

function getPrismLang(ext: string): string {
  const lang = EXT_TO_PRISM_LANG[ext.toLowerCase()] || 'text';
  // Prism's markdown grammar breaks table rendering (pipes display block). Use plain text in source view —
  // the Preview toggle still renders markdown properly.
  if (lang === 'markdown') return 'text';
  return lang;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Minimal markdown → HTML (headings, bold, italic, code, lists, links, code blocks).
function renderMarkdown(md: string): string {
  let html = escapeHtml(md);
  // Fenced code blocks
  html = html.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_m, _lang, code) =>
    `<pre class="md-code"><code>${code}</code></pre>`);
  // Headings
  html = html.replace(/^###### (.+)$/gm, '<h6>$1</h6>');
  html = html.replace(/^##### (.+)$/gm, '<h5>$1</h5>');
  html = html.replace(/^#### (.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  // Inline code
  html = html.replace(/`([^`\n]+?)`/g, '<code>$1</code>');
  // Bold + italic
  html = html.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|\W)\*([^*\n]+?)\*(?=\W|$)/g, '$1<em>$2</em>');
  // Links
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  // Blockquotes
  html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
  // Lists
  html = html.replace(/^[\-\*] (.+)$/gm, '§li§$1§/li§');
  html = html.replace(/(?:§li§[^§]+§\/li§\n?)+/g, (m) =>
    '<ul>' + m.replace(/§li§/g, '<li>').replace(/§\/li§/g, '</li>') + '</ul>');
  // Paragraphs
  return html.split(/\n{2,}/).map((block) => {
    const t = block.trim();
    if (!t) return '';
    if (/^<(h\d|ul|ol|pre|blockquote|p|table)/.test(t)) return t;
    return '<p>' + t.replace(/\n/g, '<br/>') + '</p>';
  }).join('\n');
}


/** Phones often upload with an empty or generic type (HEIC, MKV, files from other apps). Guess from the name so they still preview. */
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', ogv: 'video/ogg',
  avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg', mts: 'video/mp2t', m2ts: 'video/mp2t',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain',
};
function withMime<T extends { name?: string; mimetype?: string } | null | undefined>(info: T): T {
  if (!info || (info.mimetype && info.mimetype !== 'application/octet-stream')) return info;
  const guess = MIME_BY_EXT[getFileExt(info.name)];
  return guess ? { ...info, mimetype: guess } : info;
}

/** Notes made in VoidBox (and small extension-less text) get the note layout; other text files
 *  use the text card, which reads only the first 2 MB. */
function isNoteLike(info: any, file: any): boolean {
  if (info?.mimetype !== 'text/plain') return false;
  if (file?.type === 'note') return true;
  return !/\.[a-z0-9]{1,8}$/i.test(info.name || "") && (info.size || 0) <= 2 * 1024 * 1024;
}

/** Files up to this size are fetched whole into a blob (cached, instant re-open). */
const BLOB_PREVIEW_MAX = 20 * 1024 * 1024;

/** Largest file previewed inline, by type. Video, audio, images and PDFs stream from the server
 *  (PDF.js reads ranges), archives read only their index, text shows its first 2 MB: no cap.
 *  Only formats parsed whole in the browser have one. */
const WHOLE_FILE_MAX: Record<string, number> = { docx: 30 * 1024 * 1024, xlsx: 30 * 1024 * 1024, font: 20 * 1024 * 1024, heic: 60 * 1024 * 1024 };
function previewKind(info: { name?: string; mimetype?: string } | null | undefined): string {
  if (!info) return 'none';
  const ext = getFileExt(info.name);
  const mime = info.mimetype || '';
  if (/^(heic|heif)$/.test(ext) || /image\/hei[cf]/.test(mime)) return 'heic';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  if (/^(csv|tsv)$/.test(ext) || mime === 'text/csv') return 'csv';
  if (/^(ttf|otf|woff2?)$/.test(ext) || mime.startsWith('font/')) return 'font';
  if (mime === 'application/zip' || mime === 'application/x-zip-compressed' || ZIP_LIKE.test(info.name || '')) return 'archive';
  return 'other';
}
function previewLimit(mimetype?: string, name?: string): number {
  return WHOLE_FILE_MAX[previewKind({ mimetype, name })] ?? Infinity;
}
function normalizeChannelId(id: number | string | null | undefined): number | null {
  if (id == null) return null;
  let s = id.toString().trim();
  if (s.startsWith('-100')) {
    s = s.substring(4);
  } else if (s.startsWith('100')) {
    s = s.substring(3);
  } else if (s.startsWith('-')) {
    s = s.substring(1);
  }
  const num = Number(s);
  return isNaN(num) ? null : num;
}

interface FilePreviewPageProps {
  file: FileItem;
  onPageChange: (page: PageType) => void;
  theme: 'dark' | 'light';
  user?: User | null;
  folders?: string[];
  onOpenFolder?: (folder: string) => void;
  onUpdateFile?: (slug: string, patch: Partial<Pick<FileItem, 'folder' | 'tags' | 'starred'>>) => Promise<void>;
  onRefresh?: () => void;
}

const FilePreviewPage: React.FC<FilePreviewPageProps> = ({ file, onPageChange, theme, user, folders = [], onOpenFolder, onUpdateFile, onRefresh }) => {
  const toast = useToast();
  const [editor, setEditor] = useState<'tags' | 'folder' | 'expiry' | null>(null);
  const [tag, setTag] = useState('');
  const [expiryChoice, setExpiryChoice] = useState<ExpiryPreset['value']>('none');
  const [expiryDate, setExpiryDate] = useState('');
  const [saving, setSaving] = useState(false);
  const initialSlug = (file as any).slug || file.id;
  const cachedInfo = peekFileInfo(initialSlug);
  const cachedNote = peekNoteContent(initialSlug);

  const [fileInfo, setFileInfoRaw] = useState<any>(() => withMime(cachedInfo));
  const setFileInfo = useCallback((next: any) => {
    setFileInfoRaw((prev: any) => withMime(typeof next === 'function' ? next(prev) : next));
  }, []);
  const [loading, setLoading] = useState(!cachedInfo);
  const [error, setError] = useState<string | null>(null);
  /** Restricted drop this visitor can't open: 'out' = signed out, 'in' = signed in without access. */
  const [noAccess, setNoAccess] = useState<'out' | 'in' | null>(null);
  const [noteContent, setNoteContent] = useState<string | null>(cachedNote);
  const [noteLoading, setNoteLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const cachedPreviewUrl = peekPreviewUrl(initialSlug);
  const [previewUrl, setPreviewUrl] = useState<string | null>(cachedPreviewUrl);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [logoDataUrl, setLogoDataUrl] = useState<string>('/light.png');
  const [showLinkToast, setShowLinkToast] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [codeContent, setCodeContent] = useState<string | null>(cachedNote);
  const [codeLoading, setCodeLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'source' | 'rendered'>('source');
  // Phones wrap long code lines instead of scrolling sideways.
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ── Background upload progress ────────────────────────────────────────────────────────────
  type TgStatus = 'pending' | 'uploading' | 'done' | 'failed';
  const [tgStatus, setTgStatus] = useState<TgStatus>(
    (fileInfo?.tg_upload_status as TgStatus) ?? 'done'
  );
  const [bgProgress, setBgProgress] = useState<{ processedBytes: number; totalBytes: number; done: boolean } | null>(null);
  const [bgStartTime, setBgStartTime] = useState<number | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [hasAutoMinimized, setHasAutoMinimized] = useState(false);

  const isSecure = fileInfo?.storage_mode === 'secure';
  // Sharing (Drive-style): the server says who this visitor is to the drop and who can open it.
  const isOwner = fileInfo?.role === 'owner';
  const [shareOverride, setShareOverride] = useState<{ access: 'restricted' | 'link'; count: number } | null>(null);
  const shareAccess: 'restricted' | 'link' = shareOverride?.access ?? fileInfo?.access ?? (isSecure ? 'restricted' : 'link');
  const sharedCount = shareOverride?.count ?? fileInfo?.shared_count ?? 0;
  useEffect(() => {
    const slug = (file as any).slug || file.id;
    const onChanged = (e: Event) => {
      const { slug: changed, state } = (e as CustomEvent).detail;
      if (changed !== slug) return;
      invalidateFileInfo(slug);
      setShareOverride({ access: state.access, count: state.people.length });
    };
    window.addEventListener(SHARE_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(SHARE_CHANGED_EVENT, onChanged);
  }, [file]);
  const fileChannelId = fileInfo?.channel_id;
  const userChannelId = user?.channel_id;
  const userChannelIds = user ? (user.channel_ids ?? (user.channel_id != null ? [user.channel_id] : [])) : [];

  const fileChannelIdNorm = normalizeChannelId(fileChannelId);
  const userChannelIdNorm = normalizeChannelId(userChannelId);
  const userChannelIdsNorms = userChannelIds
    .map((id) => normalizeChannelId(id))
    .filter((id): id is number => id !== null);

  // The server now decides who may open a drop (sharing) and reads Secure drops with the owner's
  // session, so a viewer's own Telegram doesn't matter. This check only covers old API answers.
  const isChannelMismatch = !fileInfo?.role && isSecure && (
    !user ||
    !user.telegram_linked ||
    (fileChannelIdNorm != null &&
      fileChannelIdNorm !== userChannelIdNorm &&
      !userChannelIdsNorms.includes(fileChannelIdNorm))
  );

  // Auto-minimize after 5 seconds
  useEffect(() => {
    if ((tgStatus === 'pending' || tgStatus === 'uploading') && !hasAutoMinimized) {
      const timer = setTimeout(() => {
        setIsMinimized(true);
        setHasAutoMinimized(true);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [tgStatus, hasAutoMinimized]);

  // Poll /upload-progress when a background upload is in-flight
  useEffect(() => {
    if (tgStatus === 'done' || tgStatus === 'failed') return;
    const uploadId = fileInfo?.bg_upload_id;
    if (!uploadId) return;
    setBgStartTime(t => t ?? Date.now());
    let active = true;
    const poll = async () => {
      try {
        const r = await fetch(`${BASE_URL}/upload-progress/${uploadId}`);
        if (!r.ok || !active) return;
        const data = await r.json();
        setBgProgress({ processedBytes: data.processedBytes, totalBytes: data.totalBytes, done: data.done });
        if (data.done) {
          setTgStatus('done');
          active = false;
          // Refresh fileInfo to get tg_upload_status=done from server
          const slug = (file as any).slug || file.id;
          fetch(`${BASE_URL}/file/${slug}`, { headers: authHeader() })
            .then(r => {
              if (!r.ok) throw new Error(`Server responded with ${r.status}`);
              return r.json();
            })
            .then(info => setFileInfo(info))
            .catch(err => console.error('refresh fileInfo failed', err));
        }
      } catch {}
    };
    poll();
    const interval = setInterval(() => { if (active) poll(); }, 1500);
    return () => { active = false; clearInterval(interval); };
  }, [tgStatus, fileInfo?.bg_upload_id, file]);

  // Keep tgStatus in sync when fileInfo loads/changes
  useEffect(() => {
    if (fileInfo?.tg_upload_status) {
      setTgStatus(fileInfo.tg_upload_status as TgStatus);
    }
  }, [fileInfo?.tg_upload_status]);

  function formatBgSpeed(): string {
    if (!bgProgress || !bgStartTime || bgProgress.done || bgProgress.processedBytes <= 0) return '';
    const elapsedS = (Date.now() - bgStartTime) / 1000;
    if (elapsedS < 2) return '';
    const bps = bgProgress.processedBytes / elapsedS;
    return `${formatBgBytes(bps)}/s`;
  }

  function formatBgEta(): string {
    if (!bgProgress || !bgStartTime || bgProgress.done || bgProgress.processedBytes <= 0) return '';
    const elapsedS = (Date.now() - bgStartTime) / 1000;
    if (elapsedS < 5) return 'calculating…';
    const bps = bgProgress.processedBytes / elapsedS;
    const remaining = (bgProgress.totalBytes - bgProgress.processedBytes) / bps;
    if (remaining <= 0) return '';
    if (remaining < 60) return `${Math.round(remaining)}s remaining`;
    return `${Math.floor(remaining / 60)}m ${Math.round(remaining % 60)}s remaining`;
  }

  function formatBgBytes(b: number): string {
    if (b < 1024) return `${b.toFixed(0)} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
    return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  const getBgUploadWarning = (): { msg: string; kind: 'slowspeed' | 'throttle' | 'longtime' } | null => {
    if (tgStatus !== 'pending' && tgStatus !== 'uploading') return null;
    if (!bgProgress || !bgStartTime || bgProgress.done || bgProgress.processedBytes <= 0) return null;

    const elapsedS = (Date.now() - bgStartTime) / 1000;
    if (elapsedS < 8) return null; // wait 8s before showing any warning

    const speedBps = bgProgress.processedBytes / elapsedS;
    if (speedBps <= 0) return null;

    const remainingS = (bgProgress.totalBytes - bgProgress.processedBytes) / speedBps;
    const etaMins = Math.round(remainingS / 60);
    const speedMBps = speedBps / (1024 * 1024);
    const total = bgProgress.totalBytes;

    // Slow speed warning for large files
    if (speedMBps < 3 && total > 100 * 1024 * 1024 && etaMins > 5) {
      return {
        msg: `Speed is low (${formatBgSpeed()}). Upload may take longer than expected.`,
        kind: 'slowspeed',
      };
    }

    // Long time remaining warning — only show when ETA > 12 min
    if (etaMins > 12) {
      return {
        msg: `This Telegram upload will take about ${etaMins} minutes. You can safely close this page.`,
        kind: 'longtime',
      };
    }

    return null;
  };

  useEffect(() => {
    const slug = (file as any).slug || file.id;
    let cancelled = false;
    const cached = peekFileInfo(slug);
    if (cached) {
      setFileInfo(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    getCachedFileInfo(slug)
      .then((info) => { if (!cancelled) setFileInfo(info); })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof NoAccessError) setNoAccess(err.signedIn ? 'in' : 'out');
        else setError('File not found');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [file]);

  // ── Sync with active download progress on mount / file change ─────────────────────────────
  useEffect(() => {
    const slug = (file as any).slug || file.id;
    const active = getActiveDownload(slug);
    
    let activeSync = true;
    const onProgress = (pct: number) => {
      if (activeSync) {
        setDownloadProgress(pct);
      }
    };
    
    if (active) {
      setDownloading(true);
      setDownloadProgress(active.progress);
      
      trackDownloadProgress(slug, onProgress)
        .then(() => {
          if (activeSync) {
            setDownloading(false);
            setDownloadProgress(0);
          }
        })
        .catch((err) => {
          if (activeSync) {
            const msg = err instanceof Error ? err.message : 'Download failed';
            alert(msg);
            setDownloading(false);
            setDownloadProgress(0);
          }
        });
    }

    return () => {
      activeSync = false;
      unsubscribeDownloadProgress(slug, onProgress);
    };
  }, [file]);

  useEffect(() => {
    setPreviewFailed(false);
    if (isChannelMismatch) {
      setPreviewUrl(null);
      return;
    }
    if (!fileInfo || fileInfo.size > previewLimit(fileInfo.mimetype, fileInfo.name)) {
      setPreviewUrl(null);
      return;
    }
    const isMedia = fileInfo.mimetype?.startsWith('image/') ||
                    fileInfo.mimetype?.startsWith('video/') ||
                    fileInfo.mimetype?.startsWith('audio/') ||
                    fileInfo.mimetype === 'application/pdf';
    if (!isMedia) {
      setPreviewUrl(null);
      return;
    }

    const slug = (file as any).slug || file.id;
    // Big files and all audio/video stream straight from the server (the browser fetches
    // ranges as it plays) instead of being downloaded whole into memory first.
    const streamDirect = fileInfo.mimetype?.startsWith('video/') ||
                         fileInfo.mimetype?.startsWith('audio/') ||
                         fileInfo.size > BLOB_PREVIEW_MAX;
    if (streamDirect) {
      setPreviewUrl(getDownloadUrl(slug, { preview: true }));
      return;
    }
    const cached = peekPreviewUrl(slug);
    if (cached) {
      setPreviewUrl(cached);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    getCachedPreviewUrl(slug)
      .then((url) => {
        if (!cancelled) setPreviewUrl(url);
      })
      .catch((err) => {
        console.error('Failed to load cached preview:', err);
        if (!cancelled) setPreviewFailed(true);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fileInfo?.mimetype, fileInfo?.size, initialSlug, isChannelMismatch]);

  useEffect(() => {
    let active = true;
    fetch('/light.png')
      .then((res) => res.blob())
      .then((blob) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (active && typeof reader.result === 'string') {
            setLogoDataUrl(reader.result);
          }
        };
        reader.readAsDataURL(blob);
      })
      .catch((err) => console.error('Failed to convert logo to base64:', err));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isChannelMismatch) {
      setNoteContent(null);
      return;
    }
    if (isNoteLike(fileInfo, file) && fileInfo.download_url) {
      const slug = (file as any).slug || file.id;
      const cached = peekNoteContent(slug);
      if (cached !== null) {
        setNoteContent(cached);
        return;
      }
      let cancelled = false;
      setNoteLoading(true);
      getCachedNoteContent(slug)
        .then((text) => { if (!cancelled) setNoteContent(text); })
        .catch(() => { if (!cancelled) setPreviewFailed(true); })
        .finally(() => { if (!cancelled) setNoteLoading(false); });
      return () => { cancelled = true; };
    } else {
      setNoteContent(null);
    }
  }, [fileInfo, file]);

  // Fetch source for code files (reuses /note-content/ which serves any file as text)
  useEffect(() => {
    if (isChannelMismatch) {
      setCodeContent(null);
      return;
    }
    if (!fileInfo || !isCodeFile(fileInfo)) {
      setCodeContent(null);
      return;
    }
    const slug = (file as any).slug || file.id;
    const cached = peekNoteContent(slug);
    if (cached !== null) {
      setCodeContent(cached);
      return;
    }
    let cancelled = false;
    setCodeLoading(true);
    getCachedNoteContent(slug)
      .then((text) => { if (!cancelled) setCodeContent(text); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setCodeLoading(false); });
    return () => { cancelled = true; };
  }, [fileInfo, file]);

  useEffect(() => {
    if (!fileInfo?.expiry_at) return;
    const now = Date.now();
    const expiryTime = new Date(fileInfo.expiry_at).getTime();
    const timeUntilExpiry = expiryTime - now;

    if (timeUntilExpiry <= 0) {
      onPageChange('library');
      return;
    }

    const id = setTimeout(() => {
      onPageChange('library');
    }, timeUntilExpiry);

    return () => clearTimeout(id);
  }, [fileInfo, onPageChange]);

  // ZIP contents are read from the archive's index by ArchiveView (Range requests); the server
  // listing (whole ZIP, 20 MB cap) is only a fallback for archives the browser can't parse.
  const zipFallback = React.useCallback(() => getCachedZipList((file as any).slug || file.id), [file]);

  const formatDate = (date: string | Date) => {
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(date));
  };

  const copyQRImage = async () => {
    try {
      const svgEl = document.querySelector('#qr-code-svg-wrap svg') as SVGElement | null;
      if (!svgEl) {
        toast.error('QR code element not found');
        return;
      }

      const svgString = new XMLSerializer().serializeToString(svgEl);
      const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const urlApi = typeof window.URL !== 'undefined' ? window.URL : (typeof (window as any).webkitURL !== 'undefined' ? (window as any).webkitURL : null);
      if (!urlApi || typeof urlApi.createObjectURL !== 'function' || typeof urlApi.revokeObjectURL !== 'function') {
        toast.error('QR code copy is not supported in this browser.');
        return;
      }
      const blobURL = urlApi.createObjectURL(svgBlob);

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 240; // 208 + 32 padding
        canvas.height = 240;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          toast.error('Failed to copy QR code');
          return;
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 16, 16, 208, 208);

        canvas.toBlob(async (blob) => {
          if (blob) {
            try {
              await navigator.clipboard.write([
                new ClipboardItem({ 'image/png': blob })
              ]);
              toast.success('QR Code copied as image!');
            } catch (err) {
              console.error('Clipboard write failed:', err);
              toast.error('Clipboard write failed. Try again.');
            }
          }
          urlApi.revokeObjectURL(blobURL);
        }, 'image/png');
      };
      img.onerror = (e) => {
        console.error('Image loading failed:', e);
        toast.error('Failed to convert QR code to image');
        urlApi.revokeObjectURL(blobURL);
      };
      img.src = blobURL;
    } catch (err) {
      console.error('Copy QR image error:', err);
      toast.error('Failed to copy QR code');
    }
  };

  const copyLink = async () => {
    const slug = (file as any).slug || file.id;
    const link = `${window.location.origin}/file/${slug}`;
    const result = await shareOrCopy({
      title: fileInfo?.name || file.name || 'VoidBox file',
      text: 'Shared via VoidBox',
      url: link,
    });
    if (result === 'shared') toast.success('Shared');
    else if (result === 'copied') toast.success('Link copied to clipboard');
    else if (result === 'failed') toast.error('Failed to copy link');
    if (result !== 'failed' && fileInfo?.link_expires_at) {
      setShowLinkToast(true);
      setTimeout(() => setShowLinkToast(false), 5000);
    }
  };

  const handleDownload = async () => {
    if (!fileInfo || downloading || isChannelMismatch) return;
    const slug = (file as any).slug || file.id;

    // One request only: the browser's own download manager shows progress. (A second fetch just
    // to drive a % bar used to download every file twice and halve the speed.)
    setDownloading(true);
    setDownloadProgress(0);
    triggerNativeDownload(slug);
    toast.success('Download started');
    setTimeout(() => setDownloading(false), 2000);
  };

  // Preview rendering
  const tooLargeToPreview = fileInfo ? fileInfo.size > previewLimit(fileInfo.mimetype, fileInfo.name) : false;
  const kind = previewKind(fileInfo);
  const streamUrl = getDownloadUrl((file as any).slug || file.id, { preview: true });
  let preview: React.ReactNode = null;
  const slug = (file as any).slug || file.id;
  if (isChannelMismatch) {
    preview = (
      <div className="mx-auto max-w-lg rounded-2xl border border-neutral-400/20 bg-neutral-500/10 p-5 text-center text-neutral-600 dark:text-neutral-400 mb-6 flex flex-col items-center gap-2">
        <AlertTriangle size={24} className="text-neutral-500" />
        <p className="font-semibold text-sm">Secure File Access Denied</p>
        <p className="text-xs">
          This file is stored in a private Telegram channel that is not linked to your account.
          Preview and download are disabled.
        </p>
      </div>
    );
  } else if (tooLargeToPreview) {
    preview = <Note>This file is too large to open in the browser (over {Math.round(previewLimit(fileInfo?.mimetype, fileInfo?.name) / 1024 / 1024)} MB). Download it to open it.</Note>;
  } else if (previewFailed) {
    preview = <div className="mx-auto px-5 text-center text-neutral-600 dark:text-neutral-400" role="status">This file can't be shown in your browser. Download it to open it in another app.</div>;
  } else if (previewLoading) {
    preview = <div className="mx-auto text-center text-neutral-600 dark:text-neutral-400" role="status">Loading preview…</div>;
  } else if (kind === 'heic') {
    preview = <HeicView url={streamUrl} alt={fileInfo.name} />;
  } else if (kind === 'docx') {
    preview = <DocxView url={streamUrl} />;
  } else if (kind === 'xlsx') {
    preview = <SheetView url={streamUrl} />;
  } else if (kind === 'csv') {
    preview = <CsvView url={streamUrl} name={fileInfo.name} />;
  } else if (kind === 'font') {
    preview = <FontView url={streamUrl} name={fileInfo.name} />;
  } else if (kind === 'archive') {
    preview = <ArchiveView url={streamUrl} size={fileInfo.size} fallback={zipFallback} />;
  } else if (fileInfo?.mimetype?.startsWith('image/')) {
    // The cached blob URL can be revoked under us; retry once from the server before giving up.
    const direct = getDownloadUrl(slug, { preview: true });
    preview = <img src={previewUrl || direct} alt={fileInfo.name}
      onError={() => { if (previewUrl && previewUrl !== direct) setPreviewUrl(direct); else setPreviewFailed(true); }} className={`mx-auto max-w-full h-auto max-h-[70vh] object-contain rounded-xl mb-6${theme === 'dark' ? ' bg-white' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white' } : {}} />;
  } else if (fileInfo?.mimetype?.startsWith('video/')) {
    preview = <video src={previewUrl || getDownloadUrl(slug)} controls className={`mx-auto max-h-96 rounded-xl mb-6${theme === 'dark' ? ' bg-white' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white' } : {}} />;
  } else if (fileInfo?.mimetype?.startsWith('audio/')) {
    preview = (
      <audio controls onError={() => setPreviewFailed(true)} className={`mx-auto w-full max-w-2xl mb-6${theme === 'dark' ? ' bg-white text-black' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white', color: 'black' } : {}}>
        <source src={previewUrl || getDownloadUrl(slug)} type={fileInfo.mimetype} />
        Your browser does not support the audio element.
      </audio>
    );
  } else if (fileInfo?.mimetype === 'application/pdf') {
    const status = <p className="py-12 text-center text-sm" role="status">Loading PDF…</p>;
    preview = previewUrl ? <Suspense fallback={status}><PdfPreview key={previewUrl} url={previewUrl} /></Suspense> : status;
  } else if (fileInfo?.mimetype === 'text/plain' && !isNoteLike(fileInfo, file)) {
    preview = <SniffView url={streamUrl} size={fileInfo.size} />;
  } else if (fileInfo?.mimetype === 'text/plain') {
    preview = noteLoading ? (
      <div className="mx-auto text-center text-neutral-400 mb-6">Loading note...</div>
    ) : (
      (() => {
        if (!noteContent) return null;
        const lines = noteContent.split('\n');
        const title = lines[0];
        const underline = lines[1] && /^[=\-]+$/.test(lines[1]) ? lines[1] : null;
        const rest = underline ? lines.slice(2).join('\n') : lines.slice(1).join('\n');
        return (
          <pre
            className="mx-auto w-full max-w-2xl rounded-2xl mb-6 p-6 overflow-x-auto whitespace-pre-wrap break-words text-left text-base border border-black/10 dark:border-white/10 bg-white text-black dark:bg-[#0b0b0d] dark:text-white"
            style={{ fontFamily: 'Inter, sans-serif' }}
          >
            <div className="text-center">
              <div className="font-semibold text-lg mb-1">{title}</div>
              {underline && <div className="text-center mb-3">{underline}</div>}
            </div>
            {rest}
          </pre>
        );
      })()
    );
  } else if (isCodeFile(fileInfo) && (fileInfo?.size || 0) > BLOB_PREVIEW_MAX) {
    preview = <SniffView url={streamUrl} size={fileInfo.size} />;
  } else if (isCodeFile(fileInfo)) {
    const ext = getFileExt(fileInfo?.name);
    const lang = ext.toUpperCase();
    const canRender = ext === 'md' || ext === 'markdown' || ext === 'html' || ext === 'htm';
    if (codeLoading && !codeContent) {
      preview = <div className="mx-auto text-center text-neutral-400 mb-6">Loading source…</div>;
    } else if (codeContent !== null) {
      const lines = codeContent.split('\n');
      const showRendered = canRender && viewMode === 'rendered';
      preview = (
        <div className="mx-auto w-full max-w-3xl mb-6 rounded-2xl border border-neutral-200 dark:border-white/10 overflow-hidden bg-white dark:bg-[#000000]">
          <div className="flex items-center justify-between px-4 py-2 border-b border-neutral-200 dark:border-white/10 text-xs">
            <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400">
              <Code size={13} />
              <span className="uppercase tracking-wider font-semibold">{lang || 'TEXT'}</span>
              <span className="text-neutral-400 dark:text-neutral-600">·</span>
              <span>{lines.length} lines</span>
            </div>
            {canRender && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setViewMode('source')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
                    viewMode === 'source'
                      ? 'bg-neutral-900 dark:bg-white text-white dark:text-black'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/5'
                  }`}
                >
                  <Code size={12} /> Source
                </button>
                <button
                  onClick={() => setViewMode('rendered')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
                    viewMode === 'rendered'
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
                srcDoc={codeContent}
                sandbox=""
                className="w-full h-[60vh] bg-white"
                title="HTML preview"
              />
            ) : (
              <div
                className="p-6 prose prose-sm dark:prose-invert max-w-none text-neutral-900 dark:text-neutral-100 markdown-body"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(codeContent) }}
              />
            )
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <Suspense fallback={<pre className="m-0 px-4 py-3 text-[13px] leading-[1.55] font-mono whitespace-pre-wrap [overflow-wrap:anywhere] sm:whitespace-pre">{codeContent}</pre>}>
                <CodeBlock code={codeContent} language={getPrismLang(ext)} theme={theme} wrap={narrow} />
              </Suspense>
            </div>
          )}
        </div>
      );
    } else {
      preview = <div className="mx-auto text-center text-neutral-400 mb-6">Failed to load source.</div>;
    }
  } else {
    preview = <SniffView url={streamUrl} size={fileInfo?.size || 0} />;
  }

  const formatLinkExpiry = (dateStr: string) => {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(dateStr));
  };

  const fileName = fileInfo?.name || file.name;
  const shareUrl = new URL('/file/' + slug, window.location.origin).href;
  const canEdit = Boolean(onUpdateFile);
  const isVideoLayout = Boolean(fileInfo?.mimetype?.startsWith('video/')) && !isChannelMismatch;
  const tags = file.tags ?? [];
  async function saveDetails(update: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    try {
      await update();
      setEditor(null);
      setTag('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save file details.');
    } finally {
      setSaving(false);
    }
  }
  async function saveExpiry() {
    const expiry = computeExpiryAt(expiryChoice, expiryDate) ?? null;
    const response = await fetch(`${BASE_URL}/mydrops/${encodeURIComponent(slug)}/expiry`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('voidbox_token') ?? ''}` },
      body: JSON.stringify({ expiry_at: expiry }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Could not change expiry.');
    invalidateFileInfo(slug);
    setFileInfo((info: any) => ({ ...info, expiry_at: result.expiry_at }));
    onRefresh?.();
  }
  const invalidCustomExpiry = expiryChoice === 'custom' && !(new Date(expiryDate).getTime() > Date.now());

  if (loading) return <PreviewSkeleton />;
  if (noAccess) return (
    <section className="min-h-[70vh] flex items-center justify-center px-6">
      <div className="max-w-[380px] text-center flex flex-col items-center gap-3">
        <span className="w-14 h-14 rounded-[18px] grid place-items-center bg-black/[0.05] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.08]"><Lock size={24} /></span>
        <h1 className="font-serif font-normal text-[30px] leading-tight">{noAccess === 'out' ? 'Sign in to open' : 'You need access'}</h1>
        <p className="text-[14px] text-black/60 dark:text-white/60">{noAccess === 'out'
          ? 'This drop is only for people its owner added. Sign in with the email they shared it with.'
          : <>You’re signed in as <b className="font-medium text-black dark:text-white">{user?.email}</b>. Ask the owner to add this email, or switch account.</>}</p>
        {noAccess === 'out'
          ? <PrimaryAction type="button" className="mt-2" onClick={() => window.dispatchEvent(new CustomEvent('vb-open-login'))}>Sign in</PrimaryAction>
          : <button type="button" className="mt-2 h-10 px-4 rounded-xl border border-black/15 dark:border-white/15 text-[13.5px] font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.06]" onClick={() => window.dispatchEvent(new CustomEvent('vb-open-login', { detail: { switchAccount: true } }))}>Switch account</button>}
      </div>
    </section>
  );
  if (error) return <section className="p-8 text-center"><h1 className="font-serif font-normal text-3xl">File unavailable</h1><p role="status" className="mt-3 text-neutral-600 dark:text-neutral-400">{error}</p><button className="vb-primary mt-5" onClick={() => onPageChange('library')}>{user ? 'Back to My Drops' : 'Back to Home'}</button></section>;

  return (
    <>
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      className="relative isolate min-h-screen px-5 py-8 sm:px-8 xl:px-12 xl:py-10 text-black dark:text-white"
    >
      {!user && <Atmosphere kind="share" />}
      <div className="max-w-[1280px] mx-auto">
        {!isVideoLayout && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between gap-2 mb-8"
        >
          <nav aria-label="Breadcrumb" className="min-w-0 flex flex-wrap items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
          <motion.button
            onClick={() => onPageChange('library')}
            className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white transition-colors shrink-0"
            whileHover={{ scale: 1.05, x: -5 }}
            whileTap={{ scale: 0.95 }}
            title="Back to Library"
          >
            <ArrowLeft size={20} />
            <span className="whitespace-nowrap">{user ? 'My Drops' : 'Home'}</span>
          </motion.button>
          {file.folder && onOpenFolder && <><span aria-hidden="true">/</span><button type="button" className="hover:underline" onClick={() => onOpenFolder(file.folder!)}>{file.folder}</button></>}
          <span aria-hidden="true">/</span><span className="truncate min-w-0" aria-current="page">{fileInfo?.name || file.name}</span>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <motion.button
              onClick={handleDownload}
              disabled={downloading || isChannelMismatch}
              className="vb-primary disabled:opacity-50 disabled:cursor-not-allowed" aria-label="Download"
              whileHover={downloading || isChannelMismatch ? {} : { scale: 1.05 }}
              whileTap={downloading || isChannelMismatch ? {} : { scale: 0.95 }}
              title={downloading ? 'Downloading' : isChannelMismatch ? 'Access Denied' : 'Download'}
            >
              {downloading ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  <span className="hidden sm:inline whitespace-nowrap">
                    {downloadProgress > 0 ? `Downloading… ${downloadProgress}%` : 'Downloading…'}
                  </span>
                </>
              ) : (
                <>
                  <Download size={18} />
                  <span className="hidden sm:inline whitespace-nowrap">Download</span>
                </>
              )}
            </motion.button>
          </div>
        </motion.div>
        )}

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className={(tgStatus === 'done') ? 'hidden' : 'mb-4 flex flex-wrap items-center'}
        >
          {(() => {
            const percent = bgProgress && bgProgress.totalBytes > 0
              ? Math.round((bgProgress.processedBytes / bgProgress.totalBytes) * 100)
              : 15;
            return (
              <>
                <div className="flex-1 flex items-center justify-start min-w-0">
                  <AnimatePresence mode="wait">
                    {(tgStatus === 'pending' || tgStatus === 'uploading') && (
                      isMinimized ? (
                        <motion.div
                          key="minimized-widget"
                          initial={{ opacity: 0, scale: 0.8 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.8 }}
                          transition={{ duration: 0.15 }}
                          whileHover={{ scale: 1.05 }}
                          whileTap={{ scale: 0.95 }}
                          onClick={() => setIsMinimized(false)}
                          title="Click to show upload details"
                          className="relative cursor-pointer flex rounded-xl bg-transparent transition-colors shrink-0 shadow-sm overflow-hidden w-[64px] h-[64px] items-center justify-center border border-transparent hover:bg-neutral-100 dark:hover:bg-white/5"
                        >
                          <svg className="absolute inset-0 w-full h-full p-0.5" viewBox="0 0 40 40">
                            <rect
                              x="1.5"
                              y="1.5"
                              width="37"
                              height="37"
                              rx="9"
                              fill="transparent"
                              stroke={theme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}
                              strokeWidth="2"
                            />
                            <rect
                              x="1.5"
                              y="1.5"
                              width="37"
                              height="37"
                              rx="9"
                              fill="transparent"
                              stroke={theme === 'dark' ? '#ffffff' : '#000000'}
                              strokeWidth="2"
                              strokeDasharray="148"
                              strokeDashoffset={148 - (Math.min(100, Math.max(0, percent)) / 100) * 148}
                              strokeLinecap="round"
                              className="transition-all duration-300"
                            />
                          </svg>
                          <svg className="w-6 h-6 text-neutral-900 dark:text-white relative z-10" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M19.9 3.018a.625.625 0 0 0-.616-.017L2.91 10.963a.625.625 0 0 0-.03 1.109l4.57 2.052 1.704 5.253c.121.373.57.518.887.287l2.898-2.115 4.887 3.593a.625.625 0 0 0 .979-.395l4.3-17.2a.625.625 0 0 0-.205-.532zM8.33 13.568l8.36-5.228-6.93 6.136-.31 2.378-.052-1.748-1.068-1.538z"/>
                          </svg>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="maximized-widget"
                          initial={{ opacity: 0, filter: "blur(4px)", scale: 0.95 }}
                          animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
                          exit={{ opacity: 0, filter: "blur(4px)", scale: 0.95 }}
                          transition={{ duration: 0.15 }}
                          className="relative flex rounded-xl bg-transparent border border-neutral-200 dark:border-white/10 shrink-0 shadow-sm overflow-hidden w-auto min-w-[320px] max-w-full min-h-[64px] items-center justify-between px-5 py-2 gap-4"
                        >
                          <div className="flex items-center gap-4 shrink min-w-0 flex-1 select-none">
                            <div className="flex items-center justify-center shrink-0">
                              <svg className="w-6 h-6 text-neutral-900 dark:text-white" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M19.9 3.018a.625.625 0 0 0-.616-.017L2.91 10.963a.625.625 0 0 0-.03 1.109l4.57 2.052 1.704 5.253c.121.373.57.518.887.287l2.898-2.115 4.887 3.593a.625.625 0 0 0 .979-.395l4.3-17.2a.625.625 0 0 0-.205-.532zM8.33 13.568l8.36-5.228-6.93 6.136-.31 2.378-.052-1.748-1.068-1.538z"/>
                              </svg>
                            </div>

                            <div className="min-w-0 shrink flex-1 pr-2 flex flex-col justify-center py-1 overflow-hidden">
                              <AnimatePresence mode="wait">
                                {getBgUploadWarning() ? (
                                  <motion.div 
                                    key="warning" 
                                    initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }} 
                                    transition={{ duration: 0.15 }}
                                    className="text-sm font-semibold truncate text-neutral-600 dark:text-neutral-400 cursor-pointer"
                                    onClick={(e) => { e.stopPropagation(); toast.error(getBgUploadWarning()?.msg || ''); }}
                                    title="Tap to read full warning"
                                  >
                                    <AlertTriangle size={14} className="inline-block mr-1.5 mb-0.5" />
                                    {getBgUploadWarning()?.msg}
                                  </motion.div>
                                ) : (
                                  <motion.div 
                                    key="normal" 
                                    initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }} 
                                    transition={{ duration: 0.15 }}
                                    className="text-sm font-semibold truncate text-neutral-900 dark:text-white"
                                  >
                                    Uploading to Telegram…
                                  </motion.div>
                                )}
                              </AnimatePresence>
                              
                              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono mt-0.5 flex gap-1.5 items-center flex-wrap">
                                <span>{percent}%</span>
                                {formatBgSpeed() && <span>• {formatBgSpeed()}</span>}
                                {formatBgEta() && <span>• {formatBgEta()}</span>}
                              </div>
                            </div>

                            <div className="w-16 sm:w-20 h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden shrink-0">
                              <div
                                className="h-full bg-black dark:bg-white transition-all duration-300"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </div>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsMinimized(true);
                            }}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200 dark:hover:bg-white/10 transition-all shrink-0"
                            title="Minimize"
                          >
                            <X size={16} />
                          </button>
                        </motion.div>
                      )
                    )}

                    {tgStatus === 'failed' && (
                      <motion.div
                        key="failed-widget"
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="flex items-center gap-2 rounded-xl bg-neutral-50 dark:bg-neutral-950/20 border border-neutral-200 dark:border-neutral-900/50 px-4 h-[64px] text-sm font-medium text-neutral-600 dark:text-neutral-400 shrink-0 cursor-help"
                        title="Upload to Telegram failed. However, your file is safe and downloadable from VoidBox."
                      >
                        <AlertTriangle size={16} className="shrink-0" />
                        <span>Telegram Upload Failed</span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </>
            );
          })()}
        </motion.div>

        {isVideoLayout ? (
          <MediaPreview
            file={file}
            src={previewUrl || getDownloadUrl(slug, { preview: true })}
            fileName={fileName}
            sizeText={formatSize(fileInfo?.size ?? file.size)}
            addedText={fileInfo?.created_at ? formatDate(fileInfo.created_at) : '—'}
            expiresText={fileInfo?.expiry_at ? formatDate(fileInfo.expiry_at) : 'Never'}
            shareUrl={shareUrl}
            isSecure={isSecure}
            accessLine={<AccessLine access={shareAccess} sharedCount={sharedCount} role={fileInfo?.role} />}
            onShare={isOwner ? () => openShareDialog({ slug, name: fileName, storage_mode: fileInfo?.storage_mode }) : undefined}
            canEdit={canEdit}
            saving={saving}
            downloading={downloading}
            downloadProgress={downloadProgress}
            backLabel={user ? 'My Drops' : 'Home'}
            onBack={() => onPageChange('library')}
            onOpenFolder={onOpenFolder}
            onStar={() => void saveDetails(() => onUpdateFile!(slug, { starred: !file.starred }))}
            onTags={(next) => void saveDetails(() => onUpdateFile!(slug, { tags: next }))}
            onCopyLink={copyLink}
            onShowQR={() => setShowQR(true)}
            onDownload={handleDownload}
            onChangeExpiry={canEdit ? () => setEditor(editor === 'expiry' ? null : 'expiry') : undefined}
            expiryEditor={editor === 'expiry' ? (
              <form className="vb-glass rounded-2xl p-3 mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (!invalidCustomExpiry) void saveDetails(saveExpiry); }}>
                <label className="block text-xs font-medium">Delete after
                  <select className="vb-field mt-1" value={expiryChoice} onChange={(e) => setExpiryChoice(e.target.value as ExpiryPreset['value'])}>
                    <option value="none">Never</option>
                    {EXPIRY_PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
                  </select>
                </label>
                {expiryChoice === 'custom' && <input aria-label="Custom expiry" type="datetime-local" className="vb-field" min={getMinDateTimeString()} value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />}
                <button className="vb-primary" disabled={saving || invalidCustomExpiry}>Save expiry</button>
              </form>
            ) : null}
            moreMenu={canEdit ? (
              <>
                <label className="block px-3 pt-2 pb-1.5 text-[12px] text-black/55 dark:text-white/55">Move to folder
                  <select aria-label="Move to folder" className="vb-field mt-1 !h-9 !text-[13px]" disabled={saving} value={file.folder ?? ''} onChange={(e) => { const folder = e.target.value; void saveDetails(() => onUpdateFile!(slug, { folder })); }}>
                    <option value="">No folder</option>
                    {folders.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </label>
                <div className="px-1.5 pb-1"><DeleteButton slug={slug} fileName={fileName} onDeleted={() => { onRefresh?.(); onPageChange('library'); }} theme={theme} /></div>
              </>
            ) : null}
          />
        ) : (
        <div className="grid items-start gap-6 xl:gap-7 lg:grid-cols-[minmax(0,1fr)_380px]">
          <section aria-label="File viewer" className="rounded-[26px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] min-w-0 overflow-hidden">
            <div className="flex items-center gap-3.5 px-5 py-4 border-b border-black/[0.07] dark:border-white/[0.07]">
              <span className="w-11 h-11 flex-none rounded-xl flex items-center justify-center bg-black/[0.05] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08]"><FileIcon size={19} /></span>
              <span className="flex flex-col min-w-0">
                <strong className="font-medium text-[16px] truncate">{fileName}</strong>
                <span className="text-[13px] text-black/55 dark:text-white/55 truncate tabular">
                  {(fileName.split('.').pop() || 'file').toUpperCase()} · {formatSize(fileInfo?.size ?? file.size)}{fileInfo?.created_at ? ` · added ${formatDate(fileInfo.created_at)}` : ''}
                </span>
              </span>
              <span className="ml-auto flex items-center gap-1">
                <IconAction type="button" onClick={copyLink} aria-label="Copy share link" title="Copy share link" className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"><LinkIcon size={18} /></IconAction>
                {canEdit && (
                  <IconAction type="button" disabled={saving} onClick={() => void saveDetails(() => onUpdateFile!(slug, { starred: !file.starred }))} aria-pressed={!!file.starred} aria-label={file.starred ? 'Remove star' : 'Star'} title={file.starred ? 'Remove star' : 'Star'} className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-black/[0.05] dark:hover:bg-white/[0.07]">
                    <Star size={18} className={file.starred ? 'fill-current' : ''} />
                  </IconAction>
                )}
                <button type="button" onClick={() => setShowQR(true)} aria-label="Show QR code" title="QR code" className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"><QrCode size={18} /></button>
              </span>
            </div>
            <div className="p-4 sm:p-5 min-h-[520px] flex flex-col justify-center">
              {preview ?? <div className="flex flex-col items-center gap-3 py-12 text-black/55 dark:text-white/55"><FileIcon size={34} /><p>Preview unavailable for this file.</p></div>}
            </div>
          </section>

          <aside aria-label="File details" className="min-w-0 flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <h1 className="font-serif font-normal text-[34px] xl:text-[38px] leading-[1.06] tracking-[-0.02em] [overflow-wrap:anywhere]">{fileName}</h1>
              {file.notes && <p className="text-[15px] leading-relaxed text-black/60 dark:text-white/60 whitespace-pre-wrap break-words">{file.notes}</p>}
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2 items-center">
                {tags.map((value) => (
                  <IconAction disabled={saving} key={value} type="button" aria-label={`Remove tag ${value}`}
                    className="h-[34px] px-3.5 rounded-full border border-black/12 dark:border-white/14 bg-black/[0.02] dark:bg-white/[0.04] text-[13.5px] inline-flex items-center gap-1.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    onClick={() => void saveDetails(() => onUpdateFile!(slug, { tags: tags.filter((current) => current !== value) }))}>{value}<X size={12} className="opacity-60" /></IconAction>
                ))}
                {tags.length < 12 && <IconAction type="button" aria-label="Add tag" className="w-[34px] h-[34px] rounded-full border border-dashed border-black/25 dark:border-white/25 flex items-center justify-center hover:bg-black/[0.04] dark:hover:bg-white/[0.06]" onClick={() => setEditor(editor === 'tags' ? null : 'tags')}><Plus size={15} /></IconAction>}
              </div>
            )}
            {editor === 'tags' && (
              <form className="flex gap-2 -mt-2" onSubmit={(e) => {
                e.preventDefault();
                const value = tag.trim();
                if (!value || tags.includes(value)) return;
                void saveDetails(() => onUpdateFile!(slug, { tags: [...tags, value] }));
              }}>
                <input aria-label="New tag" autoFocus className="vb-field" maxLength={60} value={tag} onChange={(e) => setTag(e.target.value)} />
                <button className="vb-primary" disabled={saving || !tag.trim() || tags.includes(tag.trim())}>Add</button>
              </form>
            )}
            <dl className="border-y border-black/[0.08] dark:border-white/[0.08] py-2 text-[14.5px]">
              {([
                [FileIcon, 'Type', fileInfo?.mimetype || file.mimetype || 'Unknown'],
                [Database, 'Size', formatSize(fileInfo?.size ?? file.size)],
                [Calendar, 'Added', fileInfo?.created_at ? formatDate(fileInfo.created_at) : '—'],
                [isSecure ? Lock : Database, 'Stored', isSecure ? 'Secure, your Telegram' : 'Standard, VoidBox’s channel'],
                [Clock, 'Expires', fileInfo?.expiry_at ? formatDate(fileInfo.expiry_at) : 'Never'],
                [Download, 'Downloads', String(fileInfo?.download_count ?? 0)],
              ] as [React.ComponentType<any>, string, string][]).map(([Icon, label, value]) => (
                <div key={label} className="grid grid-cols-[22px_100px_minmax(0,1fr)] items-center gap-2.5 py-2">
                  <Icon size={16} className="text-black/50 dark:text-white/50" />
                  <dt className="text-black/55 dark:text-white/55">{label}</dt>
                  <dd className="min-w-0 break-words flex items-center gap-2.5">{value}
                    {label === 'Expires' && canEdit && <button type="button" className="text-[13.5px] text-[#8f86e6] dark:text-[#cfc9ff] hover:underline" onClick={() => setEditor(editor === 'expiry' ? null : 'expiry')}>Change</button>}
                  </dd>
                </div>
              ))}
            </dl>
            {editor === 'expiry' && (
              <form className="vb-glass rounded-2xl p-3 -mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (!invalidCustomExpiry) void saveDetails(saveExpiry); }}>
                <label className="block text-xs font-medium">Delete after
                  <select className="vb-field mt-1" value={expiryChoice} onChange={(e) => setExpiryChoice(e.target.value as ExpiryPreset['value'])}>
                    <option value="none">Never</option>
                    {EXPIRY_PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
                  </select>
                </label>
                {expiryChoice === 'custom' && <input aria-label="Custom expiry" type="datetime-local" className="vb-field" min={getMinDateTimeString()} value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />}
                <button className="vb-primary" disabled={saving || invalidCustomExpiry}>Save expiry</button>
              </form>
            )}

            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-serif font-normal text-[24px] leading-none">Share</h2>
                {isOwner && <PrimaryAction type="button" className="vb-share-btn" onClick={() => openShareDialog({ slug, name: fileName, storage_mode: fileInfo?.storage_mode })}><UserPlus size={15} />Share</PrimaryAction>}
              </div>
              <div className="h-12 rounded-[15px] border border-black/[0.09] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.04] flex items-center gap-2.5 pl-3.5 pr-1.5 text-[14px]">
                <LinkIcon size={16} className="flex-none text-black/55 dark:text-white/55" />
                <span className="flex-1 min-w-0 truncate" title={shareUrl}>{shareUrl.replace(/^https?:\/\//, '')}</span>
                <CopyChip onCopy={copyLink} />
              </div>
              <AccessLine access={shareAccess} sharedCount={sharedCount} role={fileInfo?.role} />
            </div>

            {canEdit && (
              <div className="rounded-[24px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] p-4 flex items-center gap-4">
                <svg aria-hidden="true" width="96" height="70" viewBox="0 0 190 130" className="flex-none"><defs><linearGradient id="vbpv-f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2e2f35" /><stop offset="1" stopColor="#121214" /></linearGradient><radialGradient id="vbpv-g" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#e6e3ff" stopOpacity=".8" /><stop offset="1" stopColor="#e6e3ff" stopOpacity="0" /></radialGradient></defs><path d="M40 18h46l12 12h62a8 8 0 0 1 8 8v80H32V26a8 8 0 0 1 8-8z" fill="url(#vbpv-f)" /><ellipse cx="100" cy="50" rx="56" ry="10" fill="url(#vbpv-g)" /><path d="M14 52h58l12-12h88a8 8 0 0 1 8 9l-10 72H24z" fill="url(#vbpv-f)" stroke="rgba(255,255,255,.4)" /></svg>
                <span className="flex flex-col gap-1.5 min-w-0">
                  <strong className="font-medium text-[15.5px] truncate">{file.folder ? `In ${file.folder}` : 'Not in a folder'}</strong>
                  {editor === 'folder' ? (
                    <select aria-label="Destination folder" className="vb-field" disabled={saving} value={file.folder ?? ''} onChange={(e) => { const folder = e.target.value; void saveDetails(() => onUpdateFile!(slug, { folder })); }}>
                      <option value="">No folder</option>
                      {folders.map((folder) => <option key={folder} value={folder}>{folder}</option>)}
                    </select>
                  ) : (
                    <button type="button" className="text-left text-[13.5px] text-[#8f86e6] dark:text-[#cfc9ff] hover:underline" onClick={() => setEditor('folder')}>Move to folder</button>
                  )}
                </span>
              </div>
            )}
            {canEdit && <div><DeleteButton slug={slug} fileName={fileName} onDeleted={() => { onRefresh?.(); onPageChange('library'); }} theme={theme} /></div>}
          </aside>
        </div>
        )}

      </div>

    </motion.div>



    {createPortal(
      <AnimatePresence>
        {showQR && (
          <motion.div
            key="qr-overlay"
            id="qr-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[99999] flex items-center justify-center p-6"
            style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)' }}
            onClick={() => setShowQR(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, y: 12 }}
              transition={{ type: 'spring', stiffness: 340, damping: 26 }}
              className="relative vb-glass-strong rounded-2xl p-8 max-w-sm w-full text-center"
             
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setShowQR(false)}
                className="absolute right-3 top-3 p-1.5 rounded-md text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors"
                title="Close"
              >
                <X size={16} />
              </button>
              <h3 className="text-xl text-neutral-900 dark:text-white mb-1 font-light">
                Scan to open
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-5">
                Point your phone camera at the QR code
              </p>
              <div 
                id="qr-code-svg-wrap"
                onClick={copyQRImage}
                className="inline-block p-4 rounded-xl bg-white cursor-pointer hover:opacity-90 active:scale-98 transition-all relative group"
                title="Click to copy QR code image"
              >
                <QRCodeSVG
                  value={`${window.location.origin}/file/${(file as any).slug || file.id}`}
                  size={208}
                  level="H"
                  bgColor="#ffffff"
                  fgColor="#000000"
                  imageSettings={{
                    src: logoDataUrl,
                    x: undefined,
                    y: undefined,
                    height: 40,
                    width: 40,
                    excavate: true,
                  }}
                />
                <div className="absolute inset-0 bg-black/5 opacity-0 group-hover:opacity-100 transition-opacity rounded-xl flex items-center justify-center">
                  <span className="bg-black/80 text-white text-xs px-2.5 py-1.5 rounded-lg font-medium shadow-md">
                    Click to Copy Image
                  </span>
                </div>
              </div>
              <p className="mt-5 text-[11px] font-mono text-neutral-500 dark:text-neutral-500 break-all px-2">
                {`${window.location.origin}/file/${(file as any).slug || file.id}`}
              </p>
            </motion.div>
          </motion.div>
        )}
        {showLinkToast && fileInfo?.link_expires_at && (
          <div className="fixed inset-x-0 top-6 z-[9999] flex justify-center pointer-events-none px-6">
            <motion.div
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ type: 'spring', stiffness: 340, damping: 28 }}
              className="pointer-events-auto relative w-auto rounded-xl shadow-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-8 py-2.5 text-center"
              style={{ fontFamily: 'Inter, sans-serif' }}
            >
              <Clock size={14} className="absolute left-3 top-3 text-neutral-400 dark:text-neutral-500" />
              <button
                onClick={() => setShowLinkToast(false)}
                className="absolute right-3 top-2.5 text-neutral-300 dark:text-neutral-600 hover:text-neutral-600 dark:hover:text-neutral-300 transition-colors text-lg leading-none"
              >
                ×
              </button>
              <div className="mb-0.5">
                <span className="text-sm font-semibold">Link expires in 24 hours</span>
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                at {formatLinkExpiry(fileInfo.link_expires_at)}
              </p>
            </motion.div>
          </div>
        )}
      </AnimatePresence>,
      document.body
    )}
    </>
  );
};

export default FilePreviewPage;
