import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Upload, File, Film, FileText, Archive, X, Shield, Plus, Clock, AlertTriangle, Zap, CheckCircle2 } from 'lucide-react';
import { PageType } from '../types';
import { uploadFileWithRetry, generateThumbnail, BASE_URL } from '../lib/api';
import { EXPIRY_PRESETS as presets, getMinDateTimeString } from '../lib/expiryUtils';
import type { User } from '../hooks/useAuth';
import SecureUploadGuide from './SecureUploadGuide';
import { useToast } from './Toast';

interface UploadPageProps {
  onPageChange: (page: PageType) => void;
  onFileAdd: (file: { name: string; type: 'file'; fileType: string; notes?: string; slug?: string }) => void;
  theme: 'dark' | 'light';
  user?: User | null;
  triggerLoginModal?: () => void;
  onSetSecureUpload?: (enabled: boolean) => Promise<{ error?: { message: string; code?: string } | null }>;
  onRequestLinkTelegram?: () => void;
  pendingDropFile?: File | null;
  onConsumePendingDrop?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

const UploadPage: React.FC<UploadPageProps> = ({
  onPageChange,
  onFileAdd,
  theme,
  user,
  triggerLoginModal,
  onSetSecureUpload,
  onRequestLinkTelegram,
  pendingDropFile,
  onConsumePendingDrop,
}) => {
  const toast = useToast();
  const secureEnabled = Boolean(user?.secure_upload_enabled);

  type QueueStatus = 'pending' | 'uploading' | 'processing' | 'done' | 'error' | 'cancelled';
  interface QueueItem {
    id: string;
    file: File;
    status: QueueStatus;
    progress: number;
    uploadedBytes: number;
    totalBytes: number;
    uploadId: string;
    slug?: string;
    error?: string;
    uploadDurationMs?: number; // total time taken for a completed upload
  }
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const cancelRemainingRef = useRef(false);
  const [currentUploadId, setCurrentUploadId] = useState('');
  const [uploadStartTime, setUploadStartTime] = useState<number | null>(null);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  // Reset queue and states when user logs out
  useEffect(() => {
    if (!user) {
      setQueue([]);
      setIsUploading(false);
      cancelRemainingRef.current = false;
      setCurrentUploadId('');
      setUploadStartTime(null);
    }
  }, [user]);

  const [notes, setNotes] = useState('');
  const [showNoteInput, setShowNoteInput] = useState(false);
  const [showExpiryInput, setShowExpiryInput] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<'none' | '15m' | '1h' | '1d' | '7d' | '30d' | 'custom'>('none');
  const [customExpiryDate, setCustomExpiryDate] = useState('');

  const handlePresetClick = (presetValue: string) => {
    setSelectedPreset(presetValue as any);
    if (presetValue === 'custom') {
      setCustomExpiryDate(getMinDateTimeString());
    } else {
      setCustomExpiryDate('');
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateItem = (id: string, patch: Partial<QueueItem>) => {
    setQueue((q) => q.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const enqueueFiles = (files: File[]) => {
    const limitBytes = secureEnabled ? 5 * 1024 * 1024 * 1024 : 2 * 1024 * 1024 * 1024;
    const limitLabel = secureEnabled ? '5GB' : '2GB';
    const items: QueueItem[] = [];
    for (const file of files) {
      if (file.size > limitBytes) {
        toast.error(`${file.name}: exceeds ${limitLabel} limit`);
        continue;
      }
      items.push({
        id: crypto.randomUUID(),
        file,
        status: 'pending',
        progress: 0,
        uploadedBytes: 0,
        totalBytes: file.size,
        uploadId: crypto.randomUUID(),
      });
    }
    if (items.length > 0) setQueue((q) => [...q, ...items]);
  };

  const removeItem = (id: string) => {
    const item = queue.find((it) => it.id === id);
    const ac = abortControllersRef.current.get(id);
    if (ac) {
      ac.abort();
      abortControllersRef.current.delete(id);
    }
    if (item && (item.status === 'uploading' || item.status === 'processing')) {
      updateItem(id, { status: 'cancelled', error: 'Cancelled' });
    } else {
      setQueue((q) => q.filter((it) => it.id !== id));
    }
  };

  const clearFinished = () => {
    setQueue((q) => q.filter((it) => it.status !== 'done' && it.status !== 'cancelled'));
  };

  // ── Cancel remaining ──────────────────────────────────────────────────────
  const handleCancelRemaining = () => {
    cancelRemainingRef.current = true;
    // Mark all pending items as cancelled immediately so user sees feedback
    setQueue((q) => q.map((it) =>
      it.status === 'pending' ? { ...it, status: 'cancelled' as const, error: 'Cancelled' } : it
    ));
  };

  // Warn before leaving / closing tab during active upload
  useEffect(() => {
    if (!isUploading) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'Upload in progress. Leave anyway?';
      return 'Upload in progress. Leave anyway?';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isUploading]);

  // Consume file dropped from global overlay — allow mid-upload drops
  const consumedDropRef = useRef<File | null>(null);
  useEffect(() => {
    if (!pendingDropFile) {
      consumedDropRef.current = null;
      return;
    }
    if (pendingDropFile === consumedDropRef.current) return;
    consumedDropRef.current = pendingDropFile;
    enqueueFiles([pendingDropFile]);
    toast.success(`Added to queue: ${pendingDropFile.name}`);
    onConsumePendingDrop?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDropFile]);

  // Paste-from-clipboard — allow during upload (adds to queue)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) {
            const fileWithName = file.name && file.name !== 'image.png'
              ? file
              : new File([file], `pasted-${Date.now()}.${file.type.split('/')[1] || 'bin'}`, { type: file.type });
            pastedFiles.push(fileWithName);
          }
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        enqueueFiles(pastedFiles);
        toast.success(`Pasted ${pastedFiles.length} file${pastedFiles.length === 1 ? '' : 's'}`);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentItemStatus = queue.find((it) => it.uploadId === currentUploadId)?.status;

  // No longer polling for server-side processing here.
  // Background Telegram upload progress is shown in FilePreviewPage instead.
  // We keep processingStats state for potential future use but don't actively poll it.


  // ── Speed / ETA helpers ────────────────────────────────────────────────────
  const getUploadSpeedString = (item: QueueItem) => {
    if (!uploadStartTime || item.status !== 'uploading') return '';
    const elapsedMs = Date.now() - uploadStartTime;
    if (elapsedMs < 1000) return '';
    if (item.uploadedBytes <= 0) return '';
    return `${formatBytes(item.uploadedBytes / (elapsedMs / 1000))}/s`;
  };

  const getUploadEtaString = (item: QueueItem) => {
    if (!uploadStartTime || item.status !== 'uploading') return '';
    const elapsedMs = Date.now() - uploadStartTime;
    if (elapsedMs < 3000) return 'calculating…';
    const loaded = item.uploadedBytes;
    const total = item.totalBytes || item.file.size;
    if (loaded <= 0) return 'calculating…';
    const speed = loaded / (elapsedMs / 1000);
    const remainingSeconds = Math.round((total - loaded) / speed);
    if (remainingSeconds <= 0) return '';
    return remainingSeconds < 60
      ? `${remainingSeconds}s remaining`
      : `${Math.floor(remainingSeconds / 60)}m ${remainingSeconds % 60}s remaining`;
  };

  // ── ETA total minutes — used for smart warnings ────────────────────────────
  const getEtaMinutes = (item: QueueItem): number | null => {
    const startTime = uploadStartTime;
    if (!startTime || item.status !== 'uploading') return null;
    const elapsedMs = Date.now() - startTime;
    if (elapsedMs < 5000) return null;
    const loaded = item.uploadedBytes;
    const total = item.totalBytes || item.file.size;
    if (loaded <= 0) return null;
    const speed = loaded / (elapsedMs / 1000);
    return Math.round((total - loaded) / speed / 60);
  };

  // ── Smart warning for large/slow uploads ──────────────────────────────────
  const getUploadWarning = (item: QueueItem): { msg: string; kind: 'slowspeed' | 'throttle' | 'longtime' } | null => {
    if (item.status !== 'uploading') return null;
    if (!secureEnabled) return null;

    const startTime = uploadStartTime;
    if (!startTime || Date.now() - startTime < 8000) return null; // wait 8s before showing any warning

    let speedBps = 0;
    let total = item.totalBytes || item.file.size;
    if (item.status === 'uploading' && uploadStartTime) {
      const elapsed = Date.now() - uploadStartTime;
      speedBps = item.uploadedBytes / (elapsed / 1000);
    }

    if (speedBps <= 0) return null;

    const etaMins = getEtaMinutes(item);
    const speedMBps = speedBps / (1024 * 1024);

    // CPU throttle detected: speed < 1.8 MB/s and file is large
    if (speedMBps < 1.8 && total > 200 * 1024 * 1024) {
      return {
        msg: 'Server CPU throttled by hypervisor — upload will be slow but will complete.',
        kind: 'throttle',
      };
    }

    // Slow speed warning for large files (not throttle, just slow network)
    if (speedMBps < 3 && total > 100 * 1024 * 1024 && etaMins !== null && etaMins > 5) {
      return {
        msg: `Speed is low (${formatBytes(speedBps)}/s). Upload may take longer than expected.`,
        kind: 'slowspeed',
      };
    }

    // Long time remaining warning — only show when ETA > 12 min
    if (etaMins !== null && etaMins > 12) {
      return {
        msg: `This upload will take about ${etaMins} minutes. Keep this tab open.`,
        kind: 'longtime',
      };
    }

    return null;
  };

  const fileTypeIcons = [
    { type: 'pdf', icon: File, label: 'PDF', color: 'text-red-500' },
    { type: 'video', icon: Film, label: 'Video', color: 'text-blue-500' },
    { type: 'text', icon: FileText, label: 'Text', color: 'text-green-500' },
    { type: 'archive', icon: Archive, label: 'Archive', color: 'text-purple-500' },
  ];

  const getFileType = (file: File) => {
    if (file.type.includes('pdf')) return 'pdf';
    if (file.type.includes('video')) return 'video';
    if (file.type.includes('text')) return 'text';
    if (file.type.includes('zip') || file.type.includes('rar')) return 'archive';
    return 'file';
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) enqueueFiles(Array.from(files));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const uploadOne = async (item: QueueItem): Promise<boolean> => {
    setCurrentUploadId(item.uploadId);
    const startMs = Date.now();
    setUploadStartTime(startMs);
    const ac = new AbortController();
    abortControllersRef.current.set(item.id, ac);
    updateItem(item.id, { status: 'uploading', progress: 0, uploadedBytes: 0, error: undefined });
    try {
      const options: any = {
        upload_id: item.uploadId,
        signal: ac.signal,
        onProgress: (progress: number, loaded: number, total: number) => {
          // Only track XHR transfer progress (HTTP upload to server).
          // Once progress hits 100, the server is still processing internally
          // but we don't block the user — we'll mark done when 201 arrives.
          updateItem(item.id, {
            progress: Math.min(progress, 99), // hold at 99 until server responds
            uploadedBytes: loaded,
            totalBytes: total,
            status: 'uploading',
          });
        },
      };
      let expiry_at: string | undefined;
      if (showExpiryInput) {
        if (selectedPreset === 'custom' && customExpiryDate) {
          expiry_at = new Date(customExpiryDate).toISOString();
        } else if (selectedPreset !== 'none' && selectedPreset !== 'custom') {
          const presetObj = presets.find((p) => p.value === selectedPreset);
          if (presetObj && presetObj.ms) {
            expiry_at = new Date(Date.now() + presetObj.ms).toISOString();
          }
        }
      }
      if (expiry_at) options.expiry_at = expiry_at;
      if (user?.id) options.user_id = user.id;
      options.thumbnail = await generateThumbnail(item.file);
      const response = await uploadFileWithRetry(item.file, {
        ...options,
        maxRetries: 2,
        onRetry: (attempt: number, err: any) => {
          toast.info(`${item.file.name}: retry ${attempt}/2`);
          console.warn('Upload retry', attempt, err?.message);
        },
      });
      // Server responded 201 — file is accepted. Telegram push runs in background.
      onFileAdd({
        name: response.file.name,
        type: 'file',
        fileType: getFileType(item.file),
        notes: notes || undefined,
        slug: response.slug,
      });
      const durationMs = Date.now() - startMs;
      updateItem(item.id, { status: 'done', progress: 100, slug: response.slug, uploadDurationMs: durationMs });
      return true;
    } catch (err: any) {
      if (err?.isAbort) {
        updateItem(item.id, { status: 'cancelled', error: 'Cancelled' });
        return false;
      }
      if (err?.code === 'telegram_link_required') {
        onRequestLinkTelegram?.();
        updateItem(item.id, { status: 'error', error: 'Telegram link required' });
        return false;
      }
      updateItem(item.id, { status: 'error', error: err?.message || 'Upload failed' });
      toast.error(`${item.file.name}: ${err?.message || 'Upload failed'}`);
      return false;
    } finally {
      abortControllersRef.current.delete(item.id);
      setUploadStartTime(null);
    }
  };

  const handleUpload = async () => {
    if (!user && triggerLoginModal) {
      triggerLoginModal();
      return;
    }
    const pending = queue.filter((it) => it.status === 'pending' || it.status === 'error');
    if (pending.length === 0) return;
    setIsUploading(true);
    cancelRemainingRef.current = false;

    let successCount = 0;
    for (const item of pending) {
      if (cancelRemainingRef.current) break;
      const fresh = queue.find((it) => it.id === item.id);
      if (!fresh) continue;
      const ok = await uploadOne(item);
      if (ok) successCount++;
    }
    setIsUploading(false);
    cancelRemainingRef.current = false;
    setCurrentUploadId('');
    if (successCount > 0) {
      toast.success(`Uploaded ${successCount} file${successCount === 1 ? '' : 's'}`);
      setNotes('');
      setShowNoteInput(false);
      setShowExpiryInput(false);
      setSelectedPreset('none');
      setCustomExpiryDate('');
      setTimeout(() => onPageChange('library'), 600);
    }
  };

  const handleSecureToggle = async () => {
    if (!user || !onSetSecureUpload) return;
    if (isUploading) return; // disabled during upload
    const next = !secureEnabled;
    if (next && !user.telegram_linked) {
      onRequestLinkTelegram?.();
      return;
    }
    const { error } = await onSetSecureUpload(next);
    if (error?.code === 'telegram_link_required') {
      onRequestLinkTelegram?.();
    } else if (error) {
      alert(error.message);
    }
  };

  const pendingCount = queue.filter((it) => it.status === 'pending' || it.status === 'error').length;
  const doneCount = queue.filter((it) => it.status === 'done').length;
  const queueEmpty = queue.length === 0;

  // Ticker to force re-render every second for live speed/ETA updates
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!isUploading) return;
    const id = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(id);
  }, [isUploading]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="min-h-screen p-6 md:p-12 bg-white dark:bg-black"
    >
      <div className="max-w-2xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
        >
          <h1 className="text-4xl font-light text-gray-900 dark:text-white mb-2" style={{ fontFamily: 'Playfair Display, serif' }}>
            Upload Files
          </h1>
          <p className="text-gray-600 dark:text-gray-400 mb-12">
            Drag and drop files or browse to upload.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.2 }}
          className="mb-8"
        >
          {queueEmpty ? (
            <div className="border-2 border-dashed rounded-2xl p-12 text-center transition-all border-gray-300 dark:border-gray-700 hover:border-gray-400 dark:hover:border-gray-600">
              <motion.div
                animate={{ y: [0, -10, 0] }}
                transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
              >
                <Upload className="mx-auto text-gray-400 dark:text-gray-500" size={48} />
              </motion.div>
              <p className="text-gray-900 dark:text-white text-lg mb-2 mt-4">Drop files here</p>
              <p className="text-gray-500 dark:text-gray-400 text-sm mb-4">or</p>
              <motion.button
                onClick={() => fileInputRef.current?.click()}
                className="bg-gray-900 dark:bg-white text-white dark:text-black px-6 py-3 rounded-xl font-semibold transition-colors"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
              >
                Browse Files
              </motion.button>
              <p className="text-gray-400 dark:text-gray-500 text-xs mt-4" style={{ fontFamily: 'system-ui, sans-serif' }}>
                Tip: paste with <kbd className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 font-mono text-[10px]">Ctrl</kbd>+<kbd className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 font-mono text-[10px]">V</kbd>
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border bg-white dark:bg-black p-4 space-y-2 transition-colors border-gray-200 dark:border-white/10" style={{ fontFamily: 'system-ui, sans-serif' }}>
              {/* Queue header */}
              <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 mb-2 px-1">
                <span>
                  {queue.length} file{queue.length === 1 ? '' : 's'} in queue
                  {doneCount > 0 && ` · ${doneCount} done`}
                </span>
                <div className="flex items-center gap-2">
                  {doneCount > 0 && !isUploading && (
                    <button
                      onClick={clearFinished}
                      className="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white underline-offset-2 hover:underline"
                    >
                      Clear finished
                    </button>
                  )}
                  {/* Add more files — always enabled, even during upload */}
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-transparent text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 transition-colors text-xs"
                    title="Add more files to queue"
                  >
                    <Plus size={12} />
                    Add
                  </button>
                </div>
              </div>

              {/* Queue items */}
              <AnimatePresence initial={false}>
                {queue.map((item) => {
                  const isThis = currentUploadId === item.uploadId;
                  const warning = isThis ? getUploadWarning(item) : null;

                  const statusBadge =
                    item.status === 'done' ? { text: 'Done', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' }
                    : item.status === 'error' ? { text: 'Failed', cls: 'bg-red-500/15 text-red-300 border-red-400/30' }
                    : item.status === 'cancelled' ? { text: 'Cancelled', cls: 'bg-gray-500/15 text-gray-400 border-gray-400/30' }
                    : item.status === 'processing' ? { text: 'Sending', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/30' }
                    : item.status === 'uploading' ? { text: 'Uploading', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/30' }
                    : { text: 'Pending', cls: 'bg-gray-500/10 text-gray-400 border-gray-400/20' };

                  return (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, x: -10 }}
                      layout
                      className="flex items-start gap-3 p-3 rounded-xl bg-gray-50 dark:bg-white/[0.03] border border-gray-200 dark:border-white/10"
                    >
                      <div className="shrink-0 w-9 h-9 rounded-lg bg-gray-100 dark:bg-white/5 flex items-center justify-center mt-0.5">
                        {item.status === 'done'
                          ? <CheckCircle2 size={16} className="text-emerald-500" />
                          : <File size={16} className="text-gray-600 dark:text-gray-400" />
                        }
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm text-gray-900 dark:text-white truncate">{item.file.name}</span>
                          <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded border ${statusBadge.cls}`}>{statusBadge.text}</span>
                        </div>

                        {/* Size / progress row */}
                        <div className="flex items-baseline justify-between text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                          <span>
                            {item.status === 'processing'
                              ? 'Sending…'
                              : item.status === 'uploading'
                                ? `${formatBytes(item.uploadedBytes)} / ${formatBytes(item.totalBytes)}`
                                : formatBytes(item.totalBytes)}
                          </span>
                          {(item.status === 'uploading' || item.status === 'processing') && (
                            <span>
                              {item.status === 'processing'
                                ? '…'
                                : `${item.progress}%`}
                            </span>
                          )}
                        </div>

                        {/* Progress bar */}
                        {(item.status === 'uploading' || item.status === 'processing') && (
                          <div className="mt-1.5 h-1 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
                            <motion.div
                              className={`h-full rounded-full ${item.status === 'processing' ? 'bg-sky-500' : 'bg-gray-900 dark:bg-white'}`}
                              initial={{ width: 0 }}
                              animate={{
                                width: item.status === 'processing'
                                  ? '100%'
                                  : `${item.progress}%`
                              }}
                              transition={{ duration: 0.15 }}
                            />
                          </div>
                        )}

                        {/* Error message */}
                        {item.error && item.status !== 'cancelled' && (
                          <p className="text-[11px] text-red-400 mt-1 truncate">{item.error}</p>
                        )}

                        {/* Upload to VoidBox phase */}
                        {isThis && item.status === 'uploading' && uploadStartTime && (
                          <div className="text-[11px] text-sky-500/85 dark:text-sky-400/85 mt-1 flex justify-between items-center">
                            <span>Uploading to VoidBox…</span>
                            <span className="text-gray-400 dark:text-gray-500 font-mono text-[10px]">
                              {getUploadSpeedString(item)}
                              {getUploadEtaString(item) && ` · ${getUploadEtaString(item)}`}
                            </span>
                          </div>
                        )}



                        {/* ── Smart yellow warning ── */}
                        <AnimatePresence>
                          {warning && (
                            <motion.div
                              initial={{ opacity: 0, height: 0, marginTop: 0 }}
                              animate={{ opacity: 1, height: 'auto', marginTop: 4 }}
                              exit={{ opacity: 0, height: 0, marginTop: 0 }}
                              className="overflow-hidden"
                            >
                              <div className={`flex items-start gap-1.5 text-[11px] rounded-lg px-2 py-1.5 ${
                                warning.kind === 'throttle'
                                  ? 'bg-orange-500/10 text-orange-400 border border-orange-400/20'
                                  : 'bg-yellow-500/10 text-yellow-400 border border-yellow-400/20'
                              }`}>
                                <AlertTriangle size={11} className="shrink-0 mt-px" />
                                <span>{warning.msg}</span>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        {/* Done: show total time taken */}
                        {item.status === 'done' && item.uploadDurationMs && (
                          <div className="text-[11px] text-emerald-500/80 mt-1 flex items-center gap-1">
                            <Zap size={10} />
                            <span>Uploaded in {formatDuration(item.uploadDurationMs)}</span>
                          </div>
                        )}
                      </div>

                      {/* Remove/cancel button */}
                      <button
                        onClick={() => removeItem(item.id)}
                        disabled={item.status === 'done'}
                        title={item.status === 'uploading' || item.status === 'processing' ? 'Cancel & remove' : 'Remove'}
                        className="shrink-0 p-1.5 rounded-md text-gray-400 hover:text-red-500 hover:bg-red-500/10 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-gray-400 transition-colors mt-0.5"
                      >
                        <X size={15} />
                      </button>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </motion.div>

        <input
          ref={fileInputRef}
          type="file"
          onChange={handleFileSelect}
          className="hidden"
          multiple
        />

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="flex justify-center space-x-8 mb-8"
        >
          {fileTypeIcons.map((item, index) => {
            const Icon = item.icon;
            return (
              <motion.div
                key={item.type}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.4 + index * 0.1 }}
                className="text-center"
              >
                <motion.div
                  className="w-12 h-12 bg-gray-100 dark:bg-gray-900 rounded-xl flex items-center justify-center mb-2"
                  whileHover={{ scale: 1.1, rotate: 5 }}
                >
                  <Icon className={item.color} size={20} />
                </motion.div>
                <p className="text-xs text-gray-600 dark:text-gray-400 uppercase font-medium">{item.label}</p>
              </motion.div>
            );
          })}
        </motion.div>

        <SecureUploadGuide secureEnabled={secureEnabled} />

        {/* Secure upload toggle — disabled during active upload */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className={`flex items-center justify-between mb-8 p-4 rounded-xl border transition-all ${
            isUploading
              ? 'border-gray-100 dark:border-gray-800/50 opacity-60 cursor-not-allowed'
              : 'border-gray-200 dark:border-gray-800'
          } bg-transparent`}
        >
          <div className="flex items-center gap-3">
            <Shield
              size={22}
              className={secureEnabled ? 'text-emerald-500' : 'text-gray-400'}
            />
            <div>
              <p className="font-medium text-gray-900 dark:text-white">Secure Upload</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {isUploading
                  ? 'Cannot change during upload'
                  : secureEnabled ? 'Your Telegram channel' : 'Standard storage'}
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={secureEnabled}
            onClick={handleSecureToggle}
            disabled={isUploading}
            title={isUploading ? 'Cannot change storage mode during upload' : undefined}
            className={`relative w-12 h-7 rounded-full transition-colors disabled:cursor-not-allowed ${
              secureEnabled ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-600'
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                secureEnabled ? 'translate-x-5' : ''
              }`}
            />
          </button>
        </motion.div>

        <div className="space-y-4 mb-8">
          {/* Notes Section */}
          <div className="border border-gray-200 dark:border-gray-800 rounded-2xl p-5 bg-transparent transition-all">
            <AnimatePresence initial={false} mode="wait">
              {!showNoteInput ? (
                <motion.button
                  key="note-button"
                  type="button"
                  onClick={() => setShowNoteInput(true)}
                  className="flex items-center gap-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-all bg-transparent text-sm font-semibold w-full text-left"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <Plus size={16} />
                  <span>Add Note</span>
                </motion.button>
              ) : (
                <motion.div
                  key="note-input"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="space-y-3 overflow-hidden"
                >
                  <div className="flex justify-between items-center">
                    <label className="text-gray-900 dark:text-white text-sm font-semibold">
                      Notes
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNoteInput(false);
                        setNotes('');
                      }}
                      className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
                    >
                      Remove
                    </button>
                  </div>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Add notes about this file..."
                    rows={6}
                    className="w-full bg-transparent border border-gray-200 dark:border-gray-800 rounded-xl px-5 py-4 text-base text-gray-900 dark:text-white placeholder-gray-500 focus:border-gray-400 dark:focus:border-gray-600 focus:outline-none resize-none transition-colors"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Expiry Section */}
          <div className="border border-gray-200 dark:border-gray-800 rounded-2xl p-5 bg-transparent transition-all">
            <AnimatePresence initial={false} mode="wait">
              {!showExpiryInput ? (
                <motion.button
                  key="expiry-button"
                  type="button"
                  onClick={() => {
                    setShowExpiryInput(true);
                    handlePresetClick('7d');
                  }}
                  className="flex items-center gap-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-all bg-transparent text-sm font-semibold w-full text-left"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <Clock size={16} />
                  <span>Add Expiry</span>
                </motion.button>
              ) : (
                <motion.div
                  key="expiry-input"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="space-y-3 overflow-hidden"
                >
                  <div className="flex justify-between items-center">
                    <label className="text-gray-900 dark:text-white text-sm font-semibold">
                      Expiry
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setShowExpiryInput(false);
                        setSelectedPreset('none');
                        setCustomExpiryDate('');
                      }}
                      className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
                    >
                      Remove
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {presets.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => handlePresetClick(preset.value)}
                        className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${
                          selectedPreset === preset.value
                            ? 'bg-gray-900 dark:bg-white text-white dark:text-black border-transparent'
                            : 'bg-transparent border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-400 hover:border-gray-400 dark:hover:border-gray-600'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {selectedPreset === 'custom' && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="mt-3"
                    >
                      <input
                        type="datetime-local"
                        value={customExpiryDate}
                        min={getMinDateTimeString()}
                        onChange={(e) => setCustomExpiryDate(e.target.value)}
                        className="w-full bg-transparent border border-gray-200 dark:border-gray-800 rounded-xl px-5 py-3.5 text-base text-gray-900 dark:text-white placeholder-gray-500 focus:border-gray-400 dark:focus:border-gray-600 focus:outline-none transition-colors"
                      />
                    </motion.div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Upload button + Pause/Resume */}
        <div className="flex gap-3">
          <motion.button
            onClick={handleUpload}
            disabled={pendingCount === 0 || isUploading}
            className="flex-1 bg-gray-900 dark:bg-white text-white dark:text-black py-4 rounded-xl font-semibold text-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            whileHover={pendingCount === 0 || isUploading ? {} : {
              scale: 1.02,
              boxShadow: theme === 'dark'
                ? '0 0 30px rgba(255, 255, 255, 0.3)'
                : '0 0 30px rgba(0, 0, 0, 0.3)'
            }}
            whileTap={{ scale: 0.98 }}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5 }}
          >
            {isUploading ? (
              <div className="flex items-center justify-center space-x-2">
                <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                <span>
                  {`Uploading ${queue.filter((it) => it.status !== 'pending').length} / ${queue.length}…`}
                </span>
              </div>
            ) : pendingCount > 1 ? (
              `Upload ${pendingCount} files`
            ) : (
              'Upload Now'
            )}
          </motion.button>

          {/* Cancel remaining — only visible while uploading and there are pending items */}
          <AnimatePresence>
            {isUploading && queue.some((it) => it.status === 'pending') && (
              <motion.button
                initial={{ opacity: 0, scale: 0.8, width: 0 }}
                animate={{ opacity: 1, scale: 1, width: 'auto' }}
                exit={{ opacity: 0, scale: 0.8, width: 0 }}
                onClick={handleCancelRemaining}
                className="px-4 rounded-xl font-semibold transition-all border text-sm flex items-center gap-2 bg-transparent text-red-500 border-red-500/30 hover:bg-red-500/10 whitespace-nowrap"
                title="Cancel all remaining queued files (current upload continues)"
              >
                <X size={16} />
                <span>Cancel rest</span>
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  );
};

export default UploadPage;