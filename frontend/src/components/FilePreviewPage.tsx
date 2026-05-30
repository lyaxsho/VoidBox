import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Copy, Download, Clock, Trash2, Code, Eye, QrCode, X, UploadCloud, AlertTriangle } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { FileItem, PageType } from '../types';
import { getDownloadUrl, triggerNativeDownload, trackDownloadProgress, shareOrCopy, BASE_URL, getActiveDownload, unsubscribeDownloadProgress } from '../lib/api';
import { getCachedFileInfo, getCachedNoteContent, getCachedZipList, peekFileInfo, peekNoteContent, peekZipList, invalidatePreviewCache, peekPreviewUrl, getCachedPreviewUrl } from '../lib/previewCache';
import { useToast } from './Toast';
import type { User } from '../hooks/useAuth';

function DeleteButton({ slug, fileName, onDeleted }: { slug: string; fileName?: string; onDeleted: () => void; theme: 'dark' | 'light' }) {
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState(false);

  const doDelete = async () => {
    setDeleting(true);
    const token = localStorage.getItem('voidbox_token');
    await fetch(`${BASE_URL}/mydrops/${slug}`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    invalidatePreviewCache(slug);
    setDeleting(false);
    setOpen(false);
    onDeleted();
  };

  return (
    <>
      <motion.button
        onClick={() => setOpen(true)}
        disabled={deleting}
        className="mt-4 flex items-center gap-2 mx-auto px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors text-sm font-medium disabled:opacity-50"
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.97 }}
      >
        <Trash2 size={14} />
        {deleting ? 'Deleting…' : 'Delete Now'}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-6"
            onClick={() => !deleting && setOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
              className="bg-white dark:bg-[#0c0d0f] rounded-2xl p-10 max-w-md w-full shadow-2xl text-center border border-gray-200 dark:border-white/10"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-3xl font-normal mb-4 text-gray-900 dark:text-white" style={{ fontFamily: 'Playfair Display, serif' }}>
                Delete File?
              </h2>
              <p className="mb-8 text-gray-700 dark:text-gray-300 text-sm" style={{ fontFamily: 'system-ui, sans-serif' }}>
                Are you sure you want to delete {fileName ? <span className="font-semibold">{fileName}</span> : 'this file'}?<br />
                <span className="font-bold text-red-500">You won&apos;t be able to recover it.</span>
              </p>
              <div className="flex justify-center gap-4">
                <motion.button
                  onClick={() => setOpen(false)}
                  disabled={deleting}
                  className="px-6 py-3 rounded-xl bg-transparent text-gray-900 dark:text-white border border-gray-200 dark:border-white/10 hover:bg-gray-100 dark:hover:bg-white/5 font-semibold text-base transition-colors focus:outline-none disabled:opacity-50"
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.97 }}
                >
                  Cancel
                </motion.button>
                <motion.button
                  onClick={doDelete}
                  disabled={deleting}
                  className="px-6 py-3 rounded-xl bg-red-600 text-white font-semibold text-base transition-colors focus:outline-none shadow-md hover:bg-red-700 disabled:opacity-50"
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.97 }}
                >
                  {deleting ? 'Deleting…' : 'Delete'}
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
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
}

