import { VaultRows } from './VaultSurfaces';
import { useReducedMotion } from 'framer-motion';
import CallChip from './approved/CallChip/CallChip';
import { IconAction } from './approved/controls';
import { PrimaryAction } from './approved/controls';
import GlideSelect from './approved/GlideSelect/GlideSelect';
import SecurePauseNotice, { useSecurePushes } from './SecurePause';
import InlineFolderName from './InlineFolderName';
import JellyRadio from './approved/JellyRadio/JellyRadio';
import StatusMark from './approved/StatusMark/StatusMark';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { pasteIntoNote } from '../lib/noteDraft';
import LinkUploadDialog from './LinkUploadDialog';
import { File as FileIcon, LinkIcon, X, AlertTriangle, RefreshCw, Shield, Film, FileText, Archive, Image as ImageIcon, Calendar, FolderOpen, Tag, Users, ChevronDown, ChevronRight, Check, Duplicate, Zap, Clock, Lock, Home } from './icons';
import FolderClashDialog, { type ClashChoice } from './FolderClashDialog';
import { onLeaveAccount } from '../lib/account';
import { destination, lostItsVault, staysBehind } from '../lib/uploadTarget';
import { LOCKED_NAME, engine, requireVault, useVault } from '../lib/vault';
import { openShareDialog, SHARE_CHANGED_EVENT } from './ShareDialog';
import type { EncryptedSource } from '../lib/vault/crypto';
import { sharedAbove, useFolders, getFoldersSnapshot, refreshFolders, getUploadFolder, setUploadFolder, UPLOAD_FOLDER_KEY, onUploadFolder as onFolderOpened, checkFolderTree, createFolderTree, createFolder as createTreeFolder, type FolderNode } from '../lib/folders';
import { collectFromEntries, collectFromRelativePaths, cleanDir, cleanSegment, numberedName, folderItemCount, MAX_FOLDER_ITEMS, type CollectedFolder } from '../lib/folderUpload';
import UploadFolder from './UploadFolder';
import UploadGate from './UploadGate';
import WaitingFiles, { type Waiting } from './WaitingFiles';
import { TiltCard } from './physics/TiltCard';
import { PageType } from '../types';
import { uploadFileWithRetry, generateThumbnail, shareOrCopy, BASE_URL, authHeader, type UploadResponse } from '../lib/api';
import { getTransfers, openTransfers, publishUploads, setUploadActions, takeSaved, useTransferSummary, type UploadRow } from '../lib/transfers';
import { goesAlong } from '../lib/uploadTogether';
import { uploadResumable, ResumableUnsupported, forgetResumable, discardResumable, markReceived, unfinishedUploads, WAITING_FOR_SPACE } from '../lib/resumableUpload';
import { EXPIRY_PRESETS, EXPIRY_WORDS, computeExpiryAt, getMinDateTimeString, type ExpiryPreset } from '../lib/expiryUtils';
import type { User } from '../hooks/useAuth';
import { useMaxUpload } from '../hooks/useMaxUpload';
import { useToast } from './Toast';
import { fullDate } from '../lib/dates';
import { getDupMode, setDupMode, knownSizes, hashFile, lookupDuplicate, copyDrop, type DupMatch, type DupMode } from '../lib/organize';

const expiryChoices: ExpiryPreset[] = [
  { label: 'Never', value: 'none', ms: null },
  ...EXPIRY_PRESETS.map((choice) => ({ ...choice, label: EXPIRY_WORDS[choice.value] })),
];

/** The last row of "Store in". */
const NEW_FOLDER = 'new-folder';

interface UploadPageProps {
  /** A file is being dragged anywhere over the window. */
  pageDragging?: boolean;
  /** What is being dragged, e.g. "PDF file" or "3 files" (names are hidden until drop). */
  dragLabel?: string;
  onPageChange: (page: PageType) => void;
  onFileAdd: (file: { name: string; type: 'file'; fileType: string; notes?: string; slug?: string }) => void;
  theme: 'dark' | 'light';
  user?: User | null;
  /** `waiting`: what was dropped before signing in, named in the dialog. */
  triggerLoginModal?: (waiting?: Waiting) => void;
  onSetSecureUpload?: (enabled: boolean) => Promise<{ error?: { message: string; code?: string } | null }>;
  /** `waiting`: this many uploads go on once Telegram is linked again (the dialog says "Reconnect"). */
  onRequestLinkTelegram?: (waiting?: number) => void;
  pendingDropFiles?: File[] | null;
  folders?: string[];
  onConsumePendingDrop?: () => void;
  onCreateFolder?: (name: string) => Promise<unknown>;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes * 10) / 10} B`; // a speed is rarely whole bytes
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return 'under 1s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

/** The server's words for a waiting Secure upload that ran out of time (telegramPush.ts). */
const EXPIRED = 'Telegram was not reconnected within 24 hours.';

// Files that can never be stored as they are: refused before sending, and not offered a Retry.
const TOO_LARGE = 'File is too large';
const EMPTY_FILE = 'File is empty (0 bytes)';
const cantStore = (error?: string) => error === TOO_LARGE || error === EMPTY_FILE;

/** A short, plain reason for a failed row. The full server text stays available on expand. */
function plainReason(error?: string): string {
  const e = (error || '').toLowerCase();
  if (!e) return 'Upload failed';
  if (e.includes('telegram link') || e.includes('re-link')) return 'Link Telegram to upload';
  if (e.includes('storage') || e.includes('telegram') || e.includes('unavailable')) return 'Couldn’t save to storage';
  if (e.includes('too large')) return 'File is too large';
  if (e.includes('network') || e.includes('timeout') || e.includes('timed out') || e.includes('offline')) return 'Connection lost';
  if (e.includes('restart')) return 'Server restarted';
  return error!.length <= 40 ? error! : 'Upload failed';
}

/** Upload settings kept for this tab, so they survive a reload but not a new visit. */
const kept = (key: string) => { try { return sessionStorage.getItem(key) ?? ''; } catch { return ''; } };
const keep = (key: string, value: string) => { try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch { /* blocked */ } };

const UploadPage: React.FC<UploadPageProps> = ({
  onPageChange,
  onFileAdd,
  user,
  triggerLoginModal,
  onSetSecureUpload,
  onRequestLinkTelegram,
  pendingDropFiles,
  onConsumePendingDrop,
  pageDragging = false,
  dragLabel = 'Drop to upload',
}) => {
  const toast = useToast();
  const navigate = useNavigate();
  const secureEnabled = Boolean(user?.secure_upload_enabled);

  type QueueStatus = 'pending' | 'uploading' | 'processing' | 'done' | 'error' | 'cancelled' | 'paused' | 'asking';
  interface QueueItem {
    id: string;
    file: File;
    status: QueueStatus;
    progress: number;
    uploadedBytes: number;
    /** Bytes the server already held when this attempt started (resume), so speed counts only new bytes. */
    startBytes?: number;
    /** When this attempt began sending: several files can be on their way at once. */
    startedAt?: number;
    /** Sent in resumable chunks: can pause, and Retry continues where it stopped. */
    resumable?: boolean;
    /** "Reconnecting" / "Waiting for connection" while chunks retry. */
    waiting?: string;
    totalBytes: number;
    uploadId: string;
    backendTrace?: string[];
    thumbnail?: string;
    thumbnailPending?: boolean;
    slug?: string;
    /** Stored as Secure or Standard, fixed when it is sent; undefined while waiting (follows the setting). */
    secure?: boolean;
    error?: string;
    uploadDurationMs?: number; // total time taken for a completed upload
    /** Part of a folder upload (FolderGroup.id). */
    groupId?: string;
    /** Directory inside that folder ('' = its root), as cleaned for the server. */
    dir?: string;
    /** Folder the drop goes into (folder uploads); single files use "Store in" at upload time. */
    folderId?: string | null;
    /** Waiting when another folder was opened: keeps the "Store in" it was queued with (folderId). */
    pinned?: boolean;
    /** Phase 6: this file is already in the vault (same SHA-256 + size). */
    dup?: { match: DupMatch; sha256: string; outcome?: 'skipped' | 'instant' };
    /** 0..1 while hashing to look for a copy (only when a drop of the same size exists). */
    checking?: number;
    /** Received, but waiting on the server until Telegram storage works again (SecurePause.tsx). */
    held?: boolean;
    /** Waited 24 hours and was removed. */
    expired?: boolean;
    /** "Upload anyway": skip the duplicate check on the next try. */
    noDupCheck?: boolean;
    /** Queued while "Store in" was an encrypted folder. */
    vaultOnly?: boolean;
    /** Meant for an encrypted folder that was locked since: its name and picture stay hidden. */
    hidden?: boolean;
    /** The file's own name, when a folder upload stores it under another one. */
    pickName?: string;
    /** Fixed at the first try, so Retry and a file picked again after a reload keep what was chosen for them. */
    settings?: { access: 'restricted' | 'links' | 'link'; expiryAt?: string; notes?: string; tags?: string[] };
  }
  /** One folder upload: a grouped row in the queue; its files are ordinary queue items with groupId. */
  interface FolderGroup {
    id: string;
    name: string;
    state: 'preparing' | 'ready' | 'too_many' | 'failed';
    fileCount: number;
    bytes: number;
    /** Directories that hold files, root ('') first: one sub-row each. */
    dirs: string[];
    skipped: string[];
    /** Merge + Skip: files left out because the name was already there. */
    duplicates: number;
    itemCount: number;
    capped?: boolean;
    error?: string;
    hidden?: boolean;
    /** The folder it was put in; null = My Drops. */
    into: string | null;
  }
  const [queue, setQueue] = useState<QueueItem[]>([]);
  // Latest queue for the upload loop, which runs across renders.
  const queueRef = useRef<QueueItem[]>([]);
  queueRef.current = queue;
  /** Items sent in the current run; one summary toast fires once they all settle. */
  const runIds = useRef<Set<string>>(new Set());
  /** null = upload every waiting item; a set = only these (Retry). */
  const runOnly = useRef<Set<string> | null>(null);
  /** Items the current run already sent (so a failure is not retried in a loop). */
  const triedRef = useRef<Set<string>>(new Set());
  const queueSectionRef = useRef<HTMLElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const cancelRemainingRef = useRef(false);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  /** The account was left: nothing more goes out from here. App starts a new page for the next one. */
  const over = useRef(false);
  useEffect(() => {
    const stop = () => {
      over.current = true;
      cancelRemainingRef.current = true;
      for (const ac of abortControllersRef.current.values()) ac.abort();
    };
    over.current = false;
    const off = onLeaveAccount(stop);
    return () => { off(); stop(); };
  }, []);

  const [notes, setNotes] = useState('');
  // Phase 6: what to do when a file is already in the vault (remembered per device).
  const [dupMode, setDupModeState] = useState<DupMode>(getDupMode);
  /** "Do this for the rest" on an Ask row: applies to every later match until the page closes. */
  const dupForRest = useRef<'skip' | 'instant' | null>(null);
  // Who can open new drops (Drive-style sharing). Remembered between visits; each drop can change later.
  const [usualAccess, setUsualAccess] = useState<'restricted' | 'link'>(() => localStorage.getItem('vb-upload-access') === 'link' ? 'link' : 'restricted');
  const [uploadTags, setUploadTags] = useState<string[]>([]);
  const [namingFolder, setNamingFolder] = useState(false);
  const maxUploadBytes = useMaxUpload();
  const [tagDraft, setTagDraft] = useState('');
  const taggedSlugs = useRef<Set<string>>(new Set());
  const [tagsOpen, setTagsOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  /** Who can open an uploaded file, once that was changed in its Share dialog. */
  const [sharedNow, setSharedNow] = useState<Record<string, string>>({});
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ slug: string; state: { access: string } }>).detail; if (d?.slug) setSharedNow((m) => ({ ...m, [d.slug]: d.state.access })); };
    window.addEventListener(SHARE_CHANGED_EVENT, on);
    return () => window.removeEventListener(SHARE_CHANGED_EVENT, on);
  }, []);
  /** The one line of settings, opened with Change (before files are picked and after an upload). */
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<ExpiryPreset['value']>(() => (kept('vb-upload-expiry') as ExpiryPreset['value']) || 'none');
  // "Store in": a folder id from the tree (null = My Drops). Folder uploads land inside it too.
  const [targetId, setTargetId] = useState<string | null>(() => getUploadFolder() ?? (kept(UPLOAD_FOLDER_KEY) || null));
  const tree = useFolders();
  const [folderOpen, setFolderOpen] = useState(false);
  const reduce = useReducedMotion();
  const [folderDrag, setFolderDrag] = useState(false);
  // Play the folder's drop sequence whenever files join the queue (drop, paste or browse).
  const [dropKey, setDropKey] = useState(0);
  const [dropName, setDropName] = useState('Drop to upload');
  const prevQueueLen = useRef(0);
  const [changingStorage, setChangingStorage] = useState(false);
  const [customExpiryDate, setCustomExpiryDate] = useState(() => kept('vb-upload-expiry-date'));
  // A reload must not quietly send the next file somewhere else, or without its expiry.
  useEffect(() => { keep(UPLOAD_FOLDER_KEY, targetId ?? ''); }, [targetId]);
  useEffect(() => { keep('vb-upload-expiry', selectedPreset === 'none' ? '' : selectedPreset); keep('vb-upload-expiry-date', customExpiryDate); }, [selectedPreset, customExpiryDate]);

  const invalidExpiry = selectedPreset === 'custom' && !(new Date(customExpiryDate).getTime() > Date.now());
  // A folder deleted meanwhile falls back to My Drops (only once the tree is known).
  const target = user && targetId && (!tree.loaded || tree.byId.has(targetId)) ? targetId : null;
  // A folder with a share link: its files are shared too unless "Only me" is picked, for this folder only.
  const [sharedPick, setSharedPick] = useState<{ root: string; value: 'restricted' | 'links' | 'link' } | null>(null);
  const sharedRoot = sharedAbove(tree.folders, target);
  const shareAccess = sharedRoot ? (sharedPick?.root === sharedRoot.id ? sharedPick.value : 'links') : usualAccess;
  const accessText = shareAccess === 'link' ? 'Anyone with the link' : shareAccess === 'links' ? 'People with this folder’s link' : 'Only me';
  /** "People with this folder's link" is about the folder on the page. A file going elsewhere stays private. */
  const accessIn = (folderId: string | null | undefined, chosenAccess: typeof shareAccess, root?: string) =>
    (chosenAccess === 'links' && (!root || sharedAbove(getFoldersSnapshot(), folderId)?.id !== root) ? 'restricted' : chosenAccess);
  const targetName = (id: string | null) => (id ? tree.byId.get(id)?.name ?? 'this folder' : 'My Drops');
  const folderOptions = (() => {
    const out: { value: string; label: string }[] = [{ value: '', label: 'My Drops' }];
    const walk = (parent: string | null, path: string[]) => {
      for (const f of tree.children(parent) as FolderNode[]) {
        const p = [...path, f.name];
        // A long path keeps its start and its own name; cut at the end, a folder and its subfolder look the same.
        const full = p.join(' / ');
        const short = path.length && full.length > 42 ? `${path[0].length > 14 ? `${path[0].slice(0, 13)}…` : path[0]} / ${path.length > 1 ? '… / ' : ''}${f.name}` : full;
        out.push({ value: f.id, label: short });
        if (path.length < 40) walk(f.id, p);
      }
    };
    walk(null, []);
    return out;
  })();
  const [groups, setGroups] = useState<FolderGroup[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [skippedOpen, setSkippedOpen] = useState<Set<string>>(new Set());
  const toggleIn = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const [clash, setClash] = useState<null | { name: string; where: string; suggested: string; others: number; resolve: (c: ClashChoice | null) => void }>(null);
  /** Set by "+ New → Upload folder" when the browser may have blocked the picker: the button glows. */
  const [pickFolderHint, setPickFolderHint] = useState(false);
  const folderInputRef = useRef<HTMLInputElement>(null);
  /** The upload loop is running (read synchronously by folder uploads that join a run). */
  const uploadingRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const thumbnails = useRef(new WeakMap<File, Promise<string | undefined>>());
  const thumbnailQueue = useRef<Promise<unknown>>(Promise.resolve());

  const nameOf = (it: QueueItem) => (it.hidden ? LOCKED_NAME : it.file.name);
  const groupNameOf = (g: FolderGroup) => (g.hidden ? 'Encrypted folder' : g.name);
  const updateItem = (id: string, patch: Partial<QueueItem>) => {
    // A picture that was still being made when the folder was locked comes too late.
    setQueue((q) => q.map((it) => (it.id === id ? { ...it, ...patch, ...(it.hidden && patch.thumbnail && { thumbnail: undefined }) } : it)));
  };

  const newItem = (file: File, extra?: Partial<QueueItem>): QueueItem => ({
    id: crypto.randomUUID(),
    file,
    status: 'pending',
    progress: 0,
    uploadedBytes: 0,
    totalBytes: file.size,
    uploadId: crypto.randomUUID(),
    vaultOnly: intoEncrypted || undefined,
    ...extra,
  });
  const thumbable = (file: File) => /^(image|video|text)\//.test(file.type) || /\.(pdf|txt|md|csv|json|log|ya?ml|js|jsx|ts|tsx|py|css|html?|sh|sql)$/i.test(file.name);

  /** Files a reload interrupted, picked again: they go on where they stopped. Returns the other files. */
  const resumeSaved = (files: File[]): File[] => {
    if (!user || !getTransfers().saved.length) return files;
    const { matches, others, unclear } = takeSaved(files);
    if (unclear) toast.info(`${unclear} ${unclear === 1 ? 'file has' : 'files have'} copies in several folders. Choose the folder instead to finish ${unclear === 1 ? 'it' : 'them'}.`, 8000);
    if (!matches.length) return others;
    // Nothing of these was sent yet: a session under the same name, size and date is an identical file's,
    // and continuing it would report this one as stored without sending it.
    for (const { saved: s } of matches) if (!s.bytes) forgetResumable(s);
    const items = matches.map(({ saved: s, file }) => newItem(s.pickName ? new File([file], s.name, { type: file.type, lastModified: file.lastModified }) : file, {
      groupId: s.group?.id, dir: s.dir, pickName: s.pickName,
      // A folder deleted meanwhile falls back to My Drops, as in "Store in".
      folderId: s.folderId && tree.loaded && !tree.byId.has(s.folderId) ? null : s.folderId ?? null,
      resumable: s.bytes > 0, uploadedBytes: s.bytes, progress: s.size ? (s.bytes / s.size) * 100 : 0,
      settings: { access: s.access ?? 'restricted', expiryAt: s.expiryAt, notes: s.notes },
    }));
    queueRef.current = [...queueRef.current, ...items];
    setQueue((q) => [...q, ...items]);
    setGroups((gs) => {
      const next = [...gs];
      for (const { saved: s } of matches) {
        if (!s.group || next.some((g) => g.id === s.group!.id && g.state !== 'ready')) continue;
        const mine = queueRef.current.filter((it) => it.groupId === s.group!.id);
        const g: FolderGroup = {
          id: s.group.id, name: s.group.name, state: 'ready', fileCount: mine.length, bytes: mine.reduce((n, it) => n + it.file.size, 0),
          dirs: [...new Set(mine.map((it) => it.dir ?? ''))].sort(), skipped: [], duplicates: 0, itemCount: mine.length,
          into: (mine[0]?.dir ?? '').split('/').filter(Boolean).reduce((id: string | null, _) => tree.byId.get(id ?? '')?.parent_id ?? null, tree.byId.get(mine[0]?.folderId ?? '')?.parent_id ?? null),
        };
        const at = next.findIndex((x) => x.id === g.id);
        if (at < 0) next.push(g); else next[at] = { ...next[at], fileCount: g.fileCount, bytes: g.bytes, dirs: g.dirs };
      }
      return next;
    });
    startRun(items.map((it) => it.id));
    return others;
  };

  /** Folders dropped before signing in. Files wait in the queue. */
  const [waitingFolders, setWaitingFolders] = useState<CollectedFolder[]>([]);
  const waitingOf = (items: QueueItem[], folders: CollectedFolder[]): Waiting | null => {
    const count = items.length + folders.length;
    return count ? { name: folders[0]?.name ?? items[0].file.name, more: count - 1, folder: folders.length > 0, type: items[0]?.file.type } : null;
  };
  const waiting = user ? null : waitingOf(queue, waitingFolders);
  const forgetWaiting = () => { setQueue([]); setWaitingFolders([]); };
  // Signed in: a folder still waits for "Upload", as loose files do. Signing in is not a yes to sending it.
  const foldersToSend = user ? waitingOf([], waitingFolders) : null;

  const enqueueFiles = (picked: File[]) => {
    const files = resumeSaved(picked);
    // Same cap for both modes: big files are stored on Telegram in parts. The server is the authority.
    const limitBytes = maxUploadBytes;
    const limitLabel = `${Math.round(maxUploadBytes / 1024 ** 3)} GB`;
    const items: QueueItem[] = [];
    for (const file of files) {
      if (file.size > limitBytes) {
        toast.error(`${file.name}: exceeds ${limitLabel} limit`);
        continue;
      }
      if (!user && file.size === 0) { toast.error(`${file.name}: ${EMPTY_FILE}`); continue; }
      // Telegram can't hold a file with nothing in it. Say so at once; the other files go on.
      items.push(newItem(file, file.size === 0 ? { status: 'error', error: EMPTY_FILE } : undefined));
    }
    for (const item of items) {
      if (!/^(image|video|text)\//.test(item.file.type) && !/\.(pdf|txt|md|csv|json|log|ya?ml|js|jsx|ts|tsx|py|css|html?|sh|sql)$/i.test(item.file.name)) continue;
      item.thumbnailPending = true;
      let preview = thumbnails.current.get(item.file);
      if (!preview) {
        preview = thumbnailQueue.current.then(() => generateThumbnail(item.file)).catch(() => undefined);
        thumbnailQueue.current = preview;
        thumbnails.current.set(item.file, preview);
      }
      void preview.then(thumbnail => updateItem(item.id, { thumbnailPending: false, thumbnail }));
    }
    if (items.length > 0) {
      setQueue((q) => [...q, ...items]);
      const ask = !user && waitingOf([...queueRef.current, ...items], waitingFolders);
      if (ask) triggerLoginModal?.(ask);
    }
  };

  const enqueueRef = useRef(enqueueFiles);
  enqueueRef.current = enqueueFiles;

  const removeItem = (id: string) => {
    const item = queue.find((it) => it.id === id);
    // A waiting file is on the server: leaving the row's file there would store it later after all.
    if (item?.held && item.slug) {
      void fetch(`${BASE_URL}/mydrops/${encodeURIComponent(item.slug)}`, { method: 'DELETE', headers: authHeader() }).then((r) => {
        if (!r.ok && r.status !== 404) throw new Error();
        updateItem(id, { status: 'cancelled', error: 'Cancelled', held: false });
        refreshDropsSoon();
      }).catch(() => toast.error(`Couldn’t cancel ${nameOf(item)}. Try again.`));
      return;
    }
    const ac = abortControllersRef.current.get(id);
    if (ac) {
      ac.abort();
      abortControllersRef.current.delete(id);
    }
    // Bytes kept on the server for resuming are freed too (a stored drop is left alone by the server).
    if (item && item.status !== 'processing' && item.status !== 'done') void discardResumable(sent(item));
    if (item && (item.status === 'uploading' || item.status === 'processing')) {
      updateItem(id, { status: 'cancelled', error: 'Cancelled' });
    } else {
      // A failed drop is already gone on the server, so removing the row is all that is left.
      runIds.current.delete(id);
      setQueue((q) => q.filter((it) => it.id !== id));
    }
  };

  /** Pause keeps the server session: Resume continues from the bytes already there. */
  const pauseItem = (id: string) => {
    abortControllersRef.current.get(id)?.abort('pause');
  };

  // Retry (and Resume) sends the file again under a fresh id. A resumable session continues from the
  // server's offset; otherwise the server discarded the failed drop, so nothing duplicates.
  const retryItem = (id: string) => {
    setQueue((q) => q.map((it) => it.id === id
      ? { ...it, status: 'pending', error: undefined, waiting: undefined, slug: undefined, backendTrace: undefined, uploadId: crypto.randomUUID(),
          ...(it.resumable ? {} : { progress: 0, uploadedBytes: 0 }) }
      : it));
    if (isUploading) {
      runOnly.current?.add(id);
      triedRef.current.delete(id); // Retry/Resume pressed mid-run: this run picks it up again
    } else {
      runOnly.current = new Set([id]);
      setRetryTick((t) => t + 1);
    }
  };
  const [retryTick, setRetryTick] = useState(0);

  const clearFinished = () => {
    const left = queue.filter((it) => it.status !== 'done' && it.status !== 'cancelled' && !it.expired);
    setQueue(left);
    // A folder row goes once none of its files are left (or it never started: too many items, failed).
    setGroups((gs) => gs.filter((g) => g.state === 'preparing' || (g.state === 'ready' && left.some((it) => it.groupId === g.id))));
  };

  // ── Folder uploads ────────────────────────────────────────────────────────
  /** Upload these items now: they join a running upload, or start one of their own. */
  const startRun = (ids: string[]) => {
    if (!ids.length) return;
    if (uploadingRef.current) {
      for (const id of ids) { runOnly.current?.add(id); triedRef.current.delete(id); }
    } else {
      runOnly.current = new Set(ids);
      setRetryTick((t) => t + 1);
    }
  };
  /** Retry / Resume many rows at once (a folder's failed or paused files). */
  const requeue = (ids: Set<string>) => {
    const reset = (it: QueueItem): QueueItem => ids.has(it.id)
      ? { ...it, status: 'pending', error: undefined, waiting: undefined, slug: undefined, backendTrace: undefined, uploadId: crypto.randomUUID(),
          ...(it.resumable ? {} : { progress: 0, uploadedBytes: 0 }) }
      : it;
    queueRef.current = queueRef.current.map(reset);
    setQueue((q) => q.map(reset));
    startRun([...ids]);
  };
  const groupItems = (groupId: string) => queueRef.current.filter((it) => it.groupId === groupId);
  const pauseGroup = (groupId: string) => {
    const items = groupItems(groupId);
    const waiting = new Set(items.filter((it) => it.status === 'pending').map((it) => it.id));
    queueRef.current = queueRef.current.map((it) => (waiting.has(it.id) ? { ...it, status: 'paused' } : it));
    setQueue((q) => q.map((it) => (waiting.has(it.id) ? { ...it, status: 'paused' } : it)));
    for (const it of items) if (it.status === 'uploading') pauseItem(it.id);
  };
  const resumeGroup = (groupId: string, which: 'paused' | 'error') =>
    requeue(new Set(groupItems(groupId).filter((it) => it.status === which).map((it) => it.id)));
  /** Cancel everything not yet stored; a folder that never started is just removed. */
  const cancelGroup = (groupId: string) => {
    const items = groupItems(groupId);
    const unsent = new Set(items.filter((it) => it.status === 'pending' || it.status === 'paused').map((it) => it.id));
    for (const it of items) {
      if (it.status === 'paused') void discardResumable(sent(it));
      if (it.status === 'uploading') abortControllersRef.current.get(it.id)?.abort();
    }
    const cancel = (it: QueueItem): QueueItem => (unsent.has(it.id) ? { ...it, status: 'cancelled', error: 'Cancelled' } : it);
    queueRef.current = queueRef.current.map(cancel);
    setQueue((q) => q.map(cancel));
  };
  const dismissGroup = (groupId: string) => {
    queueRef.current = queueRef.current.filter((it) => it.groupId !== groupId);
    setQueue((q) => q.filter((it) => it.groupId !== groupId));
    setGroups((gs) => gs.filter((g) => g.id !== groupId));
  };
  const patchGroup = (id: string, patch: Partial<FolderGroup>) => setGroups((gs) => gs.map((g) => (g.id === id ? { ...g, ...patch } : g)));

  /**
   * Folder upload: drop system files (already done by the collector), stop over 10,000 items, ask about a
   * name clash, create the whole tree in one call, then queue every file with its folder id and start.
   */
  const startFolders = async (list: CollectedFolder[]) => {
    if (!list.length) return;
    if (!user) {
      const all = [...waitingFolders, ...list];
      setWaitingFolders(all);
      triggerLoginModal?.(waitingOf(queueRef.current, all) ?? undefined);
      return;
    }
    const parent = target;
    const where = targetName(parent);
    const entries = list.map((f) => {
      const tooMany = Boolean((f as CollectedFolder & { capped?: boolean }).capped) || folderItemCount(f) > MAX_FOLDER_ITEMS;
      const g: FolderGroup = {
        id: crypto.randomUUID(), name: cleanSegment(f.name) || 'Folder', state: tooMany ? 'too_many' : 'preparing',
        fileCount: f.files.length, bytes: f.files.reduce((n, x) => n + x.file.size, 0), dirs: [], skipped: f.skipped,
        duplicates: 0, into: parent, itemCount: folderItemCount(f), capped: (f as CollectedFolder & { capped?: boolean }).capped,
      };
      return { f, g };
    });
    setGroups((gs) => [...gs, ...entries.map((e) => e.g)]);
    const todo = entries.filter((e) => e.g.state === 'preparing');
    let checks: Awaited<ReturnType<typeof checkFolderTree>>[];
    try {
      checks = await Promise.all(todo.map((e) => checkFolderTree(parent, e.g.name)));
    } catch (err) {
      for (const e of todo) patchGroup(e.g.id, { state: 'failed', error: err instanceof Error ? err.message : 'Could not create the folders' });
      return;
    }
    let remembered: ClashChoice | null = null;
    const clashesLeft = (from: number) => checks.slice(from).filter((c) => c.exists).length;
    for (let k = 0; k < todo.length; k++) {
      const { f, g } = todo[k];
      let choice: ClashChoice = { mode: 'keep_both', dup: 'skip', applyAll: false };
      if (checks[k].exists) {
        if (remembered) choice = remembered;
        else {
          const answer = await new Promise<ClashChoice | null>((resolve) =>
            setClash({ name: g.name, where, suggested: checks[k].suggested, others: clashesLeft(k + 1), resolve }));
          if (!answer) { dismissGroup(g.id); continue; }
          choice = answer;
          if (answer.applyAll) remembered = answer;
        }
      }
      try {
        if (over.current) return;
        const made = await createFolderTree(parent, g.name, f.dirs.map(cleanDir).filter(Boolean), choice.mode);
        if (over.current) return;
        const items: QueueItem[] = [];
        const taken = new Map<string, Set<string>>();
        let duplicates = 0;
        for (const { file, dir } of f.files) {
          const key = cleanDir(dir);
          let names = taken.get(key);
          if (!names) { names = new Set((made.existing[key] ?? []).map((n) => n.toLowerCase())); taken.set(key, names); }
          let upload = file;
          if (names.has(file.name.toLowerCase())) {
            if (choice.mode === 'merge' && choice.dup === 'skip') { duplicates++; continue; }
            upload = new File([file], numberedName(file.name, names), { type: file.type, lastModified: file.lastModified });
          } else names.add(file.name.toLowerCase());
          const refused = file.size > maxUploadBytes ? TOO_LARGE : file.size === 0 ? EMPTY_FILE : undefined;
          items.push(newItem(upload, {
            groupId: g.id, dir: key, folderId: made.map[key] ?? made.root_id, pickName: upload === file ? undefined : file.name,
            ...(refused ? { status: 'error' as const, error: refused } : {}),
          }));
        }
        const dirs = [...new Set(items.map((it) => it.dir!))].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, undefined, { numeric: true })));
        patchGroup(g.id, { state: 'ready', name: made.root_name, dirs, duplicates, fileCount: items.length, bytes: items.reduce((n, it) => n + it.file.size, 0) });
        queueRef.current = [...queueRef.current, ...items];
        setQueue((q) => [...q, ...items]);
        startRun(items.filter((it) => it.status === 'pending').map((it) => it.id));
        if (!items.length) toast.success(duplicates ? `Every file in ${made.root_name} was already there` : `${made.root_name} created`);
      } catch (err) {
        patchGroup(g.id, { state: 'failed', error: err instanceof Error ? err.message : 'Could not create the folders' });
      }
    }
  };
  const startFoldersRef = useRef(startFolders);
  startFoldersRef.current = startFolders;
  const pageChangeRef = useRef(onPageChange);
  pageChangeRef.current = onPageChange;

  const handleFolderSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (folderInputRef.current) folderInputRef.current.value = '';
    setPickFolderHint(false);
    // The folder of an interrupted upload picked again: finish that one instead of adding a second folder.
    const rest = resumeSaved(files);
    if (rest.length === files.length && files.length) void startFolders(collectFromRelativePaths(files));
  };
  const pickFolder = () => { setPickFolderHint(false); folderInputRef.current?.click(); };

  // Folders dropped anywhere (GlobalDropOverlay reads the entries and hands them over).
  useEffect(() => {
    const onDrop = (e: Event) => {
      const detail = (e as CustomEvent<{ dirs: Parameters<typeof collectFromEntries>[0]; handled?: boolean }>).detail;
      if (!detail?.dirs?.length) return;
      detail.handled = true;
      pageChangeRef.current('upload');
      void collectFromEntries(detail.dirs).then((list) => startFoldersRef.current(list)).catch(() => toast.error('Could not read the dropped folder'));
    };
    // My Drops "+ New → Upload folder": open the picker for that folder. The click still carries the user's
    // gesture, so the picker normally opens; if the browser blocks it, the Upload page shows a glowing button.
    const onUploadFolder = (e: Event) => {
      const detail = (e as CustomEvent<{ folderId?: string | null; handled?: boolean }>).detail;
      if (detail) detail.handled = true;
      aimRef.current(detail?.folderId ?? null); // files already waiting keep their folder
      pageChangeRef.current('upload');
      setPickFolderHint(true);
      try { folderInputRef.current?.click(); } catch { /* blocked: the hint stays */ }
    };
    window.addEventListener('vb-folder-drop', onDrop);
    window.addEventListener('vb-upload-folder', onUploadFolder);
    return () => { window.removeEventListener('vb-folder-drop', onDrop); window.removeEventListener('vb-upload-folder', onUploadFolder); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!pickFolderHint) return;
    const t = setTimeout(() => setPickFolderHint(false), 12_000);
    return () => clearTimeout(t);
  }, [pickFolderHint]);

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

  // Consume each drop once, including Strict Mode's effect replay.
  const consumedDropRef = useRef<File[] | null>(null);
  useEffect(() => {
    if (!pendingDropFiles || pendingDropFiles === consumedDropRef.current) return;
    consumedDropRef.current = pendingDropFiles;
    enqueueFiles(pendingDropFiles);
    onConsumePendingDrop?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDropFiles]);

  const noteHereRef = useRef(() => {});
  noteHereRef.current = () => { if (!target) setUploadFolder(null); navigate(target ? `/text?folder=${encodeURIComponent(target)}` : '/text'); };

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
        enqueueRef.current(pastedFiles);
        toast.success(`Pasted ${pastedFiles.length} file${pastedFiles.length === 1 ? '' : 's'}`);
        return;
      }
      // Text becomes a note in the "Store in" folder. Only here: this page stays mounted behind the others.
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim() || !window.location.pathname.startsWith('/upload') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      pasteIntoNote(text);
      noteHereRef.current();
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Speed / ETA helpers ────────────────────────────────────────────────────
  /** Bytes sent in this attempt (a resumed upload starts above 0). */
  const sentBytes = (item: QueueItem) => Math.max(0, item.uploadedBytes - (item.startBytes ?? 0));
  const getUploadSpeedString = (item: QueueItem) => {
    if (!item.startedAt || item.status !== 'uploading') return '';
    const elapsedMs = Date.now() - item.startedAt;
    if (elapsedMs < 1000) return '';
    if (sentBytes(item) <= 0) return '';
    return `${formatBytes(sentBytes(item) / (elapsedMs / 1000))}/s`;
  };

  const getUploadEtaString = (item: QueueItem) => {
    if (!item.startedAt || item.status !== 'uploading') return '';
    const elapsedMs = Date.now() - item.startedAt;
    if (elapsedMs < 3000) return 'calculating…';
    const loaded = item.uploadedBytes;
    const total = item.totalBytes || item.file.size;
    if (sentBytes(item) <= 0) return 'calculating…';
    const speed = sentBytes(item) / (elapsedMs / 1000);
    const remainingSeconds = Math.round((total - loaded) / speed);
    if (remainingSeconds <= 0) return '';
    return remainingSeconds < 60
      ? `${remainingSeconds}s remaining`
      : `${Math.floor(remainingSeconds / 60)}m ${remainingSeconds % 60}s remaining`;
  };

  // ── ETA total minutes — used for smart warnings ────────────────────────────
  const getEtaMinutes = (item: QueueItem): number | null => {
    const startTime = item.startedAt;
    if (!startTime || item.status !== 'uploading') return null;
    const elapsedMs = Date.now() - startTime;
    if (elapsedMs < 5000) return null;
    const loaded = item.uploadedBytes;
    const total = item.totalBytes || item.file.size;
    if (sentBytes(item) <= 0) return null;
    const speed = sentBytes(item) / (elapsedMs / 1000);
    return Math.round((total - loaded) / speed / 60);
  };

  // ── Smart warning for large/slow uploads ──────────────────────────────────
  const getUploadWarning = (item: QueueItem): { msg: string; kind: 'slowspeed' | 'throttle' | 'longtime' } | null => {
    if (item.status !== 'uploading') return null;
    if (!item.secure) return null;

    const startTime = item.startedAt;
    if (!startTime || Date.now() - startTime < 8000) return null; // wait 8s before showing any warning

    let speedBps = 0;
    let total = item.totalBytes || item.file.size;
    if (item.status === 'uploading') {
      const elapsed = Date.now() - startTime;
      speedBps = sentBytes(item) / (elapsed / 1000);
    }

    if (speedBps <= 0) return null;

    const etaMins = getEtaMinutes(item);
    const speedMBps = speedBps / (1024 * 1024);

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

  /** Folder files refresh My Drops at most every 2 s, not once per file. */
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshDropsSoon = () => {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => { refreshTimer.current = null; if (!over.current) onFileAdd({ name: '', type: 'file', fileType: 'file' }); }, 2000);
  };

  /** Returns the matching drop when this exact file is already stored, else null (errors → null). */
  const findCopy = async (item: QueueItem, signal: AbortSignal): Promise<{ match: DupMatch; sha256: string } | null> => {
    try {
      if (!(await knownSizes([item.file.size])).has(item.file.size)) return null;
      updateItem(item.id, { checking: 0 });
      let last = 0;
      const sha256 = await hashFile(item.file, (f) => { if (f - last >= 0.02 || f === 1) { last = f; updateItem(item.id, { checking: f }); } }, signal);
      const match = await lookupDuplicate(sha256, item.file.size);
      updateItem(item.id, { checking: undefined });
      return match ? { match, sha256 } : null;
    } catch (e) {
      updateItem(item.id, { checking: undefined });
      if ((e as Error)?.name === 'AbortError') throw e;
      return null;
    }
  };
  /** A new drop that uses the stored copy: own name, folder, expiry and note; nothing is uploaded. */
  const addInstantly = async (item: QueueItem, found: { match: DupMatch; sha256: string }, startMs = Date.now()): Promise<boolean> => {
    try {
      const { expiryAt, notes: note } = item.settings ?? {}; // set when the check ran (uploadOne)
      const r = await copyDrop(found.match.slug, { sha256: found.sha256, name: item.file.name, folder_id: item.folderId ?? null, ...(expiryAt && { expiry_at: expiryAt }), ...(note && { notes: note }) });
      updateItem(item.id, { status: 'done', secure: r.storage_mode === 'secure', progress: 100, uploadedBytes: item.file.size, slug: r.slug, checking: undefined, dup: { ...found, outcome: 'instant' }, uploadDurationMs: Date.now() - startMs });
      refreshDropsSoon();
      return true;
    } catch (e) {
      updateItem(item.id, { status: 'error', checking: undefined, error: e instanceof Error ? e.message : 'Could not add it' });
      return false;
    }
  };
  /** Ask row buttons. "Upload anyway" queues the file again without the check. */
  const answerDup = (id: string, answer: 'instant' | 'skip' | 'upload', forRest: boolean) => {
    if (forRest && answer !== 'upload') dupForRest.current = answer;
    const apply = (it: QueueItem) => {
      if (!it.dup || it.status !== 'asking') return;
      if (answer === 'skip') updateItem(it.id, { status: 'cancelled', error: 'Already in your vault', dup: { ...it.dup, outcome: 'skipped' } });
      else if (answer === 'instant') void addInstantly(it, it.dup);
      else { queueRef.current = queueRef.current.map((q) => (q.id === it.id ? { ...q, noDupCheck: true } : q)); updateItem(it.id, { noDupCheck: true }); retryItem(it.id); }
    };
    for (const it of queueRef.current) if (it.id === id || (forRest && answer !== 'upload' && it.status === 'asking')) apply(it);
  };

  /** Where a queued file goes. */
  const destOf = (it: QueueItem) => destination(it, target, isEncryptedFolder);
  /** What the page shows right now: a running upload loop belongs to an earlier render. */
  const chosen = useRef({ target, shareAccess, sharedRoot: sharedRoot?.id, selectedPreset, customExpiryDate, notes, uploadTags });
  chosen.current = { target, shareAccess, sharedRoot: sharedRoot?.id, selectedPreset, customExpiryDate, notes, uploadTags };
  useEffect(() => onFolderOpened((id) => aimRef.current(id)), []);
  const aimRef = useRef<(id: string | null) => void>(() => {});
  aimRef.current = (id) => {
    if (id === target) return;
    setQueue((q) => q.map((it) => (it.status === 'pending' && staysBehind(it, target, id, isEncryptedFolder) ? { ...it, folderId: target, pinned: true } : it)));
    setTargetId(id);
  };

  /** Files going into an encrypted folder: the encrypted form of each, kept so pause and retry continue the same bytes. */
  const sealed = useRef(new Map<string, EncryptedSource>());
  const sent = (item: QueueItem) => sealed.current.get(item.id) ?? item.file;
  const isEncryptedFolder = (id?: string | null) => !!id && !!getFoldersSnapshot().find((f) => f.id === id)?.encrypted;
  // Locked: files already in an encrypted folder leave the list; the ones still on their way there lose
  // their name and picture until it is open again.
  const vaultStatus = useVault().status;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (vaultStatus !== 'locked' && vaultStatus !== 'open') return;
    const locked = vaultStatus === 'locked';
    if (!locked) wasOpen.current = true; else if (!wasOpen.current) return; // not unlocked yet: these were only just picked
    const secret = (it: QueueItem) => isEncryptedFolder(destOf(it));
    const groupsIn = new Set(queueRef.current.filter((it) => it.groupId && secret(it)).map((it) => it.groupId));
    if (locked) {
      for (const it of queueRef.current) if (secret(it)) thumbnails.current.delete(it.file);
      if (queueRef.current.some(secret)) setDropName('Drop to upload'); // the folder drawing shows the last name
    }
    setQueue((q) => q.filter((it) => !(locked && it.status === 'done' && secret(it)))
      .map((it) => (secret(it) && !!it.hidden !== locked ? { ...it, hidden: locked, ...(locked && { thumbnail: undefined, thumbnailPending: false }) } : it)));
    setGroups((gs) => gs.map((g) => (groupsIn.has(g.id) && !!g.hidden !== locked ? { ...g, hidden: locked } : g)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultStatus]);
  const LOCKED = 'Unlock encrypted folders first';
  /** Chosen folder is encrypted: the mode and link choices mean something else there, so they say so. */
  const intoEncrypted = !!target && !!tree.byId.get(target)?.encrypted;

  const uploadOne = async (item: QueueItem): Promise<boolean> => {
    if (over.current) return false;
    const startMs = Date.now();
    const ac = new AbortController();
    abortControllersRef.current.set(item.id, ac);
    runIds.current.add(item.id);
    const now = chosen.current, to = destination(item, now.target, isEncryptedFolder);
    // Sent partly in the clear before: those bytes are of no use to an encrypted folder.
    if (item.settings && to !== (item.folderId ?? null) && item.resumable) { void discardResumable(item.file); item = { ...item, resumable: false }; }
    item = { ...item, folderId: to, settings: item.settings
      ?? { access: accessIn(to, now.shareAccess, now.sharedRoot), expiryAt: computeExpiryAt(now.selectedPreset, now.customExpiryDate), notes: now.notes.trim() || undefined, tags: now.uploadTags } };
    const settings = item.settings!;
    let release: (() => void) | undefined;
    updateItem(item.id, { settings, secure: secureEnabled, folderId: item.folderId, status: 'uploading', startedAt: startMs, error: undefined, waiting: undefined, ...(item.resumable ? {} : { progress: 0, uploadedBytes: 0 }) });
    try {
      // A folder made elsewhere a moment ago: know whether it is encrypted before any byte leaves this device.
      if (item.folderId && !getFoldersSnapshot().some((f) => f.id === item.folderId)
        && !(await refreshFolders()).some((f) => f.id === item.folderId)) throw new Error('That folder no longer exists');
      const encrypted = isEncryptedFolder(item.folderId);
      if (lostItsVault(item, to, isEncryptedFolder)) throw new Error('Its encrypted folder is gone. Choose where to store it, then retry.');
      if (encrypted && !sealed.current.has(item.id) && !await requireVault()) {
        // Asked once for the whole queue, not once per file.
        const rest = new Set(queueRef.current.filter((it) => it.id === item.id || (it.status === 'pending' && isEncryptedFolder(destOf(it)))).map((it) => it.id));
        queueRef.current = queueRef.current.map((it) => (rest.has(it.id) ? { ...it, status: 'error', error: LOCKED } : it));
        for (const id of rest) updateItem(id, { status: 'error', error: LOCKED });
        return false;
      }
      if (encrypted) release = (await engine()).hold();
      // Phase 6: same size already in the vault → hash it here and look for that exact file. Folder
      // uploads and resumed files skip this (their rows don't ask), and a failed check just uploads.
      if (user && !encrypted && !item.groupId && !item.noDupCheck && !item.resumable && item.file.size > 0) {
        const found = await findCopy(item, ac.signal);
        if (found) {
          const choice = dupForRest.current ?? (dupMode === 'ask' ? null : dupMode);
          if (choice === 'skip') { updateItem(item.id, { status: 'cancelled', error: 'Already in your vault', checking: undefined, dup: { ...found, outcome: 'skipped' } }); return false; }
          if (ac.signal.aborted) return false;
          if (choice === 'instant') return await addInstantly(item, found, startMs);
          updateItem(item.id, { status: 'asking', checking: undefined, dup: found });
          return false;
        }
      }
      const thumbnailOf = async () => thumbnails.current.get(item.file)
        ?? (item.groupId && thumbable(item.file) ? generateThumbnail(item.file).catch(() => undefined) : undefined);
      let source = sealed.current.get(item.id);
      if (encrypted && !source) {
        source = await (await engine()).encryptFile(item.file, settings.notes, false, settings.tags);
        sealed.current.set(item.id, source);
      }
      const options: Parameters<typeof uploadFileWithRetry>[1] = {
        upload_id: item.uploadId,
        access: settings.access,
        signal: ac.signal,
        onProgress: (progress: number, loaded: number, total: number) => {
          // Only track XHR transfer progress (HTTP upload to server).
          // Once progress hits 100, the server is still processing internally
          // but we don't block the user — we'll mark done when 201 arrives.
          // The request body also carries the form fields and thumbnail, so report bytes against the
          // file's own size: the row always shows the real file size.
          const size = item.file.size;
          updateItem(item.id, {
            progress: Math.min(progress, 99), // hold at 99 until server responds
            uploadedBytes: total > 0 ? Math.min(size, Math.round((loaded / total) * size)) : 0,
            totalBytes: size,
            status: 'uploading',
          });
        },
      };
      options.expiry_at = settings.expiryAt;
      const folderId = item.folderId ?? null;
      if (folderId) options.folder_id = folderId;
      if (settings.notes) options.notes = settings.notes;
      if (user?.id) options.user_id = user.id;
      // Folder files make their preview just before they go (thousands at once would queue up first).
      options.thumbnail = await thumbnailOf();
      // Resume sessions are keyed by name + size + date: an identical copy in another subfolder must not
      // pick up the session (and stored result) of the one sent before it.
      const same = (f: File) => f !== item.file && f.name === item.file.name && f.size === item.file.size && f.lastModified === item.file.lastModified;
      if (item.groupId && queueRef.current.some((o) => o.id !== item.id && same(o.file) && (o.status === 'done' || o.status === 'processing'))) forgetResumable(item.file);
      const size = item.file.size;
      let response: UploadResponse;
      try {
        // Chunked and resumable: a dropped connection, a pause or a reload continues from the server's offset.
        response = await uploadResumable(source ?? item.file, {
          userId: user?.id,
          signal: ac.signal,
          fields: {
            upload_id: item.uploadId, access: options.access, expiry_at: options.expiry_at, folder_id: options.folder_id ?? undefined,
            user_id: options.user_id,
            ...(source ? { enc: JSON.stringify(await source.record()), enc_thumb: options.thumbnail && await source.thumb(options.thumbnail) }
              : { notes: options.notes, thumbnail: options.thumbnail }),
          },
          onStart: (offset) => {
            updateItem(item.id, { resumable: true, startedAt: Date.now() /* the speed doesn't count a wait for space */, startBytes: offset, uploadedBytes: offset, totalBytes: size, progress: size ? Math.min(99, (offset / size) * 100) : 0 });
          },
          onProgress: (loaded) => updateItem(item.id, { status: 'uploading', uploadedBytes: Math.min(size, loaded), totalBytes: size,
            progress: size ? Math.min(99, (loaded / size) * 100) : 99 }),
          onWaiting: (reason) => updateItem(item.id, { waiting: reason ?? undefined }),
        });
      } catch (err) {
        if (!(err instanceof ResumableUnsupported) || source) throw err;
        // Older server: one request for the whole file.
        response = await uploadFileWithRetry(item.file, {
          ...options,
          maxRetries: 2,
          onRetry: (attempt: number, err: any) => {
            toast.info(`${nameOf(item)}: retry ${attempt}/2`);
            console.warn('Upload retry', attempt, err?.message);
          },
        });
      }
      // Server responded 201 — file is accepted. Telegram push runs in background.
      if (over.current) return true;
      if (item.groupId) refreshDropsSoon();
      else onFileAdd({
        name: response.file.name,
        type: 'file',
        fileType: getFileType(item.file),
        notes: notes || undefined,
        slug: response.slug,
      });
      const durationMs = Date.now() - startMs;
      // Kept while Telegram storage runs: if the server restarts meanwhile, Retry completes from its saved bytes.
      if (response.bg_upload) markReceived(sent(item));
      else forgetResumable(sent(item));
      updateItem(item.id, {
        waiting: undefined,
        status: response.bg_upload ? 'processing' : 'done',
        progress: 100, slug: response.slug, uploadDurationMs: durationMs,
        ...(response.storage_mode && { secure: response.storage_mode === 'secure' }),
        backendTrace: response.bg_upload
          ? ['File received', 'Waiting for Telegram storage']
          : ['File received', response.backend === 'local' ? 'Saved to local storage' : 'Storage confirmed'],
      });
      return true;
    } catch (err: any) {
      if (err?.isAbort) {
        if (ac.signal.reason === 'pause') updateItem(item.id, { status: 'paused', waiting: undefined });
        else updateItem(item.id, { status: 'cancelled', error: 'Cancelled', waiting: undefined });
        return false;
      }
      if (err?.status === 404) forgetResumable(sent(item)); // session expired: Retry starts over
      if (err?.code === 'telegram_link_required') {
        onRequestLinkTelegram?.();
        updateItem(item.id, { status: 'error', error: 'Telegram link required' });
        return false;
      }
      if (err?.code === 'telegram_reconnect') {
        // Enough is waiting already: this file and the rest stay in the list and go on after the reconnect.
        // Without a pause to wait for, it is an ordinary failure (never resend on our own in a loop).
        if (!(await securePushes.refresh())?.paused) {
          updateItem(item.id, { status: 'error', error: err.message, waiting: undefined });
          return false;
        }
        updateItem(item.id, { status: 'pending', waiting: undefined, progress: 0, uploadedBytes: 0 });
        runIds.current.delete(item.id);
        // Added to: of several files on their way at once, each can be told this.
        refused.current = new Set([...refused.current, ...queueRef.current.filter((it) => it.id === item.id
          || (it.status === 'pending' && (!runOnly.current || runOnly.current.has(it.id)))).map((it) => it.id)]);
        setNoRoom(true);
        cancelRemainingRef.current = true;
        return false;
      }
      // The run's summary toast reports it; the row shows the reason and Retry.
      updateItem(item.id, { status: 'error', error: err?.message || 'Upload failed', waiting: undefined });
      return false;
    } finally {
      release?.();
      abortControllersRef.current.delete(item.id);
    }
  };

  const handleUpload = async () => {
    if (!user && triggerLoginModal) {
      triggerLoginModal();
      return;
    }
    const wanted = (it: QueueItem) => it.status === 'pending' && (!runOnly.current || runOnly.current.has(it.id));
    if (!queueRef.current.some(wanted) || invalidExpiry || changingStorage) { runOnly.current = null; return; }
    setIsUploading(true);
    uploadingRef.current = true;
    cancelRemainingRef.current = false;

    // Pick the next waiting item each time, so a Retry pressed mid-run joins this run.
    const tried = triedRef.current = new Set<string>();
    let successCount = 0;
    const running = new Map<QueueItem, Promise<void>>();
    const run = async (item: QueueItem) => {
      if (await uploadOne(item)) successCount++;
      // "Upload in order": the next file starts once this one is stored (or has failed), not merely sent.
      while (getTransfers().inOrder && !cancelRemainingRef.current
        && queueRef.current.some((it) => it.id === item.id && (it.status === 'uploading' || it.status === 'processing'))) {
        await new Promise((r) => setTimeout(r, 300));
      }
    };
    for (;;) {
      const stop = cancelRemainingRef.current || over.current;
      const next = stop ? undefined : queueRef.current.find((it) => wanted(it) && !tried.has(it.id));
      if (next && goesAlong(next.file, [...running.keys()].map((it) => it.file),
        getTransfers().inOrder || [next, ...running.keys()].some((it) => isEncryptedFolder(destination(it, chosen.current.target, isEncryptedFolder))))) {
        tried.add(next.id);
        const work = run(next).finally(() => running.delete(next));
        running.set(next, work);
        continue;
      }
      if (!running.size) break;
      await Promise.race(running.values());
    }
    if (over.current) return;
    uploadingRef.current = false;
    runOnly.current = null;
    setIsUploading(false);
    cancelRemainingRef.current = false;
    // Files still waiting keep the note and the end date chosen for them.
    if (successCount > 0 && !queueRef.current.some((it) => it.status === 'pending')) {
      setNotes('');
      setNoteOpen(false);
      setSelectedPreset('none');
      setCustomExpiryDate('');
    }
  };

  useEffect(() => {
    if (retryTick) void handleUpload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryTick]);

  // One toast per run, once every item in it has settled: success only if nothing failed.
  useEffect(() => {
    const ids = runIds.current;
    if (!ids.size || isUploading) return;
    const items = queue.filter((it) => ids.has(it.id));
    if (items.some((it) => it.status === 'pending' || it.status === 'uploading' || it.status === 'processing')) return;
    ids.clear();
    const failed = items.filter((it) => it.status === 'error');
    const done = items.filter((it) => it.status === 'done').length;
    if (failed.length && failed.every((it) => it.expired)) return; // the message above the cards says it
    if (failed.length) {
      toast.error(items.length === 1 || failed.length === 1 && done === 0
        ? `Couldn’t upload ${nameOf(failed[0])}. ${plainReason(failed[0].error)}.`
        : `${failed.length} of ${items.length} files failed. Retry them from the list.`);
    } else if (done && localStorage.getItem('vb-upload-alerts') !== 'off') {
      toast.success(done === 1 ? `${nameOf(items.find((it) => it.status === 'done')!)} uploaded` : `${done} files uploaded`);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, isUploading]);

  const chooseStorage = async (secure: boolean) => {
    if (secure === secureEnabled || isUploading || changingStorage) return;
    if (!user) { triggerLoginModal?.(); return; }
    if (secure && !user.telegram_linked) { onRequestLinkTelegram?.(); return; }
    if (!onSetSecureUpload) return;
    setChangingStorage(true);
    try {
      const { error } = await onSetSecureUpload(secure);
      if (error?.code === 'telegram_link_required') onRequestLinkTelegram?.();
      else if (error) toast.error(error.message);
    } catch {
      toast.error('Could not change storage mode. Try again.');
    } finally {
      setChangingStorage(false);
    }
  };

  const pendingCount = queue.filter((it) => it.status === 'pending').length;
  const doneCount = queue.filter((it) => it.status === 'done').length;
  const failedCount = queue.filter((it) => it.status === 'error').length;
  const heldCount = queue.filter((it) => it.held).length;
  const expiredCount = queue.filter((it) => it.expired).length;
  const activeCount = queue.filter((it) => it.status === 'uploading' || (it.status === 'processing' && !it.held)).length;
  const queueEmpty = queue.length === 0 && groups.length === 0;
  const singles = queue.filter((it) => !it.groupId);
  // The queue header says what really happened: "2 of 3 uploaded", "1 failed".
  const queueTitle = (() => {
    const failedHere = failedCount - expiredCount;
    const failed = `${expiredCount ? ` · ${expiredCount} not saved` : ''}${failedHere ? ` · ${failedHere} failed` : ''}`;
    if (activeCount || isUploading) {
      const total = doneCount + failedCount + activeCount + heldCount + pendingCount;
      return `Uploading · ${doneCount} of ${total} uploaded${failed}`;
    }
    if (heldCount) return `${heldCount} waiting for Telegram${pendingCount ? ` · ${pendingCount} not sent yet` : ''}${doneCount ? ` · ${doneCount} uploaded` : ''}${failed}`;
    if (pendingCount) return `Ready to upload (${pendingCount})${failed}`;
    if (failedCount && doneCount) return `${doneCount} of ${doneCount + failedCount} uploaded${failed}`;
    if (failedCount) return failed.slice(3);
    if (doneCount) return `${doneCount} uploaded`;
    return 'Upload queue';
  })();
  const securePushes = useSecurePushes(user, queue.some((it) => it.status === 'processing' && !it.held));
  const isPaused = Boolean(securePushes.state);
  // Starting an upload scrolls down to the queue: bring the message into view once when a wait begins.
  const pauseRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isPaused && queueRef.current.length) pauseRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPaused]);
  /** Files the server had no room to keep waiting; they are sent once the pause ends. */
  const refused = useRef<Set<string>>(new Set());
  const [noRoom, setNoRoom] = useState(false);
  useEffect(() => {
    if (isPaused || !noRoom || isUploading) return;
    setNoRoom(false);
    const ids = queueRef.current.filter((it) => refused.current.has(it.id) && it.status === 'pending').map((it) => it.id);
    refused.current = new Set();
    startRun(ids);
  }, [isPaused, noRoom, isUploading]);
  const processingKey = queue.filter(item => item.status === 'processing' && item.slug).map(item => `${item.slug}:${item.uploadId}`).join(',');
  useEffect(() => {
    if (!processingKey) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    // One or two files: look often, so a small file is "Uploaded" as soon as it is. The file itself is
    // read at the old pace unless the progress entry says it is finished (that request is rate limited).
    const keys = processingKey.split(',');
    const quick = keys.length <= 2;
    let fileReadAt = 0;
    const settle = (slug: string, patch: Partial<QueueItem>) =>
      setQueue(items => items.map(item => (item.slug === slug && item.status === 'processing' ? { ...item, held: false, ...patch } : item)));
    const keepUntil = securePushes.state?.keep_until;
    const failedTrace = ['File received', 'Sending to Telegram storage', 'Telegram storage failed'];
    const poll = async () => {
      let removed = false;
      const readFiles = !quick || Date.now() - fileReadAt >= 1200;
      if (readFiles) fileReadAt = Date.now();
      await Promise.all(keys.map(async key => {
        const [slug, uploadId] = key.split(':');
        try {
          // The progress entry says when storage failed: the server has then dropped the drop.
          const progress = await fetch(BASE_URL + '/upload-progress/' + encodeURIComponent(uploadId), { signal: controller.signal })
            .then(r => (r.ok ? r.json() : null)).catch(() => null);
          if (controller.signal.aborted) return;
          if (progress?.failed) {
            removed = true;
            if (progress.error === EXPIRED) { settle(slug, { status: 'error', expired: true, error: EXPIRED }); return; }
            settle(slug, { status: 'error', backendTrace: failedTrace, error: `Telegram storage failed: ${progress.error || 'unknown error'}` });
            return;
          }
          if (!readFiles && !progress?.done) return;
          const response = await fetch(BASE_URL + '/file/' + encodeURIComponent(slug), { signal: controller.signal, headers: authHeader() });
          if (controller.signal.aborted) return;
          if (response.status === 404 || response.status === 403) {
            removed = true;
            // A waiting drop that is gone: it ran out of time, or its owner deleted it somewhere else.
            if (queueRef.current.find(item => item.slug === slug)?.held) {
              if (keepUntil && Date.now() < new Date(keepUntil).getTime()) settle(slug, { status: 'cancelled', error: 'Cancelled' });
              else settle(slug, { status: 'error', expired: true, error: EXPIRED });
              return;
            }
            settle(slug, { status: 'error', backendTrace: failedTrace, error: 'Telegram storage failed. The drop was not saved.' });
            return;
          }
          if (!response.ok) return;
          const { tg_upload_status: stage, storage_mode: mode } = await response.json();
          if (!stage || controller.signal.aborted) return;
          const trace = ['File received', stage === 'pending' ? 'Waiting for Telegram storage' : 'Sending to Telegram storage'];
          if (stage === 'done') trace.push('Storage confirmed');
          if (stage === 'failed') { removed = true; trace.push('Telegram storage failed'); }
          if (stage === 'done') refreshDropsSoon(); // its content hash exists only now (Duplicates, My Drops)
          settle(slug, { backendTrace: trace, ...(mode && { secure: mode === 'secure' }), held: stage === 'pending' && Boolean(progress?.paused), status: stage === 'done' ? 'done' : stage === 'failed' ? 'error' : 'processing',
            error: stage === 'failed' ? 'Telegram storage failed. The drop was not saved.' : undefined });
        } catch { /* Retry observation on the next poll. */ }
      }));
      // Refresh My Drops so a failed drop disappears there too.
      if (removed) onFileAdd({ name: '', type: 'file', fileType: 'file' });
      if (!controller.signal.aborted) timer = setTimeout(poll, isPaused ? 5000 : quick ? 400 : 1200); // nothing moves while paused
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processingKey, isPaused]);

  // A stored drop needs no resume data on this device any more.
  const forgotten = useRef(new WeakSet<File>());
  useEffect(() => {
    for (const it of queue) {
      if (it.status === 'done' && it.resumable && !forgotten.current.has(it.file)) {
        forgotten.current.add(it.file);
        forgetResumable(sent(it));
        sealed.current.delete(it.id);
      }
    }
  }, [queue]);

  // Uploads left unfinished on this device (page closed or reloaded mid-upload): picking the same file resumes it.
  const unfinished = user ? unfinishedUploads(user.id).filter((s) => !queue.some((it) => it.file.name === s.name && it.file.size === s.size)) : [];

  // ── Transfer center: what it shows, what a reload has to remember, and the actions it borrows ──
  const toPick = useTransferSummary().pick;
  const expiryNow = useMemo(() => computeExpiryAt(selectedPreset, customExpiryDate), [selectedPreset, customExpiryDate]);
  const [linkOpen, setLinkOpen] = useState(false);
  const speedNote = (it: QueueItem) => [getUploadSpeedString(it), getUploadEtaString(it).replace(' remaining', ' left').replace(/^calculating…$/, '')].filter(Boolean).join(', ');
  useEffect(() => {
    if (!user) return;
    const rows = queue.filter((it) => it.status !== 'cancelled').map((it): UploadRow => ({
      id: it.id, name: nameOf(it), size: it.file.size, bytes: it.uploadedBytes, slug: it.slug, canPause: Boolean(it.resumable),
      state: it.expired ? 'expired' : it.held ? 'held' : ({ pending: 'waiting', uploading: 'sending', processing: 'saving', done: 'done', error: 'failed', paused: 'paused', asking: 'asking' } as const)[it.status as Exclude<QueueStatus, 'cancelled'>],
      note: it.status === 'error' ? plainReason(it.error) : it.status === 'uploading' ? it.waiting ?? (it.checking !== undefined ? 'Checking for a copy' : speedNote(it)) : undefined,
      final: cantStore(it.error),
    }));
    const s = securePushes.state;
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    publishUploads(rows, s?.count ? { count: s.count, bytes: s.bytes, keepUntil: s.keep_until, needsReconnect: Boolean(s.paused?.needs_reconnect) } : null,
      // Encrypted uploads can't go on after a reload (their key isn't kept), and their names stay in this tab.
      queue.filter((it) => !isEncryptedFolder(destOf(it))).filter((it) => (['pending', 'uploading', 'paused', 'asking', 'processing'].includes(it.status) && !it.held) || (it.status === 'error' && !it.expired && !cantStore(it.error))).map((it) => ({
        id: it.id, name: it.file.name, size: it.file.size, lastModified: it.file.lastModified, pickName: it.pickName,
        bytes: it.resumable ? it.uploadedBytes : 0, dir: it.dir, group: it.groupId ? { id: it.groupId, name: groupName.get(it.groupId) ?? 'Folder' } : undefined,
        folderId: destOf(it),
        access: it.settings?.access ?? accessIn(destOf(it), shareAccess, sharedRoot?.id),
        expiryAt: it.settings ? it.settings.expiryAt : expiryNow,
        notes: (it.settings ? it.settings.notes : notes.trim()) || undefined,
        ...(it.status === 'processing' ? { saving: true, slug: it.slug, uploadId: it.uploadId } : {}),
      })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, queue, groups, securePushes.state, target, shareAccess, expiryNow, notes]);
  const retryAllFailed = () => requeue(new Set(queueRef.current.filter((it) => it.status === 'error' && !it.expired && !cantStore(it.error)).map((it) => it.id)));
  useEffect(() => {
    setUploadActions({
      pause: pauseItem, retry: retryItem, remove: removeItem, retryAll: retryAllFailed, clearFinished,
      addFiles: (files) => {
        const left = resumeSaved(files).length;
        if (left) toast.info(left === files.length ? 'None of those match. Pick the same files as before.' : `${left} other ${left === 1 ? 'file was' : 'files were'} left alone.`);
      },
      reconnect: () => onRequestLinkTelegram?.(securePushes.state?.count), retryTelegram: securePushes.retry,
    });
  });
  useEffect(() => () => setUploadActions(null), []);

  // Tags chosen before upload are applied to each drop once the server has accepted it.
  useEffect(() => {
    if (!uploadTags.length) return;
    // Encrypted ones carry their tags inside, sealed.
    for (const it of queue) if (it.slug && isEncryptedFolder(it.folderId)) taggedSlugs.current.add(it.slug);
    const token = localStorage.getItem('voidbox_token');
    queue.forEach((it) => {
      if (it.status !== 'done' || !it.slug || taggedSlugs.current.has(it.slug)) return;
      taggedSlugs.current.add(it.slug);
      fetch(`${BASE_URL}/mydrops/${encodeURIComponent(it.slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ tags: uploadTags }),
      }).catch(() => toast.error(`Could not tag ${nameOf(it)}`));
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, uploadTags]);
  useEffect(() => {
    if (queue.length > prevQueueLen.current) {
      const added = queue[queue.length - 1];
      setDropName(added?.file?.name || 'Your file');
      setDropKey((k) => k + 1);
      setFolderDrag(false);
      // On desktop the queue sits below the fold: bring it into view so the new files are seen.
      if (window.matchMedia('(min-width: 1024px)').matches) {
        const section = queueSectionRef.current;
        const rect = section?.getBoundingClientRect();
        if (section && rect && rect.bottom > window.innerHeight) {
          requestAnimationFrame(() => section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' }));
        }
      }
    }
    prevQueueLen.current = queue.length;
  }, [queue]);

  // A question about a copy looks like a stalled upload when it is off screen: bring the first one into view.
  const askingId = queue.find((it) => it.status === 'asking')?.id;
  useEffect(() => {
    if (askingId) queueSectionRef.current?.querySelector(`[data-queue-item="${askingId}"]`)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askingId]);

  // Ticker to force re-render every second for live speed/ETA updates
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!isUploading) return;
    const id = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(id);
  }, [isUploading]);

  const panel = 'rounded-[22px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]';
  const hour = new Date().getHours();
  const greet = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const activeItems = queue.filter((it) => it.status === 'uploading' || it.status === 'processing');
  const totalSpeed = activeItems.reduce((sum, it) => {
    const t = it.status === 'uploading' && it.startedAt ? (Date.now() - it.startedAt) / 1000 : 0;
    return sum + (t > 0 ? sentBytes(it) / t : 0);
  }, 0);
  const pickWithAccept = (accept: string) => {
    const el = fileInputRef.current;
    if (!el) return;
    el.accept = accept;
    el.click();
    setTimeout(() => { el.accept = ''; }, 0);
  };
  const typeChips: { label: string; accept: string; Icon: React.ComponentType<any> }[] = [
    { label: 'PDF', accept: 'application/pdf', Icon: FileIcon },
    { label: 'Video', accept: 'video/*', Icon: Film },
    { label: 'Image', accept: 'image/*', Icon: ImageIcon },
    { label: 'Text', accept: 'text/*,.md,.txt,.json,.csv', Icon: FileText },
    { label: 'Archive', accept: '.zip,.rar,.7z,.tar,.gz', Icon: Archive },
  ];

  // ── Folder upload row (docs/folders-mockups §3) ──────────────────────────
  /** Which folder a row goes to: waiting files can be headed for different ones. */
  const goesTo = (id: string | null) => user && (
    <span className={`inline-flex min-w-0 max-w-full items-center gap-1.5 h-[22px] px-2 rounded-full text-[12.5px] font-medium ${isEncryptedFolder(id) ? 'bg-[#5d52c4]/10 text-[#5d52c4] dark:bg-[#cfc9ff]/[0.14] dark:text-[#cfc9ff]' : 'bg-black/[0.06] text-black dark:bg-white/[0.09] dark:text-white'}`} title={targetName(id)}>
      {isEncryptedFolder(id) ? <Lock size={13} className="flex-none" aria-hidden="true" /> : id ? <FolderOpen size={13} className="flex-none" aria-hidden="true" /> : <Home size={13} className="flex-none" aria-hidden="true" />}
      <span className="sr-only">Goes to </span><span className="truncate">{targetName(id)}</span>
    </span>
  );
  const FolderArt = ({ dim }: { dim?: boolean }) => (
    <svg viewBox="0 0 48 40" className={`w-[38px] h-auto ${dim ? 'opacity-60' : ''}`} aria-hidden="true">
      <path d="M4 8a4 4 0 0 1 4-4h10l4 5h18a4 4 0 0 1 4 4v19a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="#b9b1f5" opacity=".55" />
      <path d="M4 15a4 4 0 0 1 4-4h32a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z" fill="url(#vbqf)" />
      <defs><linearGradient id="vbqf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e2deff" /><stop offset="1" stopColor="#a89de9" /></linearGradient></defs>
    </svg>
  );
  const iconBtn = 'w-10 h-10 rounded-[11px] flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.05] hover:bg-black/[0.08] dark:hover:bg-white/[0.1] disabled:opacity-50';
  const bar = (pct: number, thin?: boolean, bad?: boolean, held?: boolean) => (
    <div className={`${thin ? 'h-[3px] mt-[5px]' : 'h-1.5 mt-2'} rounded-full bg-black/[0.08] dark:bg-white/[0.08] overflow-hidden`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <motion.div className={`h-full rounded-full ${bad ? 'bg-danger' : held ? 'bg-black/30 dark:bg-white/30' : 'bg-gradient-to-r from-[#9f96ea] to-[#e2deff] shadow-[0_0_12px_rgba(207,201,255,0.5)]'}`}
        initial={false} animate={{ width: `${pct}%` }} transition={{ duration: 0.2 }} />
    </div>
  );
  const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const stored = (it: QueueItem) => it.status === 'done' || it.status === 'processing';
  const sentOf = (it: QueueItem) => (stored(it) ? it.file.size : it.status === 'cancelled' || it.status === 'error' ? 0 : it.uploadedBytes);

  const renderGroup = (g: FolderGroup) => {
    const expanded = expandedGroups.has(g.id);
    const showSkipped = skippedOpen.has(g.id);
    const skippedNote = g.skipped.length > 0 && (
      <div className="pl-[70px] pr-4 py-2.5 border-t border-black/[0.06] dark:border-white/[0.06] text-[12.5px] text-black/55 dark:text-white/55">
        <div className="flex items-center gap-2">
          <X size={14} aria-hidden="true" />
          <span className="min-w-0 truncate">{plural(g.skipped.length, 'system file')} skipped ({[...new Set(g.skipped.map((p) => p.split('/').filter(Boolean).pop()))].slice(0, 3).join(', ')})</span>
          <button type="button" className="ml-auto underline underline-offset-[3px] text-black dark:text-white" aria-expanded={showSkipped}
            onClick={() => setSkippedOpen((o) => toggleIn(o, g.id))}>{showSkipped ? 'Hide' : 'Show'}</button>
        </div>
        {showSkipped && <ul className="mt-1.5 flex flex-col gap-0.5 [overflow-wrap:anywhere]">{g.skipped.map((p) => <li key={p}>{groupNameOf(g)}/{p}</li>)}</ul>}
      </div>
    );
    if (g.state !== 'ready') {
      const meta = g.state === 'too_many' ? `${g.capped ? 'More than ' + MAX_FOLDER_ITEMS.toLocaleString() : g.itemCount.toLocaleString()} items${g.capped ? '' : ' · ' + formatBytes(g.bytes)}`
        : g.state === 'failed' ? 'Not uploaded' : `${plural(g.fileCount, 'file')} · ${formatBytes(g.bytes)} · Creating folders…`;
      return (
        <div key={g.id} className="border-t border-black/[0.06] dark:border-white/[0.06]">
          <div className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
            <FolderArt dim={g.state !== 'preparing'} />
            <span className="min-w-0"><span className="block text-[14.5px] truncate" title={groupNameOf(g)}>{groupNameOf(g)}</span>
              <span className="block text-[12.5px] text-black/50 dark:text-white/50 tabular">{meta}</span></span>
            {g.state !== 'preparing' && <IconAction type="button" onClick={() => dismissGroup(g.id)} aria-label={`Remove ${groupNameOf(g)}`} className={iconBtn}><X size={15} /></IconAction>}
          </div>
          {g.state !== 'preparing' && (
            <div className="pl-[70px] pr-4 pb-4">
              <p role="alert" className="flex gap-2 items-start rounded-xl px-3 py-2.5 text-[12.5px] text-danger bg-[color-mix(in_srgb,currentColor_8%,transparent)]">
                <AlertTriangle size={15} className="flex-none mt-0.5" aria-hidden="true" />
                <span>{g.state === 'too_many'
                  ? `Too many items. A folder upload can hold up to ${MAX_FOLDER_ITEMS.toLocaleString()}. node_modules and .git were already left out; pick a smaller folder or upload its subfolders one by one.`
                  : g.error || 'Could not create the folders.'}</span>
              </p>
            </div>
          )}
          {g.state === 'too_many' && skippedNote}
        </div>
      );
    }
    const items = queue.filter((it) => it.groupId === g.id);
    const total = items.reduce((n, it) => n + it.file.size, 0);
    const sent = items.reduce((n, it) => n + sentOf(it), 0);
    const count = (st: QueueStatus) => items.filter((it) => it.status === st).length;
    const done = items.filter(stored).length, failedN = count('error'), pausedN = count('paused'), cancelledN = count('cancelled');
    const live = items.filter((it) => it.status === 'pending' || it.status === 'uploading').length;
    const pct = total ? (sent / total) * 100 : items.length && done === items.length ? 100 : 0;
    const active = items.filter((it) => it.status === 'uploading' && it.startedAt);
    const activeIt = active.find((it) => it.waiting) ?? active[0];
    const speed = active.reduce((sum, it) => { const ms = Date.now() - it.startedAt!; return sum + (ms > 1000 ? sentBytes(it) / (ms / 1000) : 0); }, 0);
    const left = speed > 0 ? (total - sent) / speed : 0;
    const heldN = items.filter((it) => it.held).length;
    const allDone = items.length > 0 && done === items.length && !heldN;
    const meta = [plural(g.fileCount, 'file'), plural(g.dirs.length, 'folder'), formatBytes(total)];
    if (!allDone && sent > 0) meta.push(`${formatBytes(sent)} done`);
    if (live && left > 0 && active.some((it) => Date.now() - it.startedAt! > 1500)) meta.push(left < 60 ? 'under a minute left' : `about ${formatDuration(left * 1000)} left`);
    if (activeIt?.waiting) meta.push(`${activeIt.waiting}…`);
    if (g.duplicates) meta.push(`${plural(g.duplicates, 'file')} already there, skipped`);
    const end = allDone ? <span className="inline-flex items-center gap-1.5 text-black dark:text-white"><StatusMark size={18} status="done" color="#a095cc" doneColor="#82b495" /> Uploaded</span>
      : heldN && !live ? <span className="inline-flex items-center gap-2"><Clock size={16} aria-hidden="true" /> {heldN} waiting for Telegram</span>
      : failedN && !live ? <span className="text-danger font-medium">{failedN} failed</span>
      : pausedN && !live ? <>Paused at <span className="text-black dark:text-white">{Math.round(pct)}%</span></>
      : !live && cancelledN ? 'Cancelled'
      : <span className="text-black dark:text-white tabular">{Math.round(pct)}%</span>;
    return (
      <div key={g.id} className="border-t border-black/[0.06] dark:border-white/[0.06]">
        <div className="grid grid-cols-[40px_minmax(0,1fr)] sm:grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3">
          <FolderArt />
          <span className="min-w-0">
            <span className="block text-[14.5px] truncate" title={groupNameOf(g)}>{groupNameOf(g)}</span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-black/50 dark:text-white/50 tabular">{meta.join(' · ')}{goesTo(g.into)}</span>
            {!allDone && bar(pct, false, failedN > 0 && !live, heldN > 0 && !live)}
          </span>
          <div className="col-start-2 sm:col-start-auto flex items-center gap-1.5 text-[13px] text-black/55 dark:text-white/55">
            <span className="mr-1">{end}</span>
            {failedN > 0 && !live && (
              <button type="button" onClick={() => resumeGroup(g.id, 'error')} disabled={changingStorage || invalidExpiry}
                className="h-9 px-3 rounded-[11px] inline-flex items-center gap-1.5 text-[13px] font-medium text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] hover:brightness-105 disabled:opacity-50">
                <RefreshCw size={14} aria-hidden="true" /> Retry
              </button>
            )}
            {live > 0 && (
              <IconAction type="button" onClick={() => pauseGroup(g.id)} aria-label={`Pause ${groupNameOf(g)}`} title="Pause" className={iconBtn}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
              </IconAction>
            )}
            {pausedN > 0 && !live && (
              <IconAction type="button" onClick={() => resumeGroup(g.id, 'paused')} disabled={changingStorage || invalidExpiry} aria-label={`Resume ${groupNameOf(g)}`} title="Resume"
                className="w-10 h-10 rounded-[11px] flex items-center justify-center bg-[#cfc9ff]/20 text-[#6d61d8] dark:text-[#e2deff] hover:bg-[#cfc9ff]/30 disabled:opacity-50">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
              </IconAction>
            )}
            <IconAction type="button" onClick={() => setExpandedGroups((o) => toggleIn(o, g.id))} aria-expanded={expanded}
              aria-label={expanded ? `Hide folders in ${groupNameOf(g)}` : `Show folders in ${groupNameOf(g)}`} className={iconBtn}>
              {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </IconAction>
            {live + pausedN > 0 ? (
              <IconAction type="button" onClick={() => cancelGroup(g.id)} aria-label={`Cancel ${groupNameOf(g)}`} title="Cancel the rest" className={iconBtn}><X size={15} /></IconAction>
            ) : !isUploading && (
              <IconAction type="button" onClick={() => dismissGroup(g.id)} aria-label={`Remove ${groupNameOf(g)} from the list`} title="Remove from list" className={iconBtn}><X size={15} /></IconAction>
            )}
          </div>
        </div>
        {expanded && (
          <div className="bg-black/[0.02] dark:bg-white/[0.025]">
            {g.dirs.map((dir) => {
              const inDir = items.filter((it) => it.dir === dir);
              const t = inDir.reduce((n, it) => n + it.file.size, 0);
              const s2 = inDir.reduce((n, it) => n + sentOf(it), 0);
              const heldHere = inDir.filter((it) => it.held).length;
              const ok = inDir.length > 0 && inDir.every(stored) && !heldHere;
              const bad = inDir.filter((it) => it.status === 'error').length;
              const waiting = inDir.every((it) => it.status === 'pending');
              const started = inDir.some((it) => it.status === 'uploading' || stored(it) || it.uploadedBytes > 0);
              const p = t ? (s2 / t) * 100 : 0;
              return (
                <div key={dir} className="grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-3 pl-[70px] pr-4 py-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                  <FolderOpen size={16} className="opacity-60" />
                  <span className="min-w-0">
                    <span className="block text-[13px] truncate" title={g.hidden ? undefined : dir || g.name}>{dir && !g.hidden ? dir.split('/').join(' / ') : groupNameOf(g)}</span>
                    <span className="block text-[12px] text-black/50 dark:text-white/50 tabular">{plural(inDir.length, 'file')} · {formatBytes(t)}</span>
                    {!ok && started && !waiting && bar(p, true, bad > 0, heldHere > 0)}
                  </span>
                  <span className="text-[12.5px] text-black/55 dark:text-white/55 tabular">
                    {ok ? <Check size={16} className="text-[#6d61d8] dark:text-[#cfc9ff]" aria-label="Uploaded" />
                      : bad ? <span className="text-danger">{bad} failed</span>
                      : heldHere ? `${heldHere} waiting`
                      : waiting ? 'Waiting'
                      : inDir.every((it) => it.status === 'paused' || stored(it)) ? 'Paused'
                      : inDir.every((it) => it.status === 'cancelled' || stored(it)) ? 'Cancelled'
                      : `${Math.round(p)}%`}
                  </span>
                </div>
              );
            })}
            {skippedNote}
          </div>
        )}
        {!expanded && skippedNote}
      </div>
    );
  };

  const openToAll = (it: QueueItem) => (sharedNow[it.slug ?? ''] ?? it.settings?.access ?? shareAccess) === 'link' && !isEncryptedFolder(it.folderId);

  // ── What shows when (docs/phase4-mockups §2): before files are picked, with files waiting, and while they go out ──
  const phase = queueEmpty || !user ? 'before' : pendingCount > 0 && !isUploading ? 'picked' : 'sending';
  const compact = phase !== 'before';
  /** Clicking anywhere on the drop card opens the file picker; its own buttons and links keep doing their thing. */
  const browse = (e: React.MouseEvent) => { if (!(e.target as HTMLElement).closest('button, a, input')) pickWithAccept(''); };
  const pickerMenu = (
              <div className={`relative flex flex-wrap gap-2 ${compact ? '' : 'justify-center mt-4'}`}>
                <button type="button" onClick={pickFolder} disabled={!user}
                  className={`h-10 px-3.5 rounded-full border text-[13.5px] inline-flex items-center gap-2 disabled:opacity-50 ${pickFolderHint
                    ? 'border-[#cfc9ff] bg-[#cfc9ff]/20 text-[#5d52c4] dark:text-[#e2deff] shadow-[0_0_0_4px_rgba(207,201,255,0.18)]' + (reduce ? '' : ' animate-pulse')
                    : 'border-black/12 dark:border-white/12 bg-black/[0.02] dark:bg-white/[0.02] text-black/80 dark:text-white/80 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'}`}>
                  <FolderOpen size={15} /> {pickFolderHint ? 'Choose folder' : 'Upload folder'}
                </button>
                <button type="button" onClick={() => setLinkOpen(true)} disabled={!user || invalidExpiry}
                  className="h-10 px-3.5 rounded-full border border-black/12 dark:border-white/12 bg-black/[0.02] dark:bg-white/[0.02] text-[13.5px] text-black/80 dark:text-white/80 inline-flex items-center gap-2 disabled:opacity-50 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]">
                  <LinkIcon size={15} /> From a link
                </button>
                {typeChips.map(({ label, accept, Icon }) => (
                  <button key={label} type="button" onClick={() => pickWithAccept(accept)} className="h-10 px-3.5 rounded-full border border-black/12 dark:border-white/12 bg-black/[0.02] dark:bg-white/[0.02] text-[13.5px] text-black/80 dark:text-white/80 inline-flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]">
                    <Icon size={15} /> {label}
                  </button>
                ))}
              </div>
  );
  const left = (
              <>{toPick > 0 ? (
                <p className="relative mt-1 w-full min-w-0 text-[13px] text-black/55 dark:text-white/55">
                  <button type="button" onClick={openTransfers} className="underline underline-offset-4 text-black dark:text-white">{toPick === 1 ? '1 unfinished upload' : `${toPick.toLocaleString()} unfinished uploads`}</button>. Add the same {toPick === 1 ? 'file' : 'files'} again to continue.
                </p>
              ) : unfinished.length > 0 && (
                <p className="relative mt-1 w-full min-w-0 text-[13px] text-black/55 dark:text-white/55 [overflow-wrap:anywhere]">
                  {unfinished.length === 1 ? <>Unfinished: <span className="text-black dark:text-white">{unfinished[0].name}</span>.</> : `${unfinished.length} unfinished uploads.`} Add the same file again to continue where it stopped.
                </p>
              )}</>
  );
  const folderArt = (
    <UploadFolder
      className={compact ? 'w-[70px] lg:w-[118px] h-auto flex-none lg:-mt-1.5 lg:-mb-3.5' : 'relative w-full max-w-[320px] xl:max-w-[400px] h-auto'}
      mode={folderDrag || pageDragging ? 'carry' : folderOpen ? 'open' : 'rest'}
      dropKey={dropKey}
      fileName={pageDragging || folderDrag ? dragLabel : dropName}
      stack={queue
        .filter((it) => it.status !== 'cancelled' && it.status !== 'error' && !it.groupId)
        .map((it) => {
          const ext = !it.hidden && it.file.name.includes('.') ? it.file.name.split('.').pop()!.toUpperCase() : '';
          return ext && ext.length <= 5 ? ext : it.file.type.startsWith('image/') ? 'IMG' : 'FILE';
        })}
    />
  );
  const dropCard = (
          <TiltCard bare maxTilt={compact ? 1 : 4} className={`min-w-0 !h-auto ${compact ? '[--tc-radius:22px]' : '[--tc-radius:28px]'}`}>
            <div
              className={`${panel} ${compact ? 'flex flex-col gap-3 px-4 lg:px-5 py-3.5' : 'rounded-[28px] flex flex-col items-center gap-1 px-4 sm:px-6 pt-6 pb-7 text-center'} relative overflow-hidden min-w-0 cursor-pointer`}
              onClick={browse}
              onPointerEnter={() => setFolderOpen(true)}
              onPointerLeave={() => setFolderOpen(false)}
              onDragEnter={() => setFolderDrag(true)}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setFolderDrag(false); }}
              onDrop={() => setFolderDrag(false)}
            >
              <div aria-hidden="true" className="absolute inset-0 pointer-events-none bg-[radial-gradient(60%_55%_at_50%_30%,rgba(207,201,255,0.08),transparent_70%)]" />
              <div className={compact ? 'relative flex items-center gap-3 lg:gap-4' : 'contents'}>
              {folderArt}
              {compact ? (<>
                <div className="flex-1 min-w-0">
                  <h2 className="font-sans font-medium text-[16px]">Add more files</h2>
                  <p className="text-[13px] text-black/55 dark:text-white/55">{isUploading ? 'They join the end of the queue' : <><span className="[@media(pointer:coarse)]:hidden">Drop them here, or paste with Ctrl V</span><span className="hidden [@media(pointer:coarse)]:inline">Pick as many as you like</span></>}</p>
                </div>
                <button type="button" onClick={() => pickWithAccept('')} className="flex-none h-10 px-4 rounded-full border border-black/12 dark:border-white/12 bg-black/[0.02] dark:bg-white/[0.02] text-[13.5px] text-black/80 dark:text-white/80 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]">Choose files</button>
              </>) : (<>
                <h2 className="relative font-sans font-medium text-[22px] sm:text-[26px] leading-tight tracking-[-0.015em]"><span className="[@media(pointer:coarse)]:hidden">Drag and drop files here</span><span className="hidden [@media(pointer:coarse)]:inline">Add files to your vault</span></h2>
                <p className="relative text-[15px] text-black/55 dark:text-white/55">
                  <span className="[@media(pointer:coarse)]:hidden">or </span><button type="button" className="underline underline-offset-4 text-black dark:text-white" onClick={() => pickWithAccept('')}>choose files</button><span className="[@media(pointer:coarse)]:hidden">, or paste files or text with <kbd className="font-sans text-[12px] px-1.5 rounded-md border border-black/15 dark:border-white/20">Ctrl V</kbd></span>
                </p>
              </>)}
              </div>
              {left}
              {pickerMenu}
            </div>
          </TiltCard>
  );
  const rowCls = 'flex flex-col justify-center gap-2 min-h-14 py-2 border-t border-black/[0.06] dark:border-white/[0.06] first:border-t-0';
  const addBtn = 'ml-auto flex-none h-10 px-3.5 rounded-[10px] bg-black/[0.06] dark:bg-white/[0.09] hover:bg-black/[0.1] dark:hover:bg-white/[0.14] text-[13px] font-medium';
  const rowInput = 'h-11 w-full rounded-[12px] border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] px-3 text-[14px] placeholder-black/40 dark:placeholder-white/40';
  const saveTags = () => setUploadTags(tagDraft.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 12));
  const modeCards = (<>
            <fieldset className={`${panel} p-[18px] flex flex-col gap-3`} disabled={isUploading || changingStorage}>
              <legend className="contents"><span className="flex items-center gap-2.5 font-medium text-[15.5px]"><Shield size={18} /> Upload mode</span></legend>
              <JellyRadio ariaLabel="Upload mode" className="vb-upload-modes" swell={0.012} shrink={0.008} barge={0} jelly={0.45} bounce={0.12} value={secureEnabled ? 'secure' : 'standard'}
                disabled={isUploading || changingStorage} onChange={(value) => void chooseStorage(value === 'secure')}
                items={[
                  { value: 'secure', label: <><strong>Secure</strong><span>Stored in your private Telegram channel</span></> },
                  { value: 'standard', label: <><strong>Standard</strong><span>{`Stored in VoidBox’s channel, up to ${Math.round(maxUploadBytes / 1024 ** 3)} GB`}</span></> },
                ]} />
              {intoEncrypted && <p className="flex gap-2 text-[12.5px] leading-[1.5] text-black/55 dark:text-white/55"><Lock size={14} className="mt-[2px] shrink-0" />With either choice, files are encrypted on this device first. This only picks where the scrambled copy is kept.</p>}
            </fieldset>
            <fieldset className={`${panel} p-[18px] flex flex-col gap-3`} disabled={isUploading}>
              <legend className="contents"><span className="flex items-center gap-2.5 font-medium text-[15.5px]"><Users size={18} /> Who can open</span></legend>
              <JellyRadio ariaLabel="Who can open" className={`vb-upload-modes${sharedRoot ? ' three' : ''}`} swell={0.012} shrink={0.008} barge={0} jelly={0.45} bounce={0.12} value={shareAccess}
                disabled={isUploading} onChange={(value) => { const next = value as typeof shareAccess; if (sharedRoot || next === 'links') return void (sharedRoot && setSharedPick({ root: sharedRoot.id, value: next })); setUsualAccess(next); localStorage.setItem('vb-upload-access', next); }}
                items={[
                  ...(sharedRoot ? [{ value: 'links', label: <><strong>People with this folder’s link</strong><span>{`“${sharedRoot.name}” is shared, so they see these files too`}</span></> }] : []),
                  { value: 'restricted', label: <><strong>Only me</strong><span>{sharedRoot ? 'Kept out of the folder’s link' : 'Add people later from Share'}</span></> },
                  { value: 'link', label: <><strong>Anyone with the link</strong><span>{intoEncrypted ? 'They also need a file passphrase' : 'No sign-in needed'}</span></> },
                ]} />
              {intoEncrypted && shareAccess === 'link' && <p className="text-[12.5px] leading-[1.5] text-black/50 dark:text-white/45">{'The link won’t open anything until you set a file passphrase in Share. Never give out the passphrase of your encrypted folders: it opens all of them.'}</p>}
            </fieldset>
  </>);
  const settingRows = (
    <div className={`vb-upload-rows ${panel} px-[18px] py-1.5 self-start w-full`}>
      <div className={rowCls}>
        <div className="flex items-center gap-3 min-w-0"><FolderOpen size={18} className="flex-none" /><span className="font-medium text-[15px] whitespace-nowrap">Store in</span>
          <div className="ml-auto relative min-w-0">
                  <GlideSelect ariaLabel="Store in" value={target ?? ''} options={[...folderOptions, { value: NEW_FOLDER, label: 'New folder…' }]} disabled={!user || isUploading}
                    onChange={(value) => { if (value === NEW_FOLDER) return setNamingFolder(true); setTargetId(value || null); const sealedNow = isEncryptedFolder(value || null) || undefined;
                      setQueue((q) => q.map((it) => ((it.pinned || it.vaultOnly) && (it.status === 'pending' || it.status === 'error') && !it.groupId ? { ...it, pinned: false, vaultOnly: sealedNow, ...(it.vaultOnly && !sealedNow && { settings: undefined }) } : it))); }} align="right"
                    surfaceColor="var(--vb-select-surface)" accentColor="var(--vb-select-ink)" textColor="var(--vb-select-ink)" highlightColor="var(--vb-select-highlight)" />
          </div>
        </div>
        {/* Made inside the "Store in" folder, then picked. */}
        {namingFolder && user && <InlineFolderName existing={tree.children(target).map((f) => f.name)}
          onCreate={async (name) => { const f = await createTreeFolder(name, target); setTargetId(f.id); }}
          onDone={() => setNamingFolder(false)} />}
              {intoEncrypted && <p className="flex gap-2 text-[12.5px] leading-[1.5] text-black/55 dark:text-white/55"><Lock size={14} className="mt-[2px] shrink-0" />Encrypted folder: files are locked on this device before they’re sent. Keep this page open until they finish.</p>}
      </div>
      <div className={rowCls}>
        <div className="flex items-center gap-3 min-w-0"><Calendar size={18} className="flex-none" /><span className="font-medium text-[15px]">Delete files after</span>
          <div className="ml-auto relative">
                  <GlideSelect ariaLabel="Delete files after" value={selectedPreset} options={expiryChoices}
                    onChange={(value) => setSelectedPreset(value as typeof selectedPreset)} disabled={isUploading}
                    align="right" surfaceColor="var(--vb-select-surface)" accentColor="var(--vb-select-ink)" textColor="var(--vb-select-ink)" highlightColor="var(--vb-select-highlight)" />
          </div>
        </div>
        {selectedPreset === 'custom' && (
          <input aria-label="Delete on" type="datetime-local" value={customExpiryDate} min={getMinDateTimeString()}
            onChange={(e) => setCustomExpiryDate(e.target.value)} className="vb-field" />
        )}
      </div>
      <div className={rowCls}>
        <div className="flex items-center gap-3 min-w-0"><Duplicate size={18} className="flex-none" /><span className="font-medium text-[15px] min-w-0">If already in your vault</span>
          <div className="ml-auto relative flex-none">
                  <GlideSelect ariaLabel="If it’s already in your vault" value={dupMode} disabled={!user || isUploading}
                    options={[{ value: 'ask', label: 'Ask' }, { value: 'skip', label: 'Skip' }, { value: 'instant', label: 'Add instantly' }]}
                    onChange={(value) => { setDupModeState(value as DupMode); setDupMode(value as DupMode); dupForRest.current = null; }} align="right"
                    surfaceColor="var(--vb-select-surface)" accentColor="var(--vb-select-ink)" textColor="var(--vb-select-ink)" highlightColor="var(--vb-select-highlight)" />
          </div>
        </div>
        {dupMode !== 'ask' && <span className="text-[12.5px] text-black/50 dark:text-white/50">{dupMode === 'skip' ? 'Don’t upload a file you already have.' : 'Add a new drop that uses the stored copy. Nothing is uploaded.'}</span>}
      </div>
      <div className={rowCls}>
        <div className="flex items-center gap-3 min-w-0"><Tag size={18} className="flex-none" /><span className="font-medium text-[15px]">Tags</span>
          {!tagsOpen && uploadTags.length > 0 && <span className="min-w-0 truncate text-[13px] text-black/55 dark:text-white/55">{uploadTags.join(', ')}</span>}
          <button type="button" className={addBtn} aria-expanded={tagsOpen} aria-label={tagsOpen ? 'Save tags' : uploadTags.length ? 'Edit tags' : 'Add tags'} onClick={() => { if (tagsOpen) saveTags(); setTagsOpen((v) => !v); }}>{tagsOpen ? 'Done' : uploadTags.length ? 'Edit' : 'Add'}</button>
        </div>
        {tagsOpen && <input autoFocus aria-label="Tags" value={tagDraft} onChange={(e) => setTagDraft(e.target.value)} placeholder="Tags, separated by commas" className={rowInput}
          onBlur={saveTags} onKeyDown={(e) => { if (e.key === 'Enter') { saveTags(); setTagsOpen(false); } }} />}
      </div>
      <div className={rowCls}>
        <div className="flex items-center gap-3 min-w-0"><FileText size={18} className="flex-none" /><span className="font-medium text-[15px]">Note</span>
          {!noteOpen && notes.trim() && <span className="min-w-0 truncate text-[13px] text-black/55 dark:text-white/55">{notes}</span>}
          <button type="button" className={addBtn} aria-expanded={noteOpen} aria-label={noteOpen ? 'Save note' : notes.trim() ? 'Edit note' : 'Add a note'} onClick={() => setNoteOpen((v) => !v)}>{noteOpen ? 'Done' : notes.trim() ? 'Edit' : 'Add'}</button>
        </div>
        {noteOpen && <input autoFocus aria-label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What are these files for?" className={rowInput}
          onKeyDown={(e) => { if (e.key === 'Enter') setNoteOpen(false); }} />}
      </div>
    </div>
  );
  /** A custom delete date that isn't valid stops uploads, so it is never hidden behind the line. */
  const settingsShown = !isUploading && (settingsOpen || invalidExpiry);
  const expiryText = selectedPreset === 'none' ? 'Never deleted' : selectedPreset === 'custom' ? (invalidExpiry ? 'Pick a delete date' : `Deleted ${fullDate(new Date(customExpiryDate).toISOString())}`)
    : `Deleted after ${EXPIRY_WORDS[selectedPreset]}`;
  const settings = phase === 'picked' ? (
    <div className="flex flex-col gap-3.5">{modeCards}{settingRows}</div>
  ) : (<>
    <div className={`${panel} flex flex-wrap items-center gap-x-6 gap-y-1.5 px-5 py-2.5 min-h-16 text-[14.5px]`}>
      {([[Shield, 'Upload mode', secureEnabled ? 'Secure' : 'Standard'], [Users, 'Who can open', accessText], [FolderOpen, 'Store in', targetName(target)], [Calendar, 'Delete files after', expiryText]] as const).map(([Icon, label, value]) => (
        <span key={label} className="inline-flex min-w-0 max-w-full items-center gap-2"><Icon size={17} className="flex-none opacity-75" aria-hidden="true" /><span className="sr-only">{label}: </span><span className="truncate">{value}</span></span>
      ))}
      {isUploading ? <span className="ml-auto text-[13px] text-black/55 dark:text-white/55">Fixed until this upload ends</span>
        : <button type="button" aria-expanded={settingsShown} aria-label={settingsShown ? 'Hide upload settings' : 'Change upload settings'} disabled={invalidExpiry} onClick={() => setSettingsOpen((v) => !v)}
          className="ml-auto min-h-10 px-1.5 text-[14px] font-medium text-[#6d61d8] dark:text-[#cfc9ff] hover:underline disabled:opacity-50">{settingsShown ? 'Hide' : 'Change'}</button>}
    </div>
    {settingsShown && <div className="mt-3.5 grid grid-cols-[minmax(0,1fr)] gap-3.5 lg:grid-cols-2"><div className="flex flex-col gap-3.5">{modeCards}</div>{settingRows}</div>}
  </>);
  const queueCard = !queueEmpty && (
          <section ref={queueSectionRef} aria-label="Upload queue" className={`${panel} rounded-[24px] px-2 pt-2 pb-1`}>
            <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
              <strong className="font-medium text-[16px] tabular" aria-live="polite">{queueTitle}</strong>
              {isUploading && totalSpeed > 0 && <span className="text-[13px] text-black/50 dark:text-white/50 tabular">{formatBytes(totalSpeed)}/s</span>}
              <div className="ml-auto flex items-center gap-3">
                {(doneCount > 0 || queue.some((it) => it.status === 'cancelled' || it.expired) || groups.some((g) => g.state === 'too_many' || g.state === 'failed')) && !isUploading && <button type="button" onClick={clearFinished} className="text-[13.5px] text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white">Clear finished</button>}
                {isUploading && queue.some((it) => it.status === 'pending') && <button type="button" onClick={handleCancelRemaining} className="text-[13.5px] text-[#8f86e6] dark:text-[#cfc9ff] hover:underline">Cancel rest</button>}
                {!isUploading && pendingCount > 0 && (
                  <PrimaryAction type="button" onClick={handleUpload} disabled={changingStorage || invalidExpiry}
                    className="h-10 px-4 rounded-[13px] text-[14px] font-semibold text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105 disabled:opacity-50">
                    {pendingCount > 1 ? `Upload ${pendingCount} files` : 'Upload file'}
                  </PrimaryAction>
                )}
              </div>
            </div>
            {groups.map(renderGroup)}
            <VaultRows items={singles} rowKey={item => item.id} render={item => {
                const warning = getUploadWarning(item);
                const t = (item.file.type || '');
                // Every byte is sent; the server is still answering.
                const finishing = item.status === 'uploading' && item.uploadedBytes > 0 && item.uploadedBytes >= item.file.size;
                const pct = item.status === 'done' || finishing ? 100 : item.progress;
                const failed = item.status === 'error';
                /** Next to the settings there is room for the short row; a file not sent yet has nothing to show but its name. */
                const narrow = phase === 'picked', fresh = narrow && item.status === 'pending' && !item.uploadedBytes;
                const RowIcon = t.startsWith('video/') ? Film : t.startsWith('image/') ? ImageIcon : t.startsWith('text/') ? FileText : FileIcon;
                return (
                  <div data-queue-item={item.id}
                    className={`grid grid-cols-[56px_minmax(0,1fr)_auto] ${narrow ? 'lg:px-4' : 'lg:grid-cols-[72px_minmax(0,1.2fr)_minmax(0,1.3fr)_auto_92px] lg:gap-4 lg:px-4'} items-center gap-x-3 gap-y-1.5 px-3 py-3 border-t border-black/[0.06] dark:border-white/[0.06]`}>
                    {/* Real preview at a readable size; a quiet shimmer while it is generated. */}
                    <div className={`${narrow ? (fresh ? '' : 'row-span-3 self-start') : 'row-span-3 self-start lg:row-span-1 lg:self-auto lg:w-[72px] lg:h-[54px]'} w-[56px] h-[44px] overflow-hidden rounded-[12px] flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.05] border ${failed ? 'border-danger' : 'border-black/[0.06] dark:border-white/[0.08]'} ${item.thumbnailPending && !reduce ? 'animate-pulse' : ''}`}>
                      {item.thumbnail ? <img src={item.thumbnail} alt="" className="size-full object-cover" /> : <RowIcon size={20} className="opacity-70" />}
                    </div>
                    <span className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-[14px] lg:text-[14.5px] leading-snug line-clamp-2 [overflow-wrap:anywhere] lg:line-clamp-none lg:truncate" title={nameOf(item)}>{nameOf(item)}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-[12.5px] text-black/50 dark:text-white/50"><span className="whitespace-nowrap">{formatBytes(item.file.size)} · {item.secure ?? secureEnabled ? 'Secure' : 'Standard'}</span>{goesTo(destOf(item))}</span>
                    </span>
                    {!fresh && <div className={`col-start-2 col-end-4 ${narrow ? '' : 'lg:col-auto'} h-1.5 rounded-full bg-black/[0.08] dark:bg-white/[0.08] overflow-hidden`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={`${nameOf(item)} progress`}>
                      <motion.div className={`h-full rounded-full ${item.status === 'error' ? 'bg-danger' : item.held ? 'bg-black/30 dark:bg-white/30' : 'bg-gradient-to-r from-[#9f96ea] to-[#e2deff] shadow-[0_0_12px_rgba(207,201,255,0.5)]'}`}
                        initial={false} animate={{ width: `${item.status === 'pending' ? 0 : pct}%` }} transition={{ duration: 0.2 }} />
                    </div>}
                    {!fresh && <span className={`col-start-2 col-end-4 ${narrow ? '' : 'lg:col-auto lg:text-[13px] lg:whitespace-nowrap lg:min-w-[220px]'} min-w-0 text-[12.5px] text-black/55 dark:text-white/55 tabular`}>
                      {item.status === 'done' ? (
                        <span className="inline-flex flex-wrap items-center gap-2 text-black dark:text-white">
                          <StatusMark size={18} status="done"
                      color="#a095cc" doneColor="#82b495" /> {item.dup?.outcome === 'instant' ? <span className="inline-flex items-center gap-1.5"><Zap size={14} aria-hidden="true" />Added instantly</span> : <span className="inline-flex min-w-0" title={item.uploadDurationMs ? `Took ${formatDuration(item.uploadDurationMs)}` : undefined}>Uploaded</span>}
                          {item.slug && <span className="text-black/55 dark:text-white/55">· {openToAll(item) ? 'anyone with the link' : 'only you can open it'}</span>}
                        </span>
                      ) : item.expired ? (
                        <span className="inline-flex items-center gap-1.5 text-danger font-medium"><AlertTriangle size={16} aria-hidden="true" /> Not saved</span>
                      ) : item.held ? (
                        <span className="inline-flex items-center gap-2"><Clock size={16} aria-hidden="true" /> Waiting for Telegram</span>
                      ) : failed ? (
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-2 whitespace-normal">
                          <span className="inline-flex items-center gap-1.5 text-danger font-medium" title={item.error || 'Upload failed'}>
                            <AlertTriangle size={16} aria-hidden="true" /> Failed · {plainReason(item.error)}
                          </span>
                          <span className="inline-flex items-center gap-2">
                            {!cantStore(item.error) && (<button type="button" onClick={() => retryItem(item.id)} disabled={changingStorage || invalidExpiry} aria-label={`Retry ${nameOf(item)}`}
                              className="!min-h-[45px] lg:!min-h-9 h-[45px] lg:h-9 px-3.5 rounded-[11px] inline-flex items-center gap-1.5 text-[13px] font-medium text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105 disabled:opacity-50">
                              <RefreshCw size={14} aria-hidden="true" /> Retry
                            </button>)}
                            <button type="button" onClick={() => removeItem(item.id)} aria-label={`Remove ${nameOf(item)}`}
                              className="!min-h-[45px] lg:!min-h-9 h-[45px] lg:h-9 px-3.5 rounded-[11px] text-[13px] text-black/75 dark:text-white/75 border border-black/10 dark:border-white/12 bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.07] dark:hover:bg-white/[0.08]">
                              Remove
                            </button>
                          </span>
                        </span>
                      ) : item.status === 'asking' && item.dup ? (
                        <DupAsk item={item} onAnswer={answerDup} />
                      ) : item.status === 'cancelled' && item.dup?.outcome === 'skipped' ? (
                        <span className="inline-flex flex-wrap items-center gap-1.5 whitespace-normal"><Duplicate size={14} aria-hidden="true" />Skipped · already in your vault as “<span className="[overflow-wrap:anywhere]">{item.dup.match.name}</span>”</span>
                      ) : item.status === 'cancelled' ? 'Cancelled'
                        : item.status === 'processing' ? <CallChip name={item.backendTrace?.at(-1) || 'Waiting for server'} icon="file" status="running" progressOpacity={0} showTimer size={26} />
                        : item.status === 'uploading' && item.checking !== undefined ? <>Checking for a copy · <span className="text-black dark:text-white">{Math.round(item.checking * 100)}%</span></>
                        : item.waiting === WAITING_FOR_SPACE ? <span className="inline-flex items-start gap-2 text-black dark:text-white"><Clock size={16} className="mt-0.5 flex-none" aria-hidden="true" /><span>{WAITING_FOR_SPACE}<span className="block text-[12px] text-black/55 dark:text-white/55">Starts by itself. Keep this page open.</span></span></span>
                        : finishing ? <><span className="text-black dark:text-white">Finishing…</span> · {formatBytes(item.file.size)} sent</>
                        : item.status === 'uploading' ? <><span className="text-black dark:text-white">{Math.round(item.progress)}%</span> · {formatBytes(item.uploadedBytes)} of {formatBytes(item.file.size)}{(item.waiting ? [`${item.waiting}…`] : [getUploadSpeedString(item), getUploadEtaString(item)]).filter(Boolean).map((x) => ` · ${x}`).join('')}</>
                        : item.status === 'paused' ? <>Paused at <span className="text-black dark:text-white">{Math.round(item.progress)}%</span> · {formatBytes(item.uploadedBytes)} of {formatBytes(item.file.size)}</>
                        : 'Waiting'}
                      {warning && <span className="block text-[11.5px] text-black/45 dark:text-white/45 whitespace-normal">{warning.msg}</span>}
                    </span>}
                    <div className={`col-start-3 row-start-1 ${narrow ? '' : 'lg:col-start-auto lg:row-start-auto'} flex items-center justify-end gap-1.5`}>
                      {/* Pause / Resume sit next to Cancel as buttons (they were links inside the status text). */}
                      {item.status === 'uploading' && item.resumable && (
                        <IconAction type="button" onClick={() => pauseItem(item.id)} aria-label={`Pause ${nameOf(item)}`} title="Pause"
                          className="w-10 h-10 rounded-[11px] flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.05] hover:bg-black/[0.08] dark:hover:bg-white/[0.1]">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
                        </IconAction>
                      )}
                      {item.status === 'paused' && (
                        <IconAction type="button" onClick={() => retryItem(item.id)} disabled={changingStorage || invalidExpiry} aria-label={`Resume ${nameOf(item)}`} title="Resume"
                          className="w-10 h-10 rounded-[11px] flex items-center justify-center bg-[#cfc9ff]/20 text-[#6d61d8] dark:text-[#e2deff] hover:bg-[#cfc9ff]/30 disabled:opacity-50">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
                        </IconAction>
                      )}
                      {/* A link to an Only me file opens for nobody else, and one to an encrypted file opens nothing: those get Share. */}
                      {item.status === 'done' && item.slug && user && (
                        <button type="button" className={`${addBtn} !ml-0`} aria-label={`${openToAll(item) ? 'Copy link to' : 'Share'} ${nameOf(item)}`} onClick={async () => {
                          if (!openToAll(item)) return openShareDialog({ slug: item.slug!, name: item.file.name, storage_mode: item.secure ? 'secure' : 'standard' });
                          const result = await shareOrCopy({ url: new URL('/file/' + item.slug, location.origin).href });
                          if (result === 'copied') toast.success('Link copied');
                          if (result === 'failed') toast.error('Could not copy the link');
                        }}>{openToAll(item) ? 'Copy link' : 'Share'}</button>
                      )}
                      {item.status !== 'done' && (!failed || item.expired) && (
                      <IconAction type="button" onClick={() => removeItem(item.id)} aria-label={item.status === 'uploading' || item.status === 'processing' ? `Cancel ${nameOf(item)}` : `Remove ${nameOf(item)}`}
                        className="w-10 h-10 rounded-[11px] flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.05] hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"><X size={15} /></IconAction>
                    )}</div>
                    {!item.held && !item.expired && (failed || (item.backendTrace && item.backendTrace.length > 1)) && (
                      <details className="col-start-2 col-end-[-1] min-w-0 text-[12px] text-black/55 dark:text-white/55 group">
                        <summary className="cursor-pointer select-none w-fit min-h-10 lg:min-h-0 inline-flex items-center gap-1 hover:text-black dark:hover:text-white">
                          Transfer details <span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span>
                        </summary>
                        <ol className="mt-1.5 flex flex-col gap-1 pl-3 border-l border-black/10 dark:border-white/10">
                          {(item.backendTrace ?? []).map((step, i) => <li key={i}>{step}</li>)}
                          {failed && item.error && <li className="text-danger [overflow-wrap:anywhere]">{item.error}</li>}
                        </ol>
                      </details>
                    )}
                  </div>
                );
              }} />
            {doneCount > 0 && !isUploading && (
              <div className="px-4 py-3 border-t border-black/[0.06] dark:border-white/[0.06]">
                <button type="button" className="text-[13.5px] underline underline-offset-4" onClick={() => onPageChange('library')}>View in My Drops</button>
              </div>
            )}
          </section>
  );
  const gate = !user && (
    <div className={`${panel} relative rounded-[28px] overflow-hidden px-4 sm:px-6 pt-6 pb-7`}>
      <div aria-hidden="true" className="absolute inset-0 pointer-events-none bg-[radial-gradient(60%_55%_at_50%_30%,rgba(207,201,255,0.08),transparent_70%)]" />
      <UploadGate art={folderArt} waiting={waiting} onSignIn={() => triggerLoginModal?.(waiting ?? undefined)} onForget={forgetWaiting} />
    </div>
  );
  // Keyed, so the queue and its rows stay alive while they change places.
  const slots: [string, React.ReactNode, string][] = gate ? [['gate', gate, '']] : [['drop', dropCard, 'lg:col-start-1'], ['queue', queueCard, 'lg:col-start-1'], ['settings', settings, phase === 'picked' ? 'lg:col-start-2 lg:row-start-1 lg:row-span-2' : '']];
  if (user && phase === 'sending') slots.unshift(...slots.splice(1, 1));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="min-h-screen px-5 md:px-12 py-8 xl:py-10 text-black dark:text-white"
    >
      <div className="max-w-[1180px] mx-auto flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <span className="text-[16px] text-black/70 dark:text-white/75">{greet}{user?.first_name ? `, ${user.first_name}` : ''}</span>
          <h1 className="font-serif font-normal text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">{user ? 'Upload to your vault.' : 'Upload to VoidBox.'}</h1>
          <p className="text-[16px] text-black/55 dark:text-white/55">{!user ? 'Keep a file, or send it to someone with a link.' : phase === 'before' ? 'Drop your files. You choose where they live before anything is sent.' : phase === 'picked' ? 'Check where they go, then upload.' : isUploading ? 'Keep this page open until it’s done.' : 'Add more files whenever you like.'}</p>
        </header>

        {foldersToSend && <WaitingFiles waiting={foldersToSend} signedIn className="flex-wrap">
          <span className="flex flex-none items-center gap-2">
            <button type="button" onClick={() => setWaitingFolders([])} className="h-10 rounded-[10px] px-2.5 text-[13px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.1]">Remove</button>
            <button type="button" onClick={() => { setWaitingFolders([]); void startFolders(waitingFolders); }} className="h-10 rounded-[10px] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] px-4 text-[13.5px] font-semibold text-[#0b0a14] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105">Upload {foldersToSend.more ? 'folders' : 'folder'}</button>
          </span>
        </WaitingFiles>}

        {(isPaused || expiredCount > 0) && <div ref={pauseRef}><SecurePauseNotice state={securePushes.state} full={noRoom} expired={expiredCount} className={panel} formatBytes={formatBytes}
          onReconnect={() => onRequestLinkTelegram?.(securePushes.state?.count ?? 0)}
          onRetry={async () => { if ((await securePushes.retry())?.paused) toast.error('Telegram still isn’t ready. Your files keep waiting.'); }}
          onChooseFiles={() => pickWithAccept('')} /></div>}

        <div className={`vb-upload-slots grid grid-cols-[minmax(0,1fr)] items-start gap-x-5 gap-y-3.5 ${phase === 'picked' ? 'lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]' : ''}`}>
          {slots.map(([key, part, place]) => part && (
            <motion.div key={key} layout={reduce ? false : 'position'} layoutDependency={phase} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className={`min-w-0 ${place}`}>{part}</motion.div>
          ))}
        </div>

        <input ref={fileInputRef} type="file" onChange={handleFileSelect} className="hidden" multiple />
        <input ref={folderInputRef} type="file" onChange={handleFolderSelect} className="hidden" multiple {...{ webkitdirectory: '', directory: '' }} />
        {linkOpen && <LinkUploadDialog onClose={() => setLinkOpen(false)} maxBytes={maxUploadBytes}
          where={[secureEnabled ? 'Secure' : 'Standard', targetName(target), shareAccess === 'link' ? 'anyone with the link' : shareAccess === 'links' ? 'people with this folder’s link' : 'only you']}
          options={{ access: shareAccess, expiry_at: invalidExpiry ? undefined : computeExpiryAt(selectedPreset, customExpiryDate), folder_id: target ?? undefined, notes: notes.trim() || undefined }}
          onTelegramNeeded={() => onRequestLinkTelegram?.()} />}
        {clash && <FolderClashDialog name={clash.name} where={clash.where} suggested={clash.suggested} others={clash.others}
          onDone={(choice) => { clash.resolve(choice); setClash(null); }} />}
      </div>
    </motion.div>
  );
};

