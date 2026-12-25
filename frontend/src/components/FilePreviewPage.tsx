import { trashRequest } from '../lib/trash';
import { Atmosphere } from './approved/atmosphere';
import { PrimaryAction } from './approved/controls';
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, Clock, Code, Eye, X, AlertTriangle, File as FileIcon, Lock, ExternalLink, RefreshCw } from './icons';
import { InfoList, MoreMenu, NotesPanel, PreviewHeader, PreviewTitle, RenameField, SectionTabs, SharingPanel, panel, primaryBtn, secondaryBtn, type PreviewTab } from './PreviewChrome';
import { QRCodeSVG } from 'qrcode.react';
import MediaPreview from './MediaPreview';
import FileSteps, { type Steps } from './FileSteps';
import TagsEditor from './TagsEditor';
import ZoomPhoto from './ZoomPhoto';
import type { KnownTag } from '../lib/tags';
import { FileItem, PageType } from '../types';
import PreviewSkeleton from './PreviewSkeleton';
import { AccessLine, openShareDialog, SHARE_CHANGED_EVENT } from './ShareDialog';
import { startDownload, useTransfers } from '../lib/transfers';
import { htmlPreview } from '../lib/htmlPreview';
import { getDownloadUrl, shareOrCopy, BASE_URL, authHeader, NoAccessError, type ShareAccess } from '../lib/api';
import { getCachedFileInfo, getCachedNoteContent, getCachedZipList, peekFileInfo, peekNoteContent, invalidatePreviewCache, invalidateFileInfo, patchFileInfo, peekPreviewUrl, getCachedPreviewUrl, fileInfoIsNew, refreshFileInfo } from '../lib/previewCache';
import { useToast } from './Toast';
import EncryptedGate from './EncryptedGate';
import SharedBy from './SharedBy';
import { dateTime, dayTimeIn, fullDate } from '../lib/dates';
import NoteCard from './NoteCard';
import NoteVersions from './NoteVersions';
import { nameForTitle, parseNote, titleOf, type NoteParts } from '../lib/noteText';
import type { Saved } from '../lib/notes';
import { useVault, useVaultEntry } from '../lib/vault';
import type { User } from '../hooks/useAuth';
import { EXPIRY_PRESETS, EXPIRY_WORDS, computeExpiryAt, getMinDateTimeString, toDateTimeField, type ExpiryPreset } from '../lib/expiryUtils';
import { formatSize } from './DropsList';

const PdfPreview = lazy(() => import('./PdfPreview'));
import { ArchiveView, CsvView, DocxView, FontView, HeicView, JsonView, Note, SheetView, SniffView, TarView } from './FileViewers';
import { ExtractDialog, isExtractable, type ArchiveSummary } from './ExtractDialog';
import { useNavigate } from 'react-router-dom';
import { ZIP_LIKE } from '../lib/zipList';
import { runAt } from '../lib/runAt';
import { opensInTab } from '../lib/safeType';
const CodeBlock = lazy(() => import('./CodeBlock'));
const MarkdownView = lazy(() => import('./MarkdownView'));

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

const isJson = (info?: { name?: string; mimetype?: string } | null): boolean => getFileExt(info?.name) === 'json' || info?.mimetype === 'application/json';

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

/** Phones often upload with an empty or generic type (HEIC, MKV, files from other apps). Guess from the name so they still preview. */
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', ogv: 'video/ogg',
  avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg', mts: 'video/mp2t', m2ts: 'video/mp2t',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
};
function withMime<T extends { name?: string; mimetype?: string } | null | undefined>(info: T): T {
  if (!info) return info;
  const guess = MIME_BY_EXT[getFileExt(info.name)];
  // Browsers often send Markdown as plain text.
  const vague = !info.mimetype || info.mimetype === 'application/octet-stream' || (info.mimetype === 'text/plain' && guess === 'text/markdown');
  if (!vague) return info;
  return guess ? { ...info, mimetype: guess } : info;
}

/** Written in VoidBox. Other text files use the text card, which reads only the first 2 MB. */
const isNote = (info: { type?: string; mimetype?: string } | null | undefined, file: FileItem): boolean => info?.mimetype === 'text/plain' && (file.type === 'note' || info.type === 'note');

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
  if (/\.(tar|tar\.gz|tgz)$/i.test(info.name || '')) return 'tar';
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
  onUpdateFile?: (slug: string, patch: Partial<Pick<FileItem, 'folder' | 'tags' | 'starred' | 'name'>>) => Promise<void>;
  onRefresh?: () => void;
  /** Where it was opened from: its name, the way back to the very place, and to the page's start. */
  from?: string;
  onBack?: () => void;
  onRoot?: () => void;
  /** The list it was opened from, and the pictures in that list. */
  steps?: Steps;
  photos?: FileItem[];
  onOpenFile?: (file: FileItem) => void;
  /** The tags in use already. */
  knownTags?: KnownTag[];
}

const FilePreviewPage: React.FC<FilePreviewPageProps> = ({ file, onPageChange, theme, user, folders = [], onOpenFolder, onUpdateFile, onRefresh, from, onBack, onRoot, steps, photos = [], onOpenFile, knownTags = [] }) => {
  const toast = useToast();
  const [editor, setEditor] = useState<'tags' | 'folder' | 'expiry' | null>(null);
  const [expiryChoice, setExpiryChoice] = useState<ExpiryPreset['value']>('none');
  const [expiryDate, setExpiryDate] = useState('');
  const [saving, setSaving] = useState(false);
  // Rename (owner, from the ⋯ menu): the new name shows at once and rolls back if saving fails.
  const [renaming, setRenaming] = useState(false);
  const [nameOverride, setNameOverride] = useState<string | null>(null);
  const [trashing, setTrashing] = useState(false);
  const [tab, setTab] = useState<PreviewTab>('details');
  const audioRef = useRef<HTMLAudioElement>(null);
  const viewerRef = useRef<HTMLElement>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const initialSlug = (file as any).slug || file.id;
  const cachedInfo = peekFileInfo(initialSlug);
  const cachedNote = peekNoteContent(initialSlug, cachedInfo?.note_rev);
  const readable = useVaultEntry(initialSlug);

  const [fileInfo, setFileInfoRaw] = useState<any>(() => withMime(cachedInfo));
  const setFileInfo = useCallback((next: any) => {
    setFileInfoRaw((prev: any) => withMime(typeof next === 'function' ? next(prev) : next));
  }, []);
  const [loading, setLoading] = useState(!cachedInfo);
  const [error, setError] = useState<string | null>(null);
  /** The file info request never reached the server (offline / network drop). */
  const [offline, setOffline] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  /** Restricted drop this visitor can't open: 'out' = signed out, 'in' = signed in without access. */
  const [noAccess, setNoAccess] = useState<'out' | 'in' | null>(null);
  /** A note's text with the save it belongs to, so an edit always knows what it was made on. */
  const [noteContent, setNoteContent] = useState<{ text: string; rev: number } | null>(cachedNote === null ? null : { text: cachedNote, rev: cachedInfo?.note_rev ?? 0 });
  const [noteLoading, setNoteLoading] = useState(false);
  /** An older version of a note on screen instead of the note as it is now. */
  const [oldNote, setOldNote] = useState<{ rev: number; at: string; parts: NoteParts } | null>(null);
  const [downloading, setDownloading] = useState(false);
  /** A preview that went to another page is put back: it only ever shows the file. */
  const [frameKey, setFrameKey] = useState(0);
  const frameSeen = useRef(false);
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
  const [viewMode, setViewMode] = useState<'source' | 'rendered' | null>(null);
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
  // Extract (owner only, .zip / .tar / .tar.gz / .tgz): the dialog, and what the ZIP list says it would create.
  const navigate = useNavigate();
  const [extractOpen, setExtractOpen] = useState(false);
  const [archiveSummary, setArchiveSummary] = useState<ArchiveSummary | null>(null);
  const [shareOverride, setShareOverride] = useState<{ access: ShareAccess; count: number } | null>(null);
  const shareAccess: ShareAccess = shareOverride?.access ?? fileInfo?.access ?? (isSecure ? 'restricted' : 'link');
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
          fetch(`${BASE_URL}/file/${encodeURIComponent(slug)}`, { headers: authHeader() })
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
      // On screen at once, and checked with the server all the same: access may have ended meanwhile.
      setFileInfo(cached);
      setLoading(false);
      if (fileInfoIsNew(slug)) return;
    } else setLoading(true);
    setOffline(false);
    refreshFileInfo(slug)
      .then((info) => { if (!cancelled) { if (JSON.stringify(info) !== JSON.stringify(cached)) setFileInfo((now: any) => ((now?.note_rev ?? 0) > (info.note_rev ?? 0) ? now : info)); /* asked before a save, answered after it */ setError(null); } })
      .catch((err) => {
        if (cancelled) return;
        const refused = err instanceof NoAccessError || err?.gone;
        if (cached && !refused) return; // offline or a server hiccup: what is on screen stays
        if (refused) { setFileInfo(null); setPreviewUrl(null); setNoteContent(null); setCodeContent(null); }
        if (err instanceof NoAccessError) setNoAccess(err.signedIn ? 'in' : 'out');
        // fetch() rejects (TypeError) only when the request never got an answer: that is a
        // network problem, not a missing drop, so don't claim "not found".
        else if (err instanceof TypeError || !navigator.onLine) setOffline(true);
        else setError('File not found');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [file, retryKey]);

  /** Encrypted and locked: nothing of it is read, so nothing scrambled is shown as its text later. */
  const closed = !!fileInfo?.encrypted && !readable;
  // Encrypted drop: load it again when it is unlocked, and drop what is on screen when it locks.
  const { status: vaultStatus } = useVault();
  const triedAs = useRef('');
  useEffect(() => {
    const as = `${readable}|${vaultStatus}`; // once per change: a damaged file stays closed
    if (!fileInfo?.encrypted || triedAs.current === as || (fileInfo.locked ? !readable && !(vaultStatus === 'open' && fileInfo.role === 'owner') : readable)) return;
    triedAs.current = as;
    invalidateFileInfo((file as any).slug || file.id);
    setPreviewUrl(null); setOldNote(null);
    setRetryKey((k) => k + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readable, vaultStatus, fileInfo]);

  // The server counts a download when it starts: once one of this file has begun, show the new number.
  const started = useTransfers().downloads.filter((d) => d.slug === initialSlug && d.state !== 'starting').map((d) => d.id).join();
  const seenStarted = useRef(started);
  const refreshCount = useCallback(async () => {
    invalidateFileInfo(initialSlug);
    const info = await getCachedFileInfo(initialSlug).catch(() => null);
    if (info) setFileInfo((prev: any) => (prev ? { ...prev, download_count: info.download_count } : prev));
  }, [initialSlug, setFileInfo]);
  useEffect(() => {
    if (seenStarted.current === started) return;
    seenStarted.current = started;
    if (started) void refreshCount();
  }, [started, refreshCount]);

  // Offline screen: try again by itself as soon as the connection is back.
  useEffect(() => {
    if (!offline) return;
    const retry = () => setRetryKey((k) => k + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [offline]);

  useEffect(() => {
    setPreviewFailed(false);
    if (isChannelMismatch || closed) {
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
  }, [fileInfo?.mimetype, fileInfo?.size, initialSlug, isChannelMismatch, closed]);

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

  // Esc closes the QR popup (the backdrop click closes it too).
  useEffect(() => {
    if (!showQR) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setShowQR(false); } };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [showQR]);

  useEffect(() => {
    if (isChannelMismatch || closed) {
      setNoteContent(null);
      return;
    }
    if (isNote(fileInfo, file) && fileInfo.download_url) {
      const slug = (file as any).slug || file.id;
      const rev = fileInfo.note_rev ?? 0, cached = peekNoteContent(slug, rev);
      if (cached !== null) {
        setNoteContent({ text: cached, rev });
        return;
      }
      let cancelled = false;
      setNoteLoading(true);
      getCachedNoteContent(slug, rev, !!fileInfo.encrypted)
        .then((text) => { if (!cancelled) setNoteContent({ text, rev }); })
        .catch(() => { if (!cancelled) setPreviewFailed(true); })
        .finally(() => { if (!cancelled) setNoteLoading(false); });
      return () => { cancelled = true; };
    } else {
      setNoteContent(null);
    }
  }, [fileInfo, file, closed]);

  // Fetch source for code files (reuses /note-content/ which serves any file as text)
  useEffect(() => {
    if (isChannelMismatch || closed) {
      setCodeContent(null);
      return;
    }
    if (!fileInfo || !isCodeFile(fileInfo) || isJson(fileInfo)) {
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
    getCachedNoteContent(slug, undefined, !!fileInfo.encrypted)
      .then((text) => { if (!cancelled) setCodeContent(text); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setCodeLoading(false); });
    return () => { cancelled = true; };
  }, [fileInfo, file, closed]);

  useEffect(() => {
    if (!fileInfo?.expiry_at) return;
    const expiryTime = new Date(fileInfo.expiry_at).getTime();
    if (expiryTime <= Date.now()) {
      onPageChange('library');
      return;
    }
    return runAt(expiryTime, () => onPageChange('library'));
  }, [fileInfo, onPageChange]);

  // ZIP contents are read from the archive's index by ArchiveView (Range requests); the server
  // listing (whole ZIP, 20 MB cap) is only a fallback for archives the browser can't parse.
  const zipFallback = React.useCallback(() => getCachedZipList((file as any).slug || file.id), [file]);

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
    startDownload({ name: file.name || fileInfo.name || 'File', size: fileInfo.size, slug });
    toast.success('Download started');
    // Signed out, downloads aren't followed: ask for the new count a moment later.
    setTimeout(() => { setDownloading(false); if (!user) void refreshCount(); }, 2000);
  };

  // Preview rendering
  const tooLargeToPreview = fileInfo ? fileInfo.size > previewLimit(fileInfo.mimetype, fileInfo.name) : false;
  const kind = previewKind(fileInfo);
  const canExtract = isOwner && !isChannelMismatch && !fileInfo?.encrypted && isExtractable(fileInfo?.name || file.name);
  const streamUrl = getDownloadUrl((file as any).slug || file.id, { preview: true });
  let preview: React.ReactNode = null;
  const slug = (file as any).slug || file.id;
  const note = isNote(fileInfo, file);
  const canEdit = Boolean(onUpdateFile);
  const noteSaved = (saved: Saved) => {
    setOldNote(null); setNameOverride(null);
    setNoteContent({ text: saved.text, rev: saved.rev });
    const now = { name: saved.name, size: saved.size, edited_at: saved.edited_at, note_rev: saved.rev };
    setFileInfo((info: object) => ({ ...info, ...now }));
    patchFileInfo(slug, now);
    onRefresh?.();
  };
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
    preview = <ArchiveView url={streamUrl} size={fileInfo.size} fallback={zipFallback} name={fileInfo.name}
      onExtract={canExtract ? () => setExtractOpen(true) : undefined} onSummary={setArchiveSummary} />;
  } else if (kind === 'tar') {
    preview = <TarView name={fileInfo.name} size={fileInfo.size} onExtract={canExtract ? () => setExtractOpen(true) : undefined} />;
  } else if (fileInfo?.mimetype?.startsWith('image/')) {
    // The cached blob URL can be revoked under us; retry once from the server before giving up.
    const direct = getDownloadUrl(slug, { preview: true });
    const self: FileItem = { ...file, name: fileInfo.name, mimetype: fileInfo.mimetype, size: fileInfo.size, created_at: fileInfo.created_at, shared_with_me: !isOwner };
    preview = <ZoomPhoto src={previewUrl || direct} file={self} photos={photos} dark={theme === 'dark'} onOpenFile={(f) => { if ((f.slug || f.id) !== slug) onOpenFile?.(f); }}
      onStep={steps && steps.slugs.length > 1 ? (by) => { const to = steps.slugs[steps.at + by]; if (to) steps.go(to); } : undefined}
      onError={() => { if (previewUrl && previewUrl !== direct) setPreviewUrl(direct); else setPreviewFailed(true); }} />;
  } else if (fileInfo?.mimetype?.startsWith('video/')) {
    preview = <video src={previewUrl || getDownloadUrl(slug)} controls className={`mx-auto max-h-96 rounded-xl mb-6${theme === 'dark' ? ' bg-white' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white' } : {}} />;
  } else if (fileInfo?.mimetype?.startsWith('audio/')) {
    preview = (
      <audio ref={audioRef} controls onPlay={() => setAudioPlaying(true)} onPause={() => setAudioPlaying(false)} onError={() => setPreviewFailed(true)} className={`mx-auto w-full max-w-2xl mb-6${theme === 'dark' ? ' bg-white text-black' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white', color: 'black' } : {}}>
        <source src={previewUrl || getDownloadUrl(slug)} type={fileInfo.mimetype} />
        Your browser does not support the audio element.
      </audio>
    );
  } else if (fileInfo?.mimetype === 'application/pdf') {
    const status = <p className="py-12 text-center text-sm" role="status">Loading PDF…</p>;
    preview = previewUrl ? <Suspense fallback={status}><PdfPreview key={previewUrl} url={previewUrl} /></Suspense> : status;
  } else if (fileInfo?.mimetype === 'text/plain' && !note && !isCodeFile(fileInfo)) {
    preview = <SniffView url={streamUrl} size={fileInfo.size} name={fileInfo.name} />;
  } else if (note) {
    preview = noteContent === null ? <div className="vv-card" aria-busy={noteLoading} role="status"><div className="vv-bar"><span className="what"><b>Note</b></span></div><div className="vv-pad animate-pulse space-y-3"><span className="sr-only">Loading note…</span>{['w-1/2 h-7', 'w-full h-4', 'w-11/12 h-4', 'w-2/3 h-4'].map((c) => <span key={c} className={`block rounded bg-black/[0.07] dark:bg-white/[0.08] ${c}`} />)}</div></div> : (
      <NoteCard slug={slug} name={nameOverride ?? fileInfo.name} text={noteContent.text} rev={noteContent.rev}
        owner={canEdit && isOwner && fileInfo.type === 'note'} userId={user?.id} folderId={file.folder_id ?? null} encrypted={!!fileInfo.encrypted}
        old={oldNote} onBack={() => setOldNote(null)} onSaved={noteSaved} onStale={() => onRefresh?.()} />
    );
  } else if (isJson(fileInfo)) {
    preview = <JsonView url={streamUrl} size={fileInfo.size || 0} />;
  } else if (isCodeFile(fileInfo) && (fileInfo?.size || 0) > BLOB_PREVIEW_MAX) {
    preview = <SniffView url={streamUrl} size={fileInfo.size} name={fileInfo.name} />;
  } else if (isCodeFile(fileInfo)) {
    const ext = getFileExt(fileInfo?.name);
    const lang = ext.toUpperCase();
    const canRender = ext === 'md' || ext === 'markdown' || ext === 'html' || ext === 'htm';
    if (codeLoading && !codeContent) {
      preview = <div className="mx-auto text-center text-neutral-400 mb-6">Loading source…</div>;
    } else if (codeContent !== null) {
      // A line break at the very end closes the last line; it doesn't start another one.
      const lineCount = codeContent ? codeContent.replace(/\r?\n$/, '').split('\n').length : 0;
      const isMd = ext === 'md' || ext === 'markdown';
      const mode = viewMode ?? (isMd ? 'rendered' : 'source');
      const showRendered = canRender && mode === 'rendered';
      preview = (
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
                srcDoc={htmlPreview(codeContent)}
                onLoad={() => { if (frameSeen.current) { frameSeen.current = false; setFrameKey((k) => k + 1); } else frameSeen.current = true; }}
                sandbox=""
                className="w-full h-[60vh] bg-white"
                title="HTML preview"
              />
            ) : (
              <Suspense fallback={<p role="status" className="p-6 text-center text-sm text-neutral-500">Opening document…</p>}>
                <MarkdownView source={codeContent} className="p-6 max-w-none text-neutral-900 dark:text-neutral-100" />
              </Suspense>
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
    preview = <SniffView url={streamUrl} size={fileInfo?.size || 0} name={fileInfo?.name || file.name} />;
  }

  const fileName: string = nameOverride ?? (fileInfo?.name || file.name);
  const shareUrl = new URL('/file/' + slug, window.location.origin).href;
  /** A note goes by its title, every other file by its name. */
  const shownName = !note ? fileName : noteContent !== null ? parseNote(fileName, noteContent.text).title : titleOf({ name: fileName, note: file.note });
  const isVideoLayout = Boolean(fileInfo?.mimetype?.startsWith('video/')) && !isChannelMismatch;
  const tags = file.tags ?? [];
  /** Whether it was saved; if not, the reason was shown. */
  async function saveDetails(update: () => Promise<void>): Promise<boolean> {
    if (saving) return false;
    setSaving(true);
    try {
      await update();
      setEditor(null);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save file details.');
      return false;
    } finally {
      setSaving(false);
    }
  }
  /** The editor opens on what the file has now, so saving it untouched changes nothing. */
  const currentExpiry = { choice: (fileInfo?.expiry_at ? 'custom' : 'none') as ExpiryPreset['value'], date: fileInfo?.expiry_at ? toDateTimeField(fileInfo.expiry_at) : '' };
  const expiryUntouched = expiryChoice === currentExpiry.choice && (expiryChoice !== 'custom' || expiryDate === currentExpiry.date);
  async function saveExpiry() {
    if (expiryUntouched) return;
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
  const invalidCustomExpiry = !expiryUntouched && expiryChoice === 'custom' && !(new Date(expiryDate).getTime() > Date.now());

  async function rename(next: string) {
    if (!onUpdateFile) return;
    const previous = fileName;
    setRenaming(false);
    setNameOverride(next);
    try {
      await onUpdateFile(slug, { name: next });
      invalidateFileInfo(slug);
      setFileInfo((info: any) => (info ? { ...info, name: next } : info));
      toast.success('Renamed');
    } catch (err) {
      setNameOverride(previous);
      toast.error(err instanceof Error ? err.message : 'Could not rename the file.');
    }
  }

  /** Instant: no confirm, no hold. My Drops then shows "File moved to Trash" with Undo (LibraryPage
   *  reads voidbox-trash-undo), and Undo restores it through /mydrops/trash/restore. */
  async function moveToTrash() {
    if (trashing) return;
    setTrashing(true);
    try {
      const operation = crypto.randomUUID();
      const result = await trashRequest<{ moved: string[] }>('', { slugs: [slug], operation });
      if (!result.moved.length) throw new Error('File could not be moved to Trash');
      sessionStorage.setItem('voidbox-trash-undo', JSON.stringify({ operation, count: 1, detail: shownName, expiresAt: Date.now() + 10000 }));
      invalidatePreviewCache(slug);
      onRefresh?.();
      onPageChange('library');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not move file to Trash');
      setTrashing(false);
    }
  }

  const openShare = () => openShareDialog({ slug, name: shownName, storage_mode: fileInfo?.storage_mode });
  const stepper = steps && <FileSteps {...steps} />;
  const header = (
    <PreviewHeader backLabel={from ?? (user ? 'My Drops' : 'Home')} onBack={onBack ?? (() => onPageChange('library'))} onRoot={onRoot ?? (() => onPageChange('library'))}
      steps={!narrow && stepper} folder={from && from !== 'My Drops' ? undefined : file.folder} onOpenFolder={onOpenFolder} fileName={shownName}
      canStar={canEdit} starred={!!file.starred} saving={saving}
      onStar={() => void saveDetails(() => onUpdateFile!(slug, { starred: !file.starred }))}
      onShare={isOwner ? openShare : copyLink} shareLabel={isOwner ? 'Share' : 'Copy link'} />
  );
  const moreMenu = (
    <MoreMenu onCopyLink={copyLink} onShowQR={() => setShowQR(true)}
      onRename={canEdit ? () => setRenaming(true) : undefined}
      onExtract={canExtract ? () => setExtractOpen(true) : undefined}
      folders={folders} folder={file.folder}
      onMove={canEdit ? (folder) => void saveDetails(() => onUpdateFile!(slug, { folder })) : undefined}
      onTrash={canEdit ? () => void moveToTrash() : undefined}
      saving={saving} trashing={trashing} />
  );
  const titleNode = renaming && canEdit
    ? <RenameField name={note ? shownName : fileName} onSave={(next) => void rename(note ? nameForTitle(next) : next)} onCancel={() => setRenaming(false)} />
    : <PreviewTitle name={shownName} />;
  const expiryEditor = editor === 'expiry' ? (
    <form className="vb-glass rounded-2xl p-3.5 mt-2 space-y-2 max-w-[420px]" onSubmit={(e) => { e.preventDefault(); if (!invalidCustomExpiry) void saveDetails(saveExpiry); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditor(null); } }}>
      <label className="block text-[12.5px] text-black/60 dark:text-white/60">Delete this file
        <select className="vb-field mt-1" value={expiryChoice} onChange={(e) => setExpiryChoice(e.target.value as ExpiryPreset['value'])}>
          <option value="none">Never</option>
          {EXPIRY_PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.value === 'custom' ? '' : 'In '}{EXPIRY_WORDS[preset.value]}</option>)}
        </select>
      </label>
      {expiryChoice === 'custom' && <input aria-label="Delete on" type="datetime-local" className="vb-field" min={getMinDateTimeString()} value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />}
      <p className="text-[12.5px] leading-snug text-black/55 dark:text-white/55">The file goes for everyone, and its links stop working. To end only a link, open Sharing.</p>
      <div className="flex justify-end gap-2 pt-1.5">
        <button type="button" onClick={() => setEditor(null)} className="h-10 px-4 rounded-xl border border-black/12 dark:border-white/12 text-[13.5px] font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">Cancel</button>
        <button type="submit" disabled={saving || invalidCustomExpiry} className="h-10 px-5 rounded-full text-[13.5px] font-semibold text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  ) : null;
  const changeExpiry = canEdit ? () => {
    setExpiryChoice(currentExpiry.choice); setExpiryDate(currentExpiry.date);
    setEditor(editor === 'expiry' ? null : 'expiry');
  } : undefined;
  const sizeText = formatSize(fileInfo?.size ?? file.size);
  const editedAt: string | null = (note && fileInfo?.edited_at) || null;
  const addedText = fileInfo?.created_at ? dateTime(fileInfo.created_at) : '—';
  const expiresText = fileInfo?.expiry_at ? dateTime(fileInfo.expiry_at) : 'Never';
  const extraRows = [
    { label: 'Downloads', value: String(fileInfo?.download_count ?? 0) },
    ...(canEdit ? [{ label: 'Folder', value: file.folder || 'None' }] : []),
  ];
  const accessLine = <AccessLine access={shareAccess} sharedCount={sharedCount} role={fileInfo?.role} />;
  // Action row for non-video files: Play (audio) or Open (PDF, pictures) where it applies, then Download.
  const mime: string = fileInfo?.mimetype || '';
  const viewable = !isChannelMismatch && !tooLargeToPreview && !previewFailed;
  const isAudio = viewable && mime.startsWith('audio/');
  const canOpen = viewable && opensInTab(mime) && kind !== 'heic';
  const downloadLabel = downloading ? (downloadProgress > 0 ? `${downloadProgress}%` : 'Starting…') : 'Download';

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
  if (offline) return (
    <section className="p-8 text-center">
      <h1 className="font-serif font-normal text-3xl">You’re offline</h1>
      <p role="status" className="mt-3 text-neutral-600 dark:text-neutral-400">Couldn’t reach VoidBox to open this drop. It will load again when you’re back online.</p>
      <button type="button" className="vb-primary mt-5 inline-flex items-center gap-2" onClick={() => setRetryKey((k) => k + 1)}><RefreshCw size={15} />Retry</button>
    </section>
  );
  if (fileInfo?.encrypted && !readable) return <EncryptedGate what="file" info={fileInfo} slug={slug} />;
  if (error) return <section className="p-8 text-center"><h1 className="font-serif font-normal text-3xl">File unavailable</h1><p role="status" className="mt-3 text-neutral-600 dark:text-neutral-400">{error}</p><button className="vb-primary mt-5" onClick={() => onPageChange('library')}>{user ? 'Back to My Drops' : 'Back to Home'}</button></section>;

  return (
    <>
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      className="relative isolate min-h-screen px-5 py-8 md:px-12 xl:py-10 text-black dark:text-white"
    >
      {!user && <Atmosphere kind="share" />}
      <div className="max-w-[1180px] mx-auto">
        {user && <div className="mb-6">{header}</div>}
        {user && narrow && steps && steps.slugs.length > 1 && <div className="vv-pnrow">{stepper}</div>}
        {fileInfo?.role === 'viewer' && <div className="mb-6"><SharedBy name={fileInfo.shared_by} line={[editedAt && `Edited ${dayTimeIn(editedAt)}`, fileInfo.expiry_at && `Deletes ${fullDate(fileInfo.expiry_at)}`].filter(Boolean).join(' · ') || undefined} /></div>}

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
            title={titleNode}
            sizeText={sizeText}
            addedText={addedText}
            expiresText={expiresText}
            shareUrl={shareUrl}
            isSecure={isSecure}
            accessLine={accessLine}
            onShare={isOwner ? openShare : undefined}
            canEdit={canEdit}
            knownTags={knownTags}
            saving={saving}
            downloading={downloading}
            downloadProgress={downloadProgress}
            onTags={(next) => saveDetails(() => onUpdateFile!(slug, { tags: next }))}
            onCopyLink={copyLink}
            onShowQR={() => setShowQR(true)}
            onDownload={handleDownload}
            onChangeExpiry={changeExpiry}
            expiryEditor={expiryEditor}
            moreMenu={moreMenu}
            extraRows={extraRows}
          />
        ) : (
        <div className="flex flex-col gap-6">
          <div className="grid items-start gap-6 lg:gap-8 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_380px]">
            <section ref={viewerRef} aria-label="File viewer" className="scroll-mt-24 lg:scroll-mt-6 rounded-[26px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] min-w-0 overflow-hidden">
              <div className={`vv-view p-2.5 sm:p-5${note ? '' : ' min-h-[240px] sm:min-h-[520px] flex flex-col justify-center'}`}>
                {preview ?? <div className="flex flex-col items-center gap-3 py-12 text-black/55 dark:text-white/55"><FileIcon size={34} /><p>Preview unavailable for this file.</p></div>}
              </div>
            </section>

            <div className="min-w-0 flex flex-col gap-[18px] lg:pt-2.5">
              {titleNode}
              <span className="text-[14.5px] text-black/52 dark:text-white/52 flex flex-wrap gap-x-3.5 gap-y-1 tabular">
                {note ? 'Note' : (fileName.split('.').pop() || 'file').toUpperCase()}<span aria-hidden="true">·</span>{sizeText}<span aria-hidden="true">·</span>{editedAt ? `Edited ${dayTimeIn(editedAt)}` : addedText}
              </span>
              {file.notes && <p className="text-[15px] leading-[1.55] text-black/75 dark:text-white/75 whitespace-pre-wrap break-words">Your note: {file.notes}</p>}
              {canEdit && <TagsEditor tags={tags} known={knownTags} saving={saving} onTags={(next) => saveDetails(() => onUpdateFile!(slug, { tags: next }))} />}
              <div className="flex gap-2.5 mt-1.5 min-w-0">
                {isAudio && (
                  <button type="button" className={`${primaryBtn} max-sm:flex-1`} onClick={() => { const a = audioRef.current; if (!a) return; if (a.paused) void a.play().catch(() => {}); else a.pause(); }}>
                    {audioPlaying
                      ? <><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>Pause</>
                      : <><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>Play</>}
                  </button>
                )}
                {canOpen && (
                  <a href={getDownloadUrl(slug, { preview: true })} target="_blank" rel="noopener noreferrer" className={`${primaryBtn} max-sm:flex-1`}>
                    <ExternalLink size={17} className="flex-none" /> Open
                  </a>
                )}
                <button type="button" onClick={handleDownload} disabled={downloading || isChannelMismatch}
                  className={`${isAudio || canOpen ? secondaryBtn : primaryBtn} max-sm:flex-1`}>
                  <Download size={17} className="flex-none" /> <span className="truncate">{downloadLabel}</span>
                </button>
                {moreMenu}
              </div>
            </div>
          </div>

          <SectionTabs tab={tab} onTab={setTab} notes={file.notes ? 1 : 0} />

          {tab === 'details' && (
            <section className="grid gap-9 md:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
              <div className="min-w-0">
                <strong className="font-medium text-[16px]">File info</strong>
                <InfoList rows={[
                  { label: 'Type', value: note ? 'Note' : fileInfo?.mimetype || file.mimetype || 'Unknown' },
                  { label: 'Size', value: sizeText },
                  { label: 'Added', value: addedText },
                  ...(editedAt ? [{ label: 'Edited', value: dateTime(editedAt) }] : []),
                  ...(fileInfo?.encrypted ? [{ label: 'Encrypted', value: <span className="inline-flex items-center gap-1.5"><Lock size={14} className="text-[#5d52c4] dark:text-[#cfc9ff]" />Yes, VoidBox can’t read it</span> }] : []),
                  { label: 'Stored', value: isSecure ? 'Secure, your Telegram' : 'Standard, VoidBox’s channel' },
                  { label: 'Deletes', value: expiresText, action: changeExpiry && <button type="button" onClick={changeExpiry} className="text-[13.5px] text-[#8f86e6] dark:text-[#cfc9ff] hover:underline">Change</button> },
                  ...extraRows,
                ]} />
                {expiryEditor}
              </div>
              {note && isOwner && canEdit && (
                <NoteVersions slug={slug} rev={fileInfo.note_rev ?? 0} encrypted={!!fileInfo.encrypted} shown={oldNote?.rev ?? null} onView={(v) => {
                  setOldNote(v);
                  requestAnimationFrame(() => viewerRef.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
                }} />
              )}
              {file.notes && (
                <div className={`${panel} self-start px-4 py-3.5 flex items-center gap-3.5`}>
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <strong className="font-medium text-[14.5px]">Your note</strong>
                    <span className="text-[13px] text-black/52 dark:text-white/52 line-clamp-2">{file.notes}</span>
                  </span>
                </div>
              )}
            </section>
          )}
          {tab === 'notes' && <NotesPanel notes={file.notes} />}
          {tab === 'sharing' && <SharingPanel shareUrl={shareUrl} onCopyLink={copyLink} accessLine={accessLine} onShare={isOwner ? openShare : undefined} onShowQR={() => setShowQR(true)} />}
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
                at {dateTime(fileInfo.link_expires_at)}
              </p>
            </motion.div>
          </div>
        )}
      </AnimatePresence>,
      document.body
    )}
    {canExtract && createPortal(
      <ExtractDialog open={extractOpen} onClose={() => setExtractOpen(false)} slug={slug} name={fileName} size={fileInfo?.size ?? file.size ?? 0}
        folderId={file.folder_id ?? null} summary={/\.zip$/i.test(fileName) ? archiveSummary : null} navigate={navigate} onRefresh={onRefresh} />,
      document.body
    )}
    </>
  );
};

export default FilePreviewPage;