const FilePreviewPage: React.FC<FilePreviewPageProps> = ({ file, onPageChange, theme, user }) => {
  const toast = useToast();
  const initialSlug = (file as any).slug || file.id;
  const cachedInfo = peekFileInfo(initialSlug);
  const cachedNote = peekNoteContent(initialSlug);
  const cachedZip = peekZipList(initialSlug);

  const [fileInfo, setFileInfo] = useState<any>(cachedInfo);
  const [loading, setLoading] = useState(!cachedInfo);
  const [error, setError] = useState<string | null>(null);
  const [noteContent, setNoteContent] = useState<string | null>(cachedNote);
  const [noteLoading, setNoteLoading] = useState(false);
  const [zipList, setZipList] = useState<string[] | null>(cachedZip);
  const [zipLoading, setZipLoading] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const downloadCallbackRef = useRef<((pct: number) => void) | null>(null);
  const cachedPreviewUrl = peekPreviewUrl(initialSlug);
  const [previewUrl, setPreviewUrl] = useState<string | null>(cachedPreviewUrl);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [logoDataUrl, setLogoDataUrl] = useState<string>('/light.png');
  const [showLinkToast, setShowLinkToast] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [codeContent, setCodeContent] = useState<string | null>(cachedNote);
  const [codeLoading, setCodeLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'source' | 'rendered'>('source');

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
  const fileChannelId = fileInfo?.channel_id;
  const userChannelId = user?.channel_id;
  const userChannelIds = user ? (user.channel_ids ?? (user.channel_id != null ? [user.channel_id] : [])) : [];

  const fileChannelIdNorm = normalizeChannelId(fileChannelId);
  const userChannelIdNorm = normalizeChannelId(userChannelId);
  const userChannelIdsNorms = userChannelIds
    .map((id) => normalizeChannelId(id))
    .filter((id): id is number => id !== null);

  const isChannelMismatch = isSecure && (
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
          fetch(`${BASE_URL}/file/${slug}`)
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

    // CPU throttle detected: speed < 1.8 MB/s and file is large
    if (speedMBps < 1.8 && total > 200 * 1024 * 1024) {
      return {
        msg: 'Server CPU throttled by hypervisor — upload will be slow but will complete.',
        kind: 'throttle',
      };
    }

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
      .catch(() => { if (!cancelled) setError('File not found'); })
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
    if (isChannelMismatch) {
      setPreviewUrl(null);
      return;
    }
    if (!fileInfo || fileInfo.size > 20 * 1024 * 1024) {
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
        if (!cancelled) setPreviewUrl(getDownloadUrl(slug));
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fileInfo, file]);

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
    if (fileInfo?.mimetype === 'text/plain' && fileInfo.download_url) {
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

  function isZipMimetype(mimetype: string | undefined) {
    return mimetype === 'application/zip' || mimetype === 'application/x-zip-compressed';
  }

  useEffect(() => {
    if (isChannelMismatch) {
      setZipList(null);
      setZipError(null);
      return;
    }
    if (isZipMimetype(fileInfo?.mimetype) && fileInfo?.download_url) {
      const slug = (file as any).slug || file.id;
      const cached = peekZipList(slug);
      if (cached) {
        setZipList(cached);
        setZipError(null);
        return;
      }
      let cancelled = false;
      setZipLoading(true);
      setZipError(null);
      getCachedZipList(slug)
        .then((files) => { if (!cancelled) setZipList(files); })
        .catch((err) => {
          if (cancelled) return;
          console.error('ZIP list fetch error:', err);
          setZipList(null);
          setZipError('Failed to load ZIP file list.');
        })
        .finally(() => { if (!cancelled) setZipLoading(false); });
      return () => { cancelled = true; };
    } else {
      setZipList(null);
      setZipError(null);
      setZipLoading(false);
    }
  }, [fileInfo, file]);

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

    setDownloading(true);
    setDownloadProgress(0);

    // Instant Chrome save dialog / download manager entry
    triggerNativeDownload(slug);

    const onProgress = (pct: number) => {
      setDownloadProgress(pct);
    };
    downloadCallbackRef.current = onProgress;

    try {
      await trackDownloadProgress(slug, onProgress);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      alert(msg);
    } finally {
      setDownloading(false);
      setDownloadProgress(0);
      unsubscribeDownloadProgress(slug, onProgress);
      downloadCallbackRef.current = null;
    }
  };

  // Preview rendering
  const MAX_PREVIEW_SIZE = 20 * 1024 * 1024; // 20MB
  const tooLargeToPreview = fileInfo?.size > MAX_PREVIEW_SIZE;
  let preview: React.ReactNode = null;
  const slug = (file as any).slug || file.id;
  if (isChannelMismatch) {
    preview = (
      <div className="mx-auto max-w-lg rounded-2xl border border-orange-400/20 bg-orange-500/10 p-5 text-center text-orange-600 dark:text-orange-400 mb-6 flex flex-col items-center gap-2" style={{ fontFamily: 'system-ui, sans-serif' }}>
        <AlertTriangle size={24} className="text-orange-500" />
        <p className="font-semibold text-sm">Secure File Access Denied</p>
        <p className="text-xs">
          This file is stored in a private Telegram channel that is not linked to your account.
          Preview and download are disabled.
        </p>
        <div className="mt-2 text-[10px] text-orange-500/80 font-mono text-left w-full border-t border-orange-500/20 pt-2 space-y-0.5">
          <div>fileChannelId: {fileChannelId ?? 'undefined'} (norm: {fileChannelIdNorm ?? 'null'})</div>
          <div>userChannelId: {userChannelId ?? 'undefined'} (norm: {userChannelIdNorm ?? 'null'})</div>
          <div>userChannelIds: {JSON.stringify(userChannelIds)} (norms: {JSON.stringify(userChannelIdsNorms)})</div>
          <div>telegram_linked: {user?.telegram_linked ? 'true' : 'false'}</div>
          <div>telegram_id: {user?.telegram_id ?? 'undefined'}</div>
        </div>
      </div>
    );
  } else if (tooLargeToPreview) {
    preview = <div className="mx-auto max-w-lg text-center text-gray-400 italic mb-6">File is too large to preview (over 20MB). Use the Download button.</div>;
  } else if (previewLoading) {
    preview = <div className="mx-auto text-center text-gray-400 mb-6">Loading preview…</div>;
  } else if (fileInfo?.mimetype?.startsWith('image/')) {
    preview = <img src={previewUrl || getDownloadUrl(slug)} alt={fileInfo.name} className={`mx-auto max-h-96 rounded-xl mb-6${theme === 'dark' ? ' bg-white' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white' } : {}} />;
  } else if (fileInfo?.mimetype?.startsWith('video/')) {
    preview = <video src={previewUrl || getDownloadUrl(slug)} controls className={`mx-auto max-h-96 rounded-xl mb-6${theme === 'dark' ? ' bg-white' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white' } : {}} />;
  } else if (fileInfo?.mimetype?.startsWith('audio/')) {
    preview = (
      <audio controls className={`mx-auto w-full max-w-2xl mb-6${theme === 'dark' ? ' bg-white text-black' : ''}`} style={theme === 'dark' ? { backgroundColor: 'white', color: 'black' } : {}}>
        <source src={previewUrl || getDownloadUrl(slug)} type={fileInfo.mimetype} />
        Your browser does not support the audio element.
      </audio>
    );
  } else if (fileInfo?.mimetype === 'application/pdf') {
    preview = (
      <iframe
        src={previewUrl || getDownloadUrl(slug)}
        className={`mx-auto w-full h-96 rounded-xl mb-6${theme === 'dark' ? ' bg-white text-black' : ' bg-white'}`}
        title="PDF Preview"
        style={theme === 'dark' ? { border: 'none', backgroundColor: 'white', color: 'black' } : { border: 'none' }}
        allow="autoplay"
      >
        <p>Your browser does not support PDF preview. <a href={previewUrl || getDownloadUrl(slug)} target="_blank" rel="noopener noreferrer">Download PDF</a></p>
      </iframe>
    );
  } else if (isZipMimetype(fileInfo?.mimetype)) {
    if (zipLoading) {
      preview = <div className="mx-auto text-center text-gray-400 mb-6">Loading ZIP contents...</div>;
    } else if (zipError) {
      preview = <div className="mx-auto text-center text-red-400 mb-6">{zipError}</div>;
    } else if (zipList) {
      preview = (
        <div className={`mx-auto w-full max-w-2xl rounded-xl mb-6 p-6${theme === 'dark' ? ' bg-white text-black' : ' bg-gray-900 text-white'}`}
        >
          <h3 className="font-bold mb-2">ZIP Contents:</h3>
          <ul className="list-disc pl-6">
            {zipList.length > 0 ? zipList.map((f, i) => <li key={i}>{f}</li>) : <li>No files found in ZIP.</li>}
          </ul>
        </div>
      );
    } else {
      preview = <div className="mx-auto text-center text-gray-400 mb-6">No preview available for this ZIP file.</div>;
    }
  } else if (fileInfo?.mimetype === 'text/plain') {
    preview = noteLoading ? (
      <div className="mx-auto text-center text-gray-400 mb-6">Loading note...</div>
    ) : (
      (() => {
        if (!noteContent) return null;
        const lines = noteContent.split('\n');
        const title = lines[0];
        const underline = lines[1] && /^[=\-]+$/.test(lines[1]) ? lines[1] : null;
        const rest = underline ? lines.slice(2).join('\n') : lines.slice(1).join('\n');
        return (
          <pre
            className={`mx-auto w-full max-w-2xl rounded-xl mb-6 p-6 overflow-x-auto whitespace-pre-wrap text-left text-base${theme === 'dark' ? ' bg-white text-black' : ' bg-black text-white border border-gray-200'}`}
            style={theme === 'dark' ? { fontFamily: 'Inter, sans-serif', backgroundColor: 'white', color: 'black', border: 'none' } : { fontFamily: 'Inter, sans-serif' }}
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
  } else if (isCodeFile(fileInfo)) {
    const ext = getFileExt(fileInfo?.name);
    const lang = ext.toUpperCase();
    const canRender = ext === 'md' || ext === 'markdown' || ext === 'html' || ext === 'htm';
    if (codeLoading && !codeContent) {
      preview = <div className="mx-auto text-center text-gray-400 mb-6">Loading source…</div>;
    } else if (codeContent !== null) {
      const lines = codeContent.split('\n');
      const showRendered = canRender && viewMode === 'rendered';
      preview = (
        <div className="mx-auto w-full max-w-3xl mb-6 rounded-2xl border border-gray-200 dark:border-white/10 overflow-hidden bg-white dark:bg-[#0c0d0f]" style={{ fontFamily: 'system-ui, sans-serif' }}>
          <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 dark:border-white/10 text-xs">
            <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
              <Code size={13} />
              <span className="uppercase tracking-wider font-semibold">{lang || 'TEXT'}</span>
              <span className="text-gray-400 dark:text-gray-600">·</span>
              <span>{lines.length} lines</span>
            </div>
            {canRender && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setViewMode('source')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
                    viewMode === 'source'
                      ? 'bg-gray-900 dark:bg-white text-white dark:text-black'
                      : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5'
                  }`}
                >
                  <Code size={12} /> Source
                </button>
                <button
                  onClick={() => setViewMode('rendered')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
                    viewMode === 'rendered'
                      ? 'bg-gray-900 dark:bg-white text-white dark:text-black'
                      : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5'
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
                className="p-6 prose prose-sm dark:prose-invert max-w-none text-gray-900 dark:text-gray-100 markdown-body"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(codeContent) }}
              />
            )
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              <SyntaxHighlighter
                language={getPrismLang(ext)}
                style={theme === 'dark' ? oneDark : oneLight}
                showLineNumbers
                wrapLongLines={false}
                customStyle={{
                  margin: 0,
                  padding: '12px 0',
                  background: 'transparent',
                  fontSize: '13px',
                  lineHeight: '1.55',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  whiteSpace: 'pre',
                }}
                codeTagProps={{
                  style: {
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    whiteSpace: 'pre',
                  },
                }}
                lineNumberStyle={{
                  minWidth: '3em',
                  paddingRight: '1em',
                  textAlign: 'right',
                  color: theme === 'dark' ? '#4b5563' : '#9ca3af',
                  userSelect: 'none',
                  borderRight: theme === 'dark' ? '1px solid rgba(255,255,255,0.08)' : '1px solid #e5e7eb',
                  marginRight: '0.75em',
                }}
              >
                {codeContent}
              </SyntaxHighlighter>
            </div>
          )}
        </div>
      );
    } else {
      preview = <div className="mx-auto text-center text-gray-400 mb-6">Failed to load source.</div>;
    }
  } else {
    preview = <div className="mx-auto max-w-lg text-center text-gray-400 italic mb-6">No preview available for this file type.</div>;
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

  if (loading) return <div className="p-8 text-center text-gray-500">Loading...</div>;
  if (error) return <div className="p-8 text-center text-red-500">{error}</div>;

  return (
    <>
    <motion.div
      initial={{ opacity: 0, x: 300 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 300 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      className="min-h-screen p-6 md:p-12 bg-white dark:bg-black"
    >
      <div className="max-w-4xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between gap-2 mb-8"
        >
          <motion.button
            onClick={() => onPageChange('library')}
            className="flex items-center gap-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors shrink-0"
            whileHover={{ scale: 1.05, x: -5 }}
            whileTap={{ scale: 0.95 }}
            title="Back to Library"
          >
            <ArrowLeft size={20} />
            <span className="hidden sm:inline whitespace-nowrap">Back to Library</span>
          </motion.button>

          <div className="flex items-center gap-2 sm:gap-3">
            <motion.button
              onClick={copyLink}
              className="flex items-center gap-2 bg-transparent text-gray-900 dark:text-white border border-gray-200 dark:border-white/10 w-10 sm:w-auto h-10 sm:px-4 sm:py-2 rounded-xl hover:bg-gray-100 dark:hover:bg-white/5 transition-colors justify-center"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              title="Copy Link"
            >
              <Copy size={18} />
              <span className="hidden sm:inline whitespace-nowrap">Copy Link</span>
            </motion.button>
            <motion.button
              onClick={() => setShowQR(true)}
              className="group relative flex items-center justify-center bg-transparent text-gray-900 dark:text-white border border-gray-200 dark:border-white/10 w-10 h-10 rounded-xl hover:bg-gray-100 dark:hover:bg-white/5 transition-colors shrink-0"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
            >
              <QrCode size={20} />
              <span
                className="absolute top-full mt-2 right-0 bg-gray-900 dark:bg-white text-white dark:text-black px-3 py-2 rounded-lg text-sm font-medium opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-50"
                style={{ fontFamily: 'system-ui, sans-serif' }}
              >
                Show QR code
              </span>
            </motion.button>
            <motion.button
              onClick={handleDownload}
              disabled={downloading || isChannelMismatch}
              className="flex items-center gap-2 bg-gray-900 dark:bg-white text-white dark:text-black w-10 sm:w-auto h-10 sm:px-4 sm:py-2 sm:min-w-[140px] rounded-xl hover:bg-gray-800 dark:hover:bg-gray-100 transition-colors disabled:opacity-60 disabled:cursor-not-allowed justify-center"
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

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-8 flex flex-col md:flex-row md:items-center gap-6"
        >
          {(() => {
            const percent = bgProgress && bgProgress.totalBytes > 0
              ? Math.round((bgProgress.processedBytes / bgProgress.totalBytes) * 100)
              : 15;
            return (
              <>
                {/* Left Side: Title, date & time, notes */}
                <div className="flex-initial min-w-0">
                  <h1 className="text-3xl font-light text-gray-900 dark:text-white break-all mb-2" style={{ fontFamily: 'Playfair Display, serif' }}>
                    {fileInfo?.name || file.name}
                  </h1>
                  <p className="text-gray-600 dark:text-gray-400">
                    Uploaded on {fileInfo?.created_at ? formatDate(fileInfo.created_at) : formatDate(file.uploadedAt)}
                  </p>
                  {file.notes && (
                    <motion.p
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: 0.2 }}
                      className="text-gray-750 dark:text-gray-300 mt-2"
                    >
                      {file.notes}
                    </motion.p>
                  )}
                </div>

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
                          className="relative cursor-pointer flex rounded-xl bg-transparent transition-colors shrink-0 shadow-sm overflow-hidden w-[64px] h-[64px] items-center justify-center border border-transparent hover:bg-gray-100 dark:hover:bg-white/5"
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
                          <svg className="w-6 h-6 text-gray-900 dark:text-white relative z-10" viewBox="0 0 24 24" fill="currentColor">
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
                          className="relative flex rounded-xl bg-transparent border border-gray-200 dark:border-white/10 shrink-0 shadow-sm overflow-hidden w-auto min-w-[320px] max-w-full min-h-[64px] items-center justify-between px-5 py-2 gap-4"
                        >
                          <div className="flex items-center gap-4 shrink min-w-0 flex-1 select-none">
                            <div className="flex items-center justify-center shrink-0">
                              <svg className="w-6 h-6 text-gray-900 dark:text-white" viewBox="0 0 24 24" fill="currentColor">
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
                                    className="text-sm font-semibold truncate text-orange-600 dark:text-orange-400 cursor-pointer"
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
                                    className="text-sm font-semibold truncate text-gray-900 dark:text-white"
                                  >
                                    Uploading to Telegram…
                                  </motion.div>
                                )}
                              </AnimatePresence>
                              
                              <div className="text-[11px] text-gray-500 dark:text-gray-400 font-mono mt-0.5 flex gap-1.5 items-center flex-wrap">
                                <span>{percent}%</span>
                                {formatBgSpeed() && <span>• {formatBgSpeed()}</span>}
                                {formatBgEta() && <span>• {formatBgEta()}</span>}
                              </div>
                            </div>

                            <div className="w-16 sm:w-20 h-1.5 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden shrink-0">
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
                            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-white/10 transition-all shrink-0"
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
                        className="flex items-center gap-2 rounded-xl bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 px-4 h-[64px] text-sm font-medium text-red-600 dark:text-red-400 shrink-0 cursor-help"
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

        {preview}

        <div className={`rounded-2xl p-8 text-center ${theme === 'dark' ? 'bg-black' : 'bg-white'}`}>
          <div className={`${theme === 'dark' ? 'text-white' : 'text-black'} mb-2`}>
            Size: {fileInfo?.size != null
              ? fileInfo.size >= 1024 * 1024
                ? (fileInfo.size / (1024 * 1024)).toFixed(2) + ' MB'
                : (fileInfo.size / 1024).toFixed(1) + ' KB'
              : '—'}
          </div>
          <div className={`${theme === 'dark' ? 'text-white' : 'text-black'} mb-2`}>MIME: {fileInfo?.mimetype}</div>
          <div className={`${theme === 'dark' ? 'text-white' : 'text-black'} mb-2`}>
            Expiry: {fileInfo?.expiry_at ? formatDate(fileInfo.expiry_at) : <span title="Never expires">&#8734;</span>}
          </div>
          <DeleteButton slug={(file as any).slug || file.id} fileName={fileInfo?.name || file.name} onDeleted={() => { onPageChange('library'); }} theme={theme} />
        </div>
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
              className="relative bg-white dark:bg-[#0c0d0f] border border-gray-200 dark:border-white/10 rounded-2xl p-8 shadow-2xl max-w-sm w-full text-center"
              style={{ fontFamily: 'system-ui, sans-serif' }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setShowQR(false)}
                className="absolute right-3 top-3 p-1.5 rounded-md text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                title="Close"
              >
                <X size={16} />
              </button>
              <h3 className="text-xl text-gray-900 dark:text-white mb-1 font-light" style={{ fontFamily: 'Playfair Display, serif' }}>
                Scan to open
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-5">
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
              <p className="mt-5 text-[11px] font-mono text-gray-500 dark:text-gray-500 break-all px-2">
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
              className="pointer-events-auto relative w-auto rounded-xl shadow-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black text-gray-900 dark:text-white px-8 py-2.5 text-center"
              style={{ fontFamily: 'Inter, sans-serif' }}
            >
              <Clock size={14} className="absolute left-3 top-3 text-gray-400 dark:text-gray-500" />
              <button
                onClick={() => setShowLinkToast(false)}
                className="absolute right-3 top-2.5 text-gray-300 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-300 transition-colors text-lg leading-none"
              >
                ×
              </button>
              <div className="mb-0.5">
                <span className="text-sm font-semibold">Link expires in 24 hours</span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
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