export default UploadPage;

/** Ask row for a file that's already in the vault (docs/organization-mockups §3). */
function DupAsk({ item, onAnswer }: { item: { id: string; dup?: { match: DupMatch } }; onAnswer: (id: string, a: 'instant' | 'skip' | 'upload', forRest: boolean) => void }) {
  const [rest, setRest] = useState(false);
  const m = item.dup!.match;
  const added = [`In ${m.folder_name ?? 'My Drops'}`, m.created_at && `added ${fullDate(m.created_at)}`].filter(Boolean).join(', ');
  const btn = '!min-h-[40px] sm:!min-h-8 h-10 sm:h-8 px-3 rounded-[10px] text-[12.5px] font-medium inline-flex items-center gap-1.5';
  return (
    <span className="flex flex-col gap-2 whitespace-normal">
      <span className="flex flex-col items-start gap-1">
        <span className="inline-flex h-[22px] items-center gap-1 rounded-full border border-[#b26b00]/40 px-2 text-[11.5px] font-medium text-[#b26b00] dark:border-[#f5b14c]/40 dark:text-[#f5b14c]"><Duplicate size={11} aria-hidden="true" />Already in your vault</span>
        <span className="mt-1 min-w-0 text-[14px] text-black dark:text-white [overflow-wrap:anywhere]">Same contents as <b className="font-medium">{m.name}</b></span>
        <span className="min-w-0 text-[12.5px] [overflow-wrap:anywhere]">{added}</span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => onAnswer(item.id, 'instant', rest)} className={`${btn} text-[#0b0a14] bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105`}><Zap size={13} aria-hidden="true" />Add a copy instantly</button>
        <button type="button" onClick={() => onAnswer(item.id, 'skip', rest)} className={`${btn} border border-black/10 dark:border-white/12 text-black/80 dark:text-white/80 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]`}>Skip</button>
        <button type="button" onClick={() => onAnswer(item.id, 'upload', false)} className={`${btn} border border-black/10 dark:border-white/12 text-black/80 dark:text-white/80 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]`}>Upload anyway</button>
        <label className="ml-1 inline-flex min-h-10 sm:min-h-0 items-center gap-1.5 text-[12px] text-black/55 dark:text-white/55 cursor-pointer">
          <input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} className="size-4 accent-[#b9b1f5]" />Do this for the rest
        </label>
      </span>
    </span>
  );
}
