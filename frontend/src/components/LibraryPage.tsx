import NewFolderDialog from './NewFolderDialog';
import { MediaBadges, DropWatchBar } from './MediaBits';
import { onLeaveAccount } from '../lib/account';
import { useViewMode, isGridMode, useStarredOnTop } from '../lib/viewMode';
import FolderLookDialog, { FolderBadge } from './FolderLookDialog';
import { DropsSkeleton } from './Skeletons';
import ViewsMenu, { type ViewsPick } from './ViewsMenu';
import { SMART_VIEWS, duplicateKeys, smartMatch, useSavedSearches, type SavedQuery, type SmartView } from '../lib/organize';
import ViewMenu from './ViewMenu';
import Folder from './approved/Folder/Folder';
import TiltedCard from './approved/TiltedCard/TiltedCard';
import PixelCard from './approved/PixelCard/PixelCard';
import { createPortal } from 'react-dom';
import { useLibraryDrag, type DragItems } from '../hooks/useLibraryDrag';
import { useReducedMotion } from 'framer-motion';
import DropActionsPopup, { dropActionClass, openMenuOnRightClick } from './DropActionsPopup';
import { CardLighting, VaultRows, WhileHovered, useRenderBatches } from './VaultSurfaces';
import { useStableActions } from '../lib/useStableActions';
import StarBorder from './approved/StarBorder/StarBorder';
import { useMasonry } from '../lib/useMasonry';
import Shredder from './approved/Shredder/Shredder';
import FuseButton from './approved/FuseButton/FuseButton';
import { trashRequest } from '../lib/trash';
import { PrimaryAction } from './approved/controls';
import { IconAction } from './approved/controls';
import React, { lazy, Suspense, useState, useEffect, useRef, useCallback, useMemo, useDeferredValue, memo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import DropsList, { fileKind } from './DropsList';
import DropPeek from './DropPeek';
import FolderPeek from './FolderPeek';
import InlineFolderName from './InlineFolderName';
import { Trash2, FolderOpen, Search, X, Check, RefreshCw, ChevronUp, ChevronDown, Star, Eye, ArrowRight, LinkIcon, Download, Pencil, CheckSquare, MoreHorizontal, Globe, Users, UserPlus, FolderPlus, Plus, Upload, FileText, FolderUp, FolderMove, Palette, Send, AlertTriangle, Lock, ShieldCheck, KeyRound } from './icons';
import MoveDialog from './MoveDialog';
import EncryptedGate from './EncryptedGate';
import { engine, loadVault, requireVault, useVault, withoutLocked, ENC_MIME, getVault, isEncrypted } from '../lib/vault';
import { FolderBreadcrumb, FolderPathBar, MobileFolderHeader } from './FolderNav';
import { useFolders, createFolder, renameFolder, moveFolder, deleteFolder, folderHex, setUploadFolder, type FolderNode } from '../lib/folders';
import { countLabel, folderCount, folderErrorMessage, isLive, subtreeTotals } from '../lib/folderCopy';
import { useFolderStars } from '../hooks/useFolderStars';
import { FileItem, PageType } from '../types';
import { startDownload, startZip } from '../lib/transfers';
import { syncTelegram } from '../lib/telegramFiles';
import { shareOrCopy, TEXT_THUMB, fetchSharedWithMe, thumbUrl } from '../lib/api';
import { openSetShare, openShareDialog } from './ShareDialog';
import SharedEmailGate, { NothingShared } from './SharedEmailGate';
import { getCachedPreviewUrl, getDocThumb, getVideoPoster } from '../lib/previewCache';
import { useToast } from './Toast';
import { shortDate } from '../lib/dates';

export function formatBytes(n: number): string {
  if (!n || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 && i > 0 ? v.toFixed(2) : v < 100 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

function getExpiryInfo(expiry_at?: string | null): { label: string; tone: 'safe' | 'warn' | 'danger' | 'expired' } | null {
  if (!expiry_at) return null;
  const ms = new Date(expiry_at).getTime() - Date.now();
  if (ms <= 0) return { label: 'expired', tone: 'expired' };
  const mins = Math.floor(ms / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  let label = '';
  if (days >= 1) label = `${days}d`;
  else if (hours >= 1) label = `${hours}h`;
  else label = `${Math.max(1, mins)}m`;
  let tone: 'safe' | 'warn' | 'danger' = 'safe';
  if (ms < 12 * 3600_000) tone = 'danger';
  else if (ms < 48 * 3600_000) tone = 'warn';
  return { label: `expires in ${label}`, tone };
}

type TileKind = 'image' | 'video' | 'audio' | 'doc' | 'archive' | 'code' | 'note' | 'other';
export function tileKind(file: FileItem): TileKind {
  if (file.type === 'note') return 'note';
  const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
  const mime = file.mimetype || '';
  if (mime.startsWith('image/') || ['png','jpg','jpeg','gif','webp','avif','svg','heic'].includes(ext)) return 'image';
  if (mime.startsWith('video/') || ['mp4','mkv','mov','webm','avi'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['mp3','wav','flac','m4a','ogg'].includes(ext)) return 'audio';
  if (['zip','rar','7z','tar','gz','tgz','bz2','xz'].includes(ext)) return 'archive';
  if (['js','ts','tsx','jsx','py','go','rs','java','c','cpp','h','json','html','css','sh','yml','yaml','toml','env','example'].includes(ext)) return 'code';
  if (['pdf','doc','docx','txt','md','rtf','odt','ppt','pptx','xls','xlsx','csv','epub'].includes(ext) || mime === 'application/pdf' || mime.startsWith('text/')) return 'doc';
  return 'other';
}

function relTime(d: string | Date | undefined): string {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const m = Math.round(ms / 60000), h = Math.round(ms / 3600000), days = Math.round(ms / 86400000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (h < 24) return `${h} h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  return shortDate(d);
}

/** Tile shapes survive page switches (and reloads in this tab), so the gallery doesn't jump on return. */
const ASPECT_KEY = 'vb-tile-aspects';
const tileAspectCache: Record<string, number> = (() => {
  try { return JSON.parse(sessionStorage.getItem(ASPECT_KEY) || '{}'); } catch { return {}; }
})();
let aspectSaveTimer: ReturnType<typeof setTimeout> | undefined;
onLeaveAccount(() => { clearTimeout(aspectSaveTimer); for (const k of Object.keys(tileAspectCache)) delete tileAspectCache[k]; });
function saveTileAspects() {
  clearTimeout(aspectSaveTimer);
  aspectSaveTimer = setTimeout(() => { try { sessionStorage.setItem(ASPECT_KEY, JSON.stringify(tileAspectCache)); } catch { /* full */ } }, 400);
}
/** Tile art shape bounds (width / height): a tall PDF page or phone screenshot is at most ~1.33x as tall
 *  as wide, so the grid scans evenly; wide images and videos keep their shape up to 1.9. */
const MIN_TILE_ASPECT = 0.75;
const MAX_TILE_ASPECT = 1.9;
const clampAspect = (ratio: number) => Math.min(MAX_TILE_ASPECT, Math.max(MIN_TILE_ASPECT, ratio));
/** The grid plays its entrance once per visit to the app, not on every return to My Drops. */
let dropsGridShown = false;

/** Tile artwork per kind, matching the V2-Drops board. Real thumbnails win when present. */
/** Small images load their real bytes (shared with the preview page cache); big ones keep the artwork. */
/** `enabled` = the tile has come near the screen: off-screen tiles never download their image. */
export function useImageSrc(file: FileItem, kind: string, enabled = true): string | undefined {
  return useImageSrcState(file, kind, enabled).src;
}
/** Same, plus `pending` while the image bytes are still on their way (tiles show a shimmer). */
function useImageSrcState(file: FileItem, kind: string, enabled = true): { src?: string; pending: boolean } {
  const fetches = !file.thumbnail && kind === 'image' && (file.size || 0) <= 8 * 1024 * 1024;
  const [state, setState] = useState<{ src?: string; pending: boolean }>({ src: file.thumbnail, pending: fetches });
  useEffect(() => {
    if (!fetches) { setState({ src: file.thumbnail, pending: false }); return; }
    if (!enabled) { setState({ src: undefined, pending: true }); return; }
    let live = true;
    getCachedPreviewUrl(file.slug || file.id)
      .then((u) => { if (live) setState({ src: u, pending: false }); })
      .catch(() => { if (live) setState({ src: undefined, pending: false }); });
    return () => { live = false; };
  }, [file.slug, file.id, file.thumbnail, fetches, enabled]);
  return state;
}

export const TileArt: React.FC<{ file: FileItem; kind: TileKind; tilt: boolean; onAspect?: (ratio: number) => void }> = ({ file, kind, tilt, onAspect }) => {
  const posterAnchor = useRef<HTMLDivElement>(null);
  // One visibility check per tile: image bytes, video posters and PDF/text thumbnails are fetched only
  // once the tile is within 200px of the screen (stored /thumb images are <img loading="lazy">).
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !posterAnchor.current) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); setSeen(true); } }, { rootMargin: '200px' });
    observer.observe(posterAnchor.current);
    return () => observer.disconnect();
  }, [seen]);
  const { src: imgSrc, pending: imgPending } = useImageSrcState(file, kind, seen);
  // Video posters and PDF/text thumbnails are made on demand: shimmer until that settles.
  const [artSettled, setArtSettled] = useState(false);
  const [painted, setPainted] = useState<string>();
  const tileExtra = useViewMode()[0] === 'xl';
  const [poster, setPoster] = useState<{ slug: string; url: string }>();
  const [failed, setFailed] = useState<string>();
  const slug = file.slug || file.id;
  const rememberImageError = useCallback((url: string) => setFailed(url), []);
  const [docThumb, setDocThumb] = useState<{ slug: string; url: string }>();
  const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
  const docKind: 'pdf' | 'text' | undefined = file.thumbnail || file.type === 'note' ? undefined
    : file.mimetype === 'application/pdf' || ext === 'pdf' ? 'pdf'
    : (kind === 'doc' || kind === 'code') && (file.mimetype?.startsWith('text/') || TEXT_THUMB.test(file.name || '')) ? 'text' : undefined;
  const docUrl = docThumb?.slug === slug ? docThumb.url : undefined;
  // Locked again: what was drawn from the decrypted file goes too.
  const locked = file.mimetype === ENC_MIME;
  useEffect(() => { if (locked) { setPoster(undefined); setDocThumb(undefined); setPainted(undefined); } }, [locked]);
  const candidate = locked ? undefined : imgSrc && imgSrc !== failed ? imgSrc : poster?.slug === slug ? poster.url : docUrl;
  const visibleImage = candidate === failed ? undefined : candidate;

  useEffect(() => {
    if (kind !== 'video' || visibleImage || !seen) return;
    let active = true;
    void getVideoPoster(slug).then(url => { if (active && url) setPoster({ slug, url }); }).finally(() => { if (active) setArtSettled(true); });
    return () => { active = false; };
  }, [kind, slug, visibleImage, seen]);

  // Older PDFs and text files have no stored thumbnail: draw one when the tile comes into view.
  useEffect(() => {
    if (!docKind || visibleImage || !seen) return;
    let active = true;
    void getDocThumb(slug, docKind, file.size).then(url => { if (active && url) setDocThumb({ slug, url }); }).finally(() => { if (active) setArtSettled(true); });
    return () => { active = false; };
  }, [docKind, slug, visibleImage, file.size, seen]);

  // Stored thumbnails exist for PDFs, text and other kinds too (made at upload time), so any kind may show one.
  const showsImage = !!visibleImage && (kind === 'image' || kind === 'video' || visibleImage === file.thumbnail || visibleImage === docUrl);
  const paper = <FilePaper file={file} compact={showsImage} />;
  if (showsImage && visibleImage) {
    const thumbnail = <img draggable={false} src={visibleImage} alt="" loading="lazy" decoding="async"
      onLoad={event => { setPainted(visibleImage); const image = event.currentTarget; if (image.naturalWidth && image.naturalHeight) onAspect?.(image.naturalWidth / image.naturalHeight); }}
      onError={() => rememberImageError(visibleImage)} className="absolute inset-0 size-full object-cover" />;
    return (
      <>
        {painted !== visibleImage && <span aria-hidden="true" className="vb-skel absolute inset-0 z-0" />}
        <div className="absolute inset-0 z-0">
          {tilt ? (
            <TiltedCard containerWidth="100%" containerHeight="100%" imageWidth="100%" imageHeight="100%" radius={0}
              rotateAmplitude={3} scaleOnHover={1} shadow={0} glare={0} parallax={0} showTooltip={false} intro={false}>
              {thumbnail}
            </TiltedCard>
          ) : thumbnail}
        </div>
        {kind === 'video' && <PlayBadge />}
        {kind === 'video' && <><MediaBadges file={file} extra={tileExtra} /><DropWatchBar file={file} /></>}
        {!(kind === 'video' && file.media?.w) && <span className="pointer-events-none absolute bottom-2 left-2 z-[3]">{paper}</span>}
      </>
    );
  }
  const artPending = !visibleImage && (imgPending || ((kind === 'video' || !!docKind) && !artSettled));
  return (
    <div ref={posterAnchor} className="absolute inset-0 flex items-center justify-center gap-3 px-3">
      {artPending && <span aria-hidden="true" className="vb-skel absolute inset-0" />}
      {!artPending && paper}
      {kind === 'video' && <><MediaBadges file={file} extra={tileExtra} /><DropWatchBar file={file} /></>}
      {kind === 'note' && <span className="min-w-0 max-w-[65%] line-clamp-2 text-left text-xs text-black/60 dark:text-white/60">
        {file.content || file.notes || 'Open to read this note.'}
      </span>}
    </div>
  );
};

function FilePaper({ file, compact }: { file: FileItem; compact: boolean }) {
  const label = file.type === 'note' ? 'NOTE' : fileKind(file).label.toUpperCase();
  return (
    <span aria-hidden="true" className={`relative z-[3] flex shrink-0 flex-col gap-0.5 bg-gradient-to-b from-[#f1f0f6] to-[#c9c8d4] shadow-[0_6px_16px_#0005] ${compact ? 'h-7 w-6 rounded px-1 pt-1' : 'h-14 w-11 rounded-lg px-1.5 pt-2'}`}>
      <span className="h-0.5 w-2/3 bg-black/40" />
      <span className="h-px w-full bg-black/25" />
      <span className="h-px w-3/4 bg-black/25" />
      <span className={`absolute font-semibold text-black/70 ${compact ? 'bottom-0.5 right-0.5 text-[6px]' : 'bottom-1 right-1 text-[8px]'}`}>{label}</span>
    </span>
  );
}

function CardPixels() {
  return <WhileHovered><PixelCard className="vb-library-pixels" noFocus hoverFromParent trigger="hover" opacity={0.34}
      gap={9} intro={false} clickPulse={false} colors={['#9b8abc', '#d4c7f4', '#746388']} /></WhileHovered>;
}

const PlayBadge: React.FC = () => (
  <span className="relative z-[3] w-8 h-8 rounded-full bg-white/[0.14] border border-white/30 backdrop-blur flex items-center justify-center">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
  </span>
);

const TelegramImportDialog = lazy(() => import('./TelegramImportDialog'));

interface LibraryPageProps {
  files: FileItem[];
  onPageChange: (page: PageType) => void;
  onFileSelect: (file: FileItem) => void;
  user?: any;
  fetchUserFiles: (userId: string) => Promise<void>;
  /** Reuses a recently fetched list (page visits) instead of refetching. */
  fetchIfStale?: (userId: string, maxAgeMs?: number) => Promise<void>;
  /** Last load failed: show Retry instead of an empty vault. */
  filesError?: string | null;
  filesLoading?: boolean;
  filesFetched?: boolean;
  /** Folder being viewed (id from lib/folders.ts); null = My Drops (top level). */
  activeFolder?: string | null;
  /** Open a folder (null = My Drops). */
  onOpenFolder: (id: string | null) => void;
  onUpdateFile?: (slug: string, patch: Partial<Pick<FileItem, 'folder_id' | 'starred' | 'tags' | 'name'>>) => Promise<void>;
}


/** Handlers shared by every tile. Identities never change (useStableActions), so tiles stay memoized. */
type TileActions = {
  click: (file: FileItem, event: React.MouseEvent) => void;
  star: (file: FileItem) => void;
  toggleMenu: (slug: string, anchor: HTMLButtonElement) => void;
  closeMenu: () => void;
  peek: (file: FileItem) => void;
  open: (file: FileItem) => void;
  share: (file: FileItem) => void;
  copyLink: (file: FileItem) => void;
  download: (file: FileItem) => void;
  rename: (file: FileItem) => void;
  move: (slug: string) => void;
  toggleSelected: (slug: string) => void;
  trash: (file: FileItem) => void;
  aspect: (slug: string, ratio: number) => void;
  pointerDown: (slug: string, event: React.PointerEvent) => void;
  pointerMove: (event: React.PointerEvent) => void;
  pointerUp: () => void;
  pointerCancel: () => void;
  contextMenu: (event: React.MouseEvent) => void;
};

interface DropTileProps {
  file: FileItem;
  isSelected: boolean;
  isPeek: boolean;
  selectMode: boolean;
  /** Set only on the tile whose ⋯ menu is open. */
  menuAnchor: HTMLButtonElement | null;
  tilt: boolean;
  lift: boolean;
  aspect?: number;
  canUpdate: boolean;
  /** Changes once a minute so "5 min ago" and expiry badges stay current. */
  minute: number;
  actions: TileActions;
}

/** One grid tile. Memoized: starring, selecting or opening a menu re-renders only the tiles involved. */
const DropTile = memo(function DropTile({ file, isSelected, isPeek, selectMode, menuAnchor, tilt, lift, aspect, canUpdate, actions }: DropTileProps) {
  const slug = file.slug || file.id;
  const expiry = getExpiryInfo(file.expiry_at);
  const kind = tileKind(file);
  const when = relTime(file.created_at || file.uploadedAt);
  const menuOpen = !!menuAnchor;
  const onAspect = useCallback((ratio: number) => actions.aspect(slug, ratio), [actions, slug]);
  return (
    <div
      data-drop-slug={slug} data-drop-name={file.name}
      className={`group relative rounded-[20px] flex flex-col cursor-pointer ${menuOpen ? 'z-40' : ''} border bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] transition-[border-color,box-shadow,transform] duration-200 ${lift && !menuOpen ? 'hover:-translate-y-0.5 active:scale-[0.99]' : ''} ${isSelected || isPeek
        ? 'border-[#cfc9ff]/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_0_0_1px_rgba(207,201,255,0.3),0_0_40px_-10px_rgba(207,201,255,0.45)]'
        : 'border-black/[0.08] dark:border-white/[0.09] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] hover:border-black/20 dark:hover:border-white/20'}`}
      onPointerDown={event => actions.pointerDown(slug, event)}
      onPointerMove={actions.pointerMove}
      onPointerUp={actions.pointerUp}
      onPointerCancel={actions.pointerCancel}
      onContextMenu={actions.contextMenu}
      onClick={event => actions.click(file, event)}
    >
      <div style={aspect ? { aspectRatio: String(aspect) } : undefined}
        className={`relative ${aspect ? '' : 'h-[112px] sm:h-[132px]'} flex items-center justify-center overflow-hidden rounded-t-[19px] border-b border-black/[0.06] dark:border-white/[0.06] bg-black/[0.03] dark:bg-[#0c0c0f]`}>
        <CardPixels />
        <TileArt file={file} kind={kind} tilt={tilt} onAspect={onAspect} />
        {file.tg_missing ? (
          <span title="Its message was deleted in Telegram, so the file can't be opened" className="absolute left-2.5 top-2.5 z-[3] flex items-center gap-1 text-[11.5px] px-2 py-0.5 rounded-full bg-black/70 text-white border border-white/15"><AlertTriangle size={11} />Deleted in Telegram</span>
        ) : expiry && (
          <span className={`absolute left-2.5 top-2.5 z-[3] text-[11.5px] px-2 py-0.5 rounded-full tabular ${expiry.tone === 'danger' || expiry.tone === 'expired' ? 'bg-white text-black dark:bg-white dark:text-black shadow' : 'bg-black/55 text-white border border-white/15 backdrop-blur'}`}>
            {expiry.label.replace('expires ', '')}
          </span>
        )}
        {(isSelected || selectMode) && (
          <span className={`absolute right-2.5 top-2.5 z-[3] w-[22px] h-[22px] rounded-[7px] flex items-center justify-center ${isSelected ? 'bg-[#e2deff] text-black' : 'border border-white/40 bg-black/40'}`}>
            {isSelected && <Check size={13} strokeWidth={2.4} />}
          </span>
        )}
      </div>
      <div className="relative z-[3] flex items-center gap-1.5 px-3 py-1.5">
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <button type="button" data-drop-handle="" aria-keyshortcuts="Space" className="line-clamp-2 break-words [overflow-wrap:anywhere] text-left text-[13.5px] leading-snug text-black dark:text-white sm:text-[14.5px]">{file.type === 'note' ? (file.name || 'Untitled note') : file.name}</button>
          <span className="text-[12px] sm:text-[12.5px] text-black/52 dark:text-white/52 tabular truncate">
            {(file.access ?? (file.storage_mode === 'standard' ? 'link' : 'restricted')) === 'link'
              ? <Globe size={12} className="inline -mt-0.5 mr-1" aria-label="Anyone with the link" />
              : file.access === 'links' ? <LinkIcon size={12} className="inline -mt-0.5 mr-1" aria-label="Only links you made" />
              : (file.shared_count || file.shared_with_me) ? <Users size={12} className="inline -mt-0.5 mr-1" aria-label="Shared with people" /> : null}
            {file.shared_with_me ? `${file.owner_name || 'Shared'} · ` : ''}
            {file.type === 'note' ? (file.size ? `Note · ${formatBytes(file.size)}` : 'Note') : `${formatBytes(file.size || 0)} · ${when}`}
          </span>
        </span>
        {canUpdate && !file.shared_with_me && <button type="button" aria-label={file.starred ? 'Remove star' : 'Star'} aria-pressed={!!file.starred}
          className="flex size-10 shrink-0 items-center justify-center rounded-[10px] text-black/60 hover:bg-black/[0.05] dark:text-white/65 dark:hover:bg-white/[0.07]"
          onClick={event => { event.stopPropagation(); actions.star(file); }}>
          <Star size={16} className={file.starred ? 'fill-current text-[#a198d5] dark:text-[#e2deff]' : ''} />
        </button>}
        <div className="relative flex-none" data-tile-menu>
          <button type="button" aria-label={`More actions for ${file.name}`} aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={(e) => { e.stopPropagation(); actions.toggleMenu(slug, e.currentTarget); }}
            onDoubleClick={(e) => e.stopPropagation()}
            className="w-10 h-10 -mr-1.5 rounded-[10px] flex items-center justify-center text-black/52 dark:text-white/52 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] tracking-[1px] text-[13px]"><MoreHorizontal size={17} /></button>
          {menuAnchor && <DropActionsPopup anchor={menuAnchor} close={actions.closeMenu}>
            {([
              ['Quick preview', Eye, () => actions.peek(file)],
              ['Open', ArrowRight, () => actions.open(file)],
              ...(!file.shared_with_me ? [['Share…', UserPlus, () => actions.share(file)]] : []),
              ['Copy link', LinkIcon, () => actions.copyLink(file)],
              ...(file.type === 'file' ? [['Download', Download, () => actions.download(file)]] : []),
              ...(!file.shared_with_me ? [
                ...(canUpdate ? [['Rename', Pencil, () => actions.rename(file)], ['Move to…', FolderOpen, () => actions.move(slug)]] : []),
                [isSelected ? 'Deselect' : 'Select', CheckSquare, () => actions.toggleSelected(slug)],
                ['Move to Trash', Trash2, () => actions.trash(file)],
              ] : []),
            ] as [string, React.ComponentType<{size: number}>, () => void][]).map(([label, Glyph, run]) => (
              <button key={label} role="menuitem" type="button"
                className={dropActionClass + (label === 'Move to Trash' ? ' !text-danger' : '')}
                onClick={() => { actions.closeMenu(); run(); }}>
                <Glyph size={15} />{label}
                {label === 'Quick preview' && <kbd aria-hidden="true" className="ml-auto text-[10px] opacity-55">Space</kbd>}
              </button>
            ))}
          </DropActionsPopup>}
        </div>
      </div>
    </div>
  );
});

/** Sort menu (WAI-ARIA menu button): arrow keys move between options, Esc closes and returns focus. */
type SortKey = 'date' | 'name' | 'size' | 'type';
const SORT_KEYS: SortKey[] = ['date', 'name', 'size', 'type'];
const sortLabels: Record<SortKey, string> = { date: 'Updated', name: 'Name', size: 'Size', type: 'Type' };

function SortMenu({ sortKey, sortDir, onChoose }: { sortKey: SortKey; sortDir: 'asc' | 'desc'; onChoose: (key: SortKey) => void }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
  const close = (refocus: boolean) => { setOpen(false); if (refocus) buttonRef.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    // Focus the checked option when the menu opens (keyboard and pointer alike, as native menus do).
    const id = requestAnimationFrame(() => (items().find(item => item.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus());
    const handler = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('[data-sort-menu]')) setOpen(false); };
    window.addEventListener('mousedown', handler);
    return () => { cancelAnimationFrame(id); window.removeEventListener('mousedown', handler); };
  }, [open]);
  const onMenuKey = (event: React.KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (event.key === 'ArrowDown') next = (index + 1) % list.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + list.length) % list.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = list.length - 1;
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    else if (event.key === 'Tab') { close(false); return; }
    if (next < 0) return;
    event.preventDefault();
    list[next]?.focus();
  };
  return (
    <div data-sort-menu className="relative">
      <button ref={buttonRef} type="button" id="vb-sort-button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? 'vb-sort-menu' : undefined} aria-label={`Sort by ${sortLabels[sortKey]}, ${sortDir === 'asc' ? 'ascending' : 'descending'}`}
        onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); } }}
        className="h-10 px-[15px] rounded-full border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] text-[13.5px] flex items-center gap-2 text-black/75 dark:text-white/75">
        {sortLabels[sortKey]}
        {sortDir === 'asc' ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={menuRef} id="vb-sort-menu" role="menu" aria-labelledby="vb-sort-button" onKeyDown={onMenuKey}
            initial={{ opacity: 0, y: -6, scale: 0.98, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 mt-2 w-48 rounded-xl vb-drop-surface z-30 p-1.5"
          >
            {SORT_KEYS.map((k) => (
              <button key={k} type="button" role="menuitemradio" aria-checked={sortKey === k} tabIndex={-1}
                onClick={() => onChoose(k)}
                className="w-full flex items-center justify-between px-3 h-10 rounded-xl text-sm text-black/80 dark:text-white/85 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus-visible:bg-black/[0.05] dark:focus-visible:bg-white/[0.08]"
              >
                <span className="flex items-center gap-2">{sortKey === k ? <Check size={14} /> : <span className="w-[14px]" />}{sortLabels[k]}</span>
                {sortKey === k && <span className="text-xs text-black/45 dark:text-white/45">{sortDir === 'asc' ? 'Ascending' : 'Descending'}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** ≤ 640 px (Tailwind `sm` and below): phone layouts. */
function useIsPhone() {
  const query = '(max-width: 639.98px)';
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return phone;
}

const LibraryPage: React.FC<LibraryPageProps> = ({
  files,
  onPageChange,
  onFileSelect,
  user,
  fetchUserFiles,
  filesLoading,
  filesFetched,
  fetchIfStale,
  filesError,
  activeFolder = null,
  onOpenFolder,
  onUpdateFile,
}) => {
  const toast = useToast();
  const tree = useFolders();
  const stars = useFolderStars(user?.id, tree.folders, tree.loaded);
  const isPhone = useIsPhone();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [isTouch, setIsTouch] = useState(false);
  // Thumbnail aspect ratio per drop: phone grid tiles take the shape of their thumbnail (masonry).
  const [tileAspects, setTileAspects] = useState<Record<string, number>>(() => ({ ...tileAspectCache }));
  const rememberAspect = useCallback((slug: string, ratio: number) => {
    const clamped = clampAspect(ratio);
    if (Math.abs((tileAspectCache[slug] ?? 0) - clamped) >= 0.01) { tileAspectCache[slug] = clamped; saveTileAspects(); }
    setTileAspects(previous => Math.abs((previous[slug] ?? 0) - clamped) < 0.01 ? previous : { ...previous, [slug]: clamped });
  }, []);
  const [animateGrid] = useState(() => !dropsGridShown);
  const masonryHostRef = useMasonry();
  useEffect(() => { dropsGridShown = true; }, []);

  // Keep a stable ref to fetchUserFiles so effects don't need it in their
  // dependency arrays. Adding an unstable function to deps causes infinite loops:
  // fetchUserFiles → state update → parent re-render → new fn ref → effect re-fires.
  const fetchRef = useRef(fetchUserFiles);
  useEffect(() => { fetchRef.current = fetchUserFiles; });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(pointer: coarse)');
    setIsTouch(mq.matches);
    const handler = (e: MediaQueryListEvent) => setIsTouch(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  // Pull-to-refresh (touch devices only, when at top of page)
  const [pullDistance, setPullDistance] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const pullRef = useRef({ startY: 0, distance: 0, pulling: false });
  const PULL_THRESHOLD = 60;
  const PULL_MAX = 120;

  useEffect(() => {
    if (!isTouch) return;
    const p = pullRef.current;
    const onTouchStart = (e: TouchEvent) => {
      if (window.scrollY > 0) { p.pulling = false; return; }
      p.startY = e.touches[0].clientY;
      p.pulling = true;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!p.pulling) return;
      const dy = e.touches[0].clientY - p.startY;
      if (dy > 0 && window.scrollY === 0) {
        const dampened = Math.min(dy * 0.5, PULL_MAX);
        p.distance = dampened;
        setPullDistance(dampened);
      } else if (dy < 0) {
        p.pulling = false;
        p.distance = 0;
        setPullDistance(0);
      }
    };
    const onTouchEnd = async () => {
      if (!p.pulling) return;
      const dist = p.distance;
      p.pulling = false;
      p.distance = 0;
      setPullDistance(0);
      if (dist > PULL_THRESHOLD && user?.id) {
        setRefreshing(true);
        if (user.telegram_linked) await syncTelegram(true).catch(() => {});
        try { await fetchUserFiles(user.id); } catch {}
        setRefreshing(false);
      }
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd);
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [isTouch, user, fetchUserFiles]);

  const [filter, setFilter] = useState<'all' | 'images' | 'videos' | 'documents' | 'archives' | 'notes' | 'starred' | 'shared' | 'expiring'>('all');
  // "Shared with me": drops other people shared with this account (read-only here).
  const [sharedFiles, setSharedFiles] = useState<FileItem[] | null>(null);
  const [sharedFailed, setSharedFailed] = useState(false);
  /** 'ask': the list waits for this address to be confirmed. 'done': it was, just now. */
  const [emailStep, setEmailStep] = useState<'' | 'ask' | 'done'>('');
  useEffect(() => {
    if (filter !== 'shared') return;
    let live = true;
    fetchSharedWithMe()
      .then(({ files: rows, confirm_email }) => {
        if (!live) return;
        setSharedFailed(false);
        if (confirm_email) setEmailStep('ask');
        setSharedFiles(rows.map(r => ({ ...r, uploadedAt: new Date(r.created_at),
          thumbnail: r.has_thumbnail ? thumbUrl(r.slug) : undefined })));
      })
      .catch(error => { if (live) { setSharedFiles([]); setSharedFailed(true); toast.error(error.message); } });
    return () => { live = false; };
  }, [filter, emailStep === 'done']); // eslint-disable-line react-hooks/exhaustive-deps
  // Said once: gone when they look at something else.
  useEffect(() => { if (filter !== 'shared') setEmailStep((s) => (s === 'done' ? '' : s)); }, [filter]);
  const [actionMenu, setActionMenu] = useState<{ key: string; anchor: HTMLButtonElement } | null>(null);
  const menuFor = actionMenu?.key;
  const toggleMenu = (key: string, anchor: HTMLButtonElement) => {
    setActionMenu(current => current?.key === key ? null : { key, anchor });
  };
  // Windows-style View menu (lib/viewMode.ts): icon sizes are the grid, List/Details the rows.
  const [view, setView] = useViewMode();
  const viewMode: 'grid' | 'list' = isGridMode(view) ? 'grid' : 'list';
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(new Set());
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(new Set());
  const selectMode = selectedSlugs.size + selectedFolders.size > 0;
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const toggleSelected = (slug: string) => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug); else next.add(slug);
      return next;
    });
  };
  const selectAllVisible = (visible: FileItem[]) => {
    setSelectedSlugs(new Set(visible.map((f) => f.slug || f.id)));
  };
  const clearSelection = () => { setSelectedSlugs(new Set()); setSelectedFolders(new Set()); };
  const toggleFolderSelected = (id: string) => setSelectedFolders(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const reducedMotion = useReducedMotion();
  /** Folder whose name is being edited in place (Rename / F2). */
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [pathEditing, setPathEditing] = useState(false);
  // Deleting folders: everything inside goes to Trash, without asking. Undo restores all of them.
  const deleteFolders = async (picked: string[]) => {
    if (bulkDeleting) return;
    setBulkDeleting(true);
    const done: string[] = [], operations: string[] = [], names: string[] = [];
    let count = 0;
    try {
      for (const id of picked) {
        const node = tree.byId.get(id);
        if (!node || done.includes(id)) continue; // gone with a folder above it
        const ids = tree.descendants(id);
        const r = await deleteFolder(id);
        done.push(...ids);
        operations.push(r.operation); names.push(node.name); count += r.trashed;
        if (activeFolder && ids.has(activeFolder)) onOpenFolder(node.parent_id);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete folders');
    } finally {
      if (operations.length) {
        const drops = `${count} ${count === 1 ? 'drop' : 'drops'}`;
        setUndo({ operation: operations[0], operations, count, expiresAt: Date.now() + 10000,
          detail: names.length === 1 ? `${names[0]}, ${drops}` : `${names.length} folders, ${drops}` });
        if (user?.id) void fetchUserFiles(user.id);
      }
      setSelectedFolders(current => new Set([...current].filter(id => !done.includes(id))));
      stars.remove(done);
      setBulkDeleting(false);
    }
  };
  // Encrypted folders (lib/vault): what's inside shows only while unlocked.
  const vault = useVault();
  const encryptedHere = !!activeFolder && !!tree.byId.get(activeFolder)?.encrypted;
  useEffect(() => { if (encryptedHere) void loadVault().catch(() => {}); }, [encryptedHere]);
  useEffect(() => setUploadFolder(activeFolder), [activeFolder]);
  const [draftEncrypted, setDraftEncrypted] = useState(false);
  const newEncryptedFolder = async () => {
    try { if (await requireVault()) { setDraftEncrypted(true); setDraftFolder(true); } }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Try again.'); }
  };
  const downloadFolderZip = (id: string) => {
    const node = tree.byId.get(id);
    if (!node) return;
    const t = subtreeTotals(tree.folders, id);
    startDownload({ name: `${node.name}.zip`, size: t.bytes, folderId: id });
    toast.info(`Downloading ${node.name}.zip · ${formatBytes(t.bytes)} · ${t.drops} ${t.drops === 1 ? 'file' : 'files'}`, 5000);
  };
  const commitFolderRename = async (id: string, name: string) => {
    try { await renameFolder(id, name); }
    catch (e) { throw new Error(folderErrorMessage(e, name)); }
  };
  const [previewFolder, setPreviewFolder] = useState<string | null>(null);
  const [discard, setDiscard] = useState<{id: string; name: string} | null>(null);
  const [undo, setUndo] = useState<{ operation: string; operations?: string[]; count: number; expiresAt: number; detail?: string } | null>(null);
  useEffect(() => {
    const raw = sessionStorage.getItem('voidbox-trash-undo');
    if (!raw) return;
    sessionStorage.removeItem('voidbox-trash-undo');
    try {
      const pending = JSON.parse(raw);
      if (pending.expiresAt > Date.now()) setUndo(pending);
    } catch { /* Ignore stale session data. */ }
  }, []);

  const moveToTrash = async (slugs: string[], animate = false) => {
    if (!user?.id || !slugs.length) return false;
    try {
      const operation = crypto.randomUUID();
      const data = await trashRequest<{ operation: string; moved: string[] }>('', { slugs, operation });
      if (!data.moved.length) throw new Error('No files moved to Trash');
      if (animate && !reducedMotion) {
        const first = files.find(f => (f.slug || f.id) === data.moved[0]);
        setDiscard({ id: data.operation, name: data.moved.length > 1 ? `${data.moved.length} files` : first?.name || 'File' });
      }
      setSelectedSlugs(previous => new Set([...previous].filter(slug => !data.moved.includes(slug))));
      setUndo({ operation: data.operation, count: data.moved.length, expiresAt: Date.now() + 10000,
        detail: data.moved.length === 1 ? files.find(f => (f.slug || f.id) === data.moved[0])?.name : undefined });
      void fetchUserFiles(user.id);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not move files to Trash');
      return false;
    }
  };

  const folderName = (id: string | null) => (id ? tree.byId.get(id)?.name ?? 'folder' : 'My Drops');
  /** Move drops and folders into `target` (null = My Drops). Throws with a readable message. */
  const moveItems = async (slugs: string[], folderIds: string[], target: string | null) => {
    // Dragging a locked folder.
    if (getVault().status !== 'open' && folderIds.some(id => tree.byId.get(id)?.encrypted) && !await requireVault()) return;
    if (!onUpdateFile) return;
    const moving = files.filter(file => slugs.includes(file.slug || file.id) && (file.folder_id ?? null) !== target);
    const movingFolders = folderIds.filter(id => (tree.byId.get(id)?.parent_id ?? null) !== target && id !== target);
    if (!moving.length && !movingFolders.length) return;
    const results = await Promise.allSettled([
      ...moving.map(file => onUpdateFile(file.slug || file.id, { folder_id: target })),
      ...movingFolders.map(id => moveFolder(id, target)),
    ]);
    const failed = results.filter(result => result.status === 'rejected') as PromiseRejectedResult[];
    const moved = results.length - failed.length;
    if (moved) toast.success(`${moved} ${moved === 1 ? 'item' : 'items'} moved to ${folderName(target)}`);
    if (failed.length) throw new Error(failed.length === 1 ? folderErrorMessage(failed[0].reason) : `${failed.length} items could not be moved`);
  };
  function dropVerdict(items: DragItems, target: string): true | false | string {
    if (target === '__more__') return false;
    const to = target || null;
    if (to && tree.byId.get(to)?.encrypted && (items.folders.some(id => !tree.byId.get(id)?.encrypted) || files.some(f => items.slugs.includes(f.slug || f.id) && !f.encrypted))) return 'Upload files there to encrypt them';
    for (const id of items.folders) {
      if (to && tree.descendants(id).has(to)) return to === id ? 'Can’t move into itself' : 'Can’t move into its own subfolder';
    }
    return true;
  }
  const drag = useLibraryDrag(selectedSlugs, async (slugs, destination, folderIds) => {
    if ('trash' in destination) {
      if (slugs.length) await moveToTrash(slugs, true);
      if (folderIds.length) void deleteFolders(folderIds);
      return;
    }
    await moveItems(slugs, folderIds, destination.folder || null).catch(error => toast.error(error.message));
  }, {
    selectedFolders,
    accept: (items, target) => dropVerdict(items, target),
  });
  const dragCount = drag.count;
  // Rename (one file) and Move to… (one or many), from the ⋯ menu, the selection bar or F2.
  const [renamingFile, setRenamingFile] = useState<FileItem | null>(null);
  const [moving, setMoving] = useState<{ slugs: string[]; folders: string[] } | null>(null);
  /** Folder whose colour/icon dialog is open (Phase 6). */
  const [lookFolder, setLookFolder] = useState<string | null>(null);
  const setMovingSlugs = (slugs: string[] | null) => setMoving(slugs ? { slugs, folders: [] } : null);
  const [newMenu, setNewMenu] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    document.addEventListener('contextmenu', openMenuOnRightClick);
    return () => document.removeEventListener('contextmenu', openMenuOnRightClick);
  }, []);
  /** Title, subtitle, current folder and disabled rows for the Move dialog (mockup section 6). */
  const moveDialogText = () => {
    const slugs = moving?.slugs ?? [];
    const folderIds = moving?.folders ?? [];
    const drops = files.filter(f => slugs.includes(f.slug || f.id));
    const homes = new Set<string | null>([...drops.map(f => f.folder_id ?? null), ...folderIds.map(id => tree.byId.get(id)?.parent_id ?? null)]);
    const currentId = homes.size === 1 ? [...homes][0] : undefined;
    const disabledIds = new Set<string>();
    for (const id of folderIds) for (const d of tree.descendants(id)) disabledIds.add(d);
    const n = slugs.length + folderIds.length;
    let title = `Move ${n} items`;
    let subtitle = currentId !== undefined ? `From ${folderName(currentId)}` : undefined;
    if (n === 1 && drops[0]) { title = `Move “${drops[0].name}”`; subtitle = `Currently in ${folderName(drops[0].folder_id ?? null)}`; }
    else if (n === 1 && folderIds[0]) {
      const node = tree.byId.get(folderIds[0]);
      const t = subtreeTotals(tree.folders, folderIds[0]);
      title = `Move “${node?.name ?? 'folder'}”`;
      subtitle = `Folder · ${countLabel(t.folders, t.drops)} · currently in ${folderName(node?.parent_id ?? null)}`;
    }
    return { title, subtitle, currentId, disabledIds };
  };
  /** Rename and Move show or change what is behind the lock, so a locked folder asks for the passphrase first. */
  const lockedAmong = (ids: Iterable<string>) => getVault().status !== 'open' && [...ids].some(id => tree.byId.get(id)?.encrypted);
  const unlockFirst = (ids: Iterable<string>, then: () => void) => {
    if (!lockedAmong(ids)) return then();
    void requireVault().then(ok => { if (ok) then(); }, e => toast.error(e.message));
  };
  /** Folder ⋯ menu: Open, Rename, Move, Download as ZIP, Star, then Delete in red (mockup section 4). */
  const folderMenuItems = (node: FolderNode) => ([
    ['Open', FolderOpen, () => onOpenFolder(node.id), 'Enter'],
    ...(node.encrypted ? [] : [['Share…', UserPlus, () => openSetShare({ folder: node })]]),
    ...(!node.encrypted ? [] : vault.status === 'open' ? [['Lock encrypted folders', Lock, () => void engine().then(e => e.lock())]] : [['Unlock', KeyRound, () => void requireVault().catch(e => toast.error(e.message))]]),
    ['Rename', Pencil, () => unlockFirst([node.id], () => setRenamingFolder(node.id)), lockedAmong([node.id]) ? 'Unlock first' : 'F2'],
    ['Move to…', FolderMove, () => unlockFirst([node.id], () => setMoving({ slugs: [], folders: [node.id] })), ...(lockedAmong([node.id]) ? ['Unlock first'] : [])],
    ...(node.encrypted ? [] : [['Download as ZIP', Download, () => downloadFolderZip(node.id)]]),
    [stars.isStarred(node.id) ? 'Remove star' : 'Star', Star, () => stars.toggle(node.id)],
    ['Colour and icon…', Palette, () => setLookFolder(node.id)],
    [selectedFolders.has(node.id) ? 'Deselect' : 'Select', CheckSquare, () => toggleFolderSelected(node.id)],
    ['Delete', Trash2, () => void deleteFolders([node.id]), 'Del', true],
  ] as [string, React.ComponentType<{ size: number }>, () => void, string?, boolean?][]);
  /** "+ New → Upload folder": the Upload page opens the folder picker for this folder. */
  const uploadFolderHere = () => { window.dispatchEvent(new CustomEvent('vb-upload-folder', { detail: { folderId: activeFolder } })); };
  const renameFile = async (file: FileItem, name: string) => {
    if (!onUpdateFile || name === file.name) return;
    await onUpdateFile(file.slug || file.id, { name });
    toast.success('Renamed');
  };
  const starSelected = () => {
    if (!onUpdateFile) return;
    const chosen = files.filter(f => selectedSlugs.has(f.slug || f.id));
    const star = !chosen.every(f => f.starred);
    void Promise.allSettled(chosen.filter(f => !!f.starred !== star).map(f => onUpdateFile(f.slug || f.id, { starred: star })))
      .then(r => { if (r.some(x => x.status === 'rejected')) toast.error('Some files could not be updated'); });
  };
  const downloadSelected = () => {
    const chosen = files.filter(f => selectedSlugs.has(f.slug || f.id));
    const folders = [...selectedFolders];
    if (chosen.length === 1 && !folders.length) return downloadDrop(chosen[0]);
    // Browsers block a page that starts several downloads, so a selection is one ZIP.
    void startZip({ slugs: chosen.map(f => f.slug || f.id), folders }).then(zip => {
      toast.info(`Downloading ${zip.files} ${zip.files === 1 ? 'file' : 'files'} as ${zip.name} · ${formatBytes(zip.bytes)}`, 5000);
      if (zip.locked) toast.error(`${zip.locked} encrypted ${zip.locked === 1 ? 'file isn’t' : 'files aren’t'} in the ZIP. Download ${zip.locked === 1 ? 'it' : 'them'} one by one.`);
    }, e => toast.error(e instanceof Error ? e.message : 'Could not start the download.'));
  };

  const restore = async (operations: string[]) => {
    if (!user?.id) return;
    const data = await trashRequest<{ restored: number }>('/restore', { operations });
    setUndo(current => current?.operation === operations[0] ? null : current);
    // A deleted folder's Undo brings its folders back too (server side, same ids).
    void tree.refresh().catch(() => {});
    toast.info(data.restored ? 'Restored from Trash' : 'No matching files in Trash');
    void fetchUserFiles(user.id);
  };

  const handleBulkDeleteRef = useRef<() => Promise<void>>(async () => {});
  const handleBulkDelete = async () => {
    setBulkDeleting(true);
    try {
      if (await moveToTrash(Array.from(selectedSlugs), true)) setSelectedSlugs(new Set());
    } finally { setBulkDeleting(false); }
  };
  const [searchInput, setSearchInput] = useState('');
  // Search filters on every keystroke; useDeferredValue keeps typing responsive while the grid
  // catches up. Only very large vaults (500+) also wait for a short pause in typing.
  const deferredSearch = useDeferredValue(searchInput);
  const [pausedSearch, setPausedSearch] = useState('');
  const bigVault = files.length >= 500;
  useEffect(() => {
    if (!bigVault) return;
    const id = setTimeout(() => setPausedSearch(searchInput), 150);
    return () => clearTimeout(id);
  }, [searchInput, bigVault]);
  const search = (bigVault ? pausedSearch : deferredSearch).trim().toLowerCase();
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const chooseSort = useCallback((k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(k); setSortDir(k === 'name' || k === 'type' ? 'asc' : 'desc'); }
  }, [sortKey]);
  // Phase 6: starred first (View menu switch), smart views / saved searches / tag (Views menu).
  const [starredOnTop, setStarredOnTop] = useStarredOnTop();
  const [smart, setSmart] = useState<SmartView | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const savedSearches = useSavedSearches();

  // Grid shortcuts (Drive): Esc clears the selection, Delete trashes it, Ctrl/Cmd+A selects all,
  // F2 renames the one selected file. Ignored while typing or when a dialog is open.
  const shortcutState = useRef({ selectMode, selectedSlugs, filteredFiles: [] as FileItem[] });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable], [role="dialog"], dialog[open]'))) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      const st = shortcutState.current;
      if (e.key === 'Escape' && st.selectMode) { e.preventDefault(); setSelectedSlugs(new Set()); setSelectedFolders(new Set()); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedSlugs.size) { e.preventDefault(); void handleBulkDeleteRef.current(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelectedSlugs(new Set(st.filteredFiles.map(f => f.slug || f.id))); }
      else if (e.key === 'F2' && st.selectedSlugs.size === 1) {
        const f = st.filteredFiles.find(x => (x.slug || x.id) === [...st.selectedSlugs][0]);
        if (f && !f.shared_with_me) { e.preventDefault(); setRenamingFile(f); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Ctrl+L / Cmd+L: type a folder path (not while typing in a field or with a dialog open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'l') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.isContentEditable)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      e.preventDefault();
      setPathEditing(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // `/` focuses the search input (unless user is already typing somewhere)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [minute, setTick] = useState(0);
  useEffect(() => {
    const hasExpiring = files.some((f) => f.expiry_at);
    if (!hasExpiring) return;
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, [files]);

  // On-mount: fetch once when the user signs in. fetchRef is used so a new
  // function reference on re-render doesn't retrigger this effect.
  useEffect(() => {
    // App already loads the list; only refetch here when it is old (failures show the Retry card).
    if (user?.id) void (fetchIfStale ?? fetchRef.current)(user.id).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const WEEK = 7 * 86_400_000;
  // Memoized: the grid and its tiles only redo work when the list itself changes.
  // A typed search (and, at the top level, a filter chip) looks through every folder; otherwise only
  // the drops directly in the folder being viewed.
  const searchAll = !!searchInput.trim() || (!activeFolder && filter !== 'all') || ((!!smart || !!tagFilter) && !activeFolder);
  // Search and views reach into every folder: locked ones stay out of them.
  const findable = useMemo(() => withoutLocked(files, tree.byId, vault.status), [files, tree.byId, vault.status]);
  const leftOut = searchAll && filter !== 'shared' && findable.length < files.length;
  const scoped = useMemo(() => filter === 'shared' ? (sharedFiles ?? []) : searchAll ? findable : files.filter((f) => (f.folder_id ?? null) === activeFolder),
    [filter, sharedFiles, activeFolder, files, findable, searchAll]);
  const childFolders = useMemo(() => (encryptedHere && vault.status !== 'open' ? [] : [...tree.children(activeFolder)]
    .sort((a, b) => starredOnTop ? Number(!!b.starred) - Number(!!a.starred) : 0)), [tree, activeFolder, starredOnTop, encryptedHere, vault.status]);
  const liveFiles = useMemo(() => files.filter(isLive),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [files, minute]);
  const viewFiles = useMemo(() => withoutLocked(liveFiles, tree.byId, vault.status), [liveFiles, tree.byId, vault.status]);
  const dupes = useMemo(() => duplicateKeys(viewFiles), [viewFiles]);
  const smartCounts = useMemo(() => Object.fromEntries(SMART_VIEWS.map((v) => [v.id, viewFiles.filter((f) => smartMatch(v.id, f, dupes)).length])) as Record<SmartView, number>, [viewFiles, dupes]);
  const topTags = useMemo(() => {
    const n = new Map<string, number>();
    for (const f of viewFiles) for (const t of f.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t);
  }, [viewFiles]);
  const hereDrops = useMemo(() => liveFiles.filter((f) => (f.folder_id ?? null) === activeFolder).length, [liveFiles, activeFolder]);
  /** Everything inside, however deep: the number the Dashboard, Account and folder cards show. */
  const insideDrops = useMemo(() => {
    if (!activeFolder) return liveFiles.length;
    const ids = tree.descendants(activeFolder);
    return liveFiles.filter((f) => f.folder_id && ids.has(f.folder_id)).length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveFiles, activeFolder, tree.folders]);
  const activeNode = activeFolder ? tree.byId.get(activeFolder) : undefined, sharedLinks = activeNode?.links ?? 0, sharedText = `${sharedLinks} ${sharedLinks === 1 ? 'link' : 'links'}`;
  const insideText = insideDrops ? countLabel(0, insideDrops) : countLabel(childFolders.length, 0);
  const whereText = childFolders.length
    ? `${hereDrops} here, ${insideDrops - hereDrops} in ${countLabel(childFolders.length, 0)}.`
    : activeFolder ? 'Files in this folder.' : 'Everything you uploaded, in one place.';
  const expiringSoon = useMemo(() => scoped.filter((f) => f.expiry_at && new Date(f.expiry_at).getTime() - Date.now() < WEEK && new Date(f.expiry_at).getTime() > Date.now()).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoped, minute]);
  const filteredFiles = useMemo(() => {
    const getSortValue = (f: FileItem, key: SortKey): string | number => {
      if (key === 'name') return (f.name || '').toLowerCase();
      if (key === 'size') return f.size || 0;
      if (key === 'type') {
        if (f.type === 'note') return 'note';
        return (f.name || '').split('.').pop()?.toLowerCase() || '';
      }
      return new Date(f.created_at || f.uploadedAt || 0).getTime();
    };
    return scoped.filter(file => {
      if (filter === 'images' && tileKind(file) !== 'image') return false;
      if (filter === 'videos' && tileKind(file) !== 'video') return false;
      if (filter === 'documents' && tileKind(file) !== 'doc' && !/\.json$/i.test(file.name || '')) return false;
      if (filter === 'archives' && tileKind(file) !== 'archive') return false;
      if (filter === 'notes' && file.type !== 'note') return false;
      if (filter === 'starred' && !file.starred) return false;
      if (filter === 'expiring' && !(file.expiry_at && new Date(file.expiry_at).getTime() - Date.now() < WEEK)) return false;
      if (smart && !smartMatch(smart, file, dupes)) return false;
      if (tagFilter && !(file.tags ?? []).some((t) => t.toLowerCase() === tagFilter.toLowerCase())) return false;
      if (search && ![file.name, file.folder_id ? tree.byId.get(file.folder_id)?.name : '', ...(file.tags ?? [])].some((value) => value?.toLowerCase().includes(search))) return false;
      if (file.expiry_at && new Date(file.expiry_at).getTime() <= Date.now()) return false;
      return true;
    })
    .sort((a, b) => {
      const va = getSortValue(a, sortKey);
      const vb = getSortValue(b, sortKey);
      if (starredOnTop && !!a.starred !== !!b.starred) return a.starred ? -1 : 1;
      // Duplicates view keeps each set of copies together (then the chosen sort inside).
      if (smart === 'duplicates' && a.sha256 !== b.sha256) return `${a.sha256}`.localeCompare(`${b.sha256}`);
      let cmp = 0;
      if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
      else cmp = String(va).localeCompare(String(vb));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, filter, search, sortKey, sortDir, minute, tree, starredOnTop, smart, tagFilter, dupes]);
  const clearViews = () => { setSmart(null); setTagFilter(null); setSavedId(null); };
  const clearSaved = () => { setSearchInput(''); setFilter('all'); clearViews(); };
  const pickView = (p: ViewsPick) => {
    if ('smart' in p) {
      clearViews(); setSmart(p.smart);
      if (p.smart === 'large') { setSortKey('size'); setSortDir('desc'); }
    } else if ('tag' in p) { clearViews(); setTagFilter(p.tag); }
    else {
      const q = p.saved.query;
      clearViews();
      setSavedId(p.saved.id);
      setSearchInput(q.q ?? '');
      setFilter((q.kind as typeof filter) ?? 'all');
      if (q.sort && SORT_KEYS.includes(q.sort as SortKey)) { setSortKey(q.sort as SortKey); setSortDir(q.sort === 'name' || q.sort === 'type' ? 'asc' : 'desc'); }
      if (q.smart) setSmart(q.smart);
      if (q.tags?.[0]) setTagFilter(q.tags[0]);
      const folder = q.folder_id && tree.byId.has(q.folder_id) ? q.folder_id : null;
      if (folder !== activeFolder) onOpenFolder(folder);
    }
  };
  const currentQuery: SavedQuery = {
    ...(searchInput.trim() && { q: searchInput.trim() }), ...(filter !== 'all' && { kind: filter }),
    ...(tagFilter && { tags: [tagFilter] }), ...(activeFolder && { folder_id: activeFolder }),
    ...(sortKey !== 'date' && { sort: sortKey }), ...(smart && { smart }),
  };
  // A saved search is "on" only while the page still shows what it keeps (sorting changes nothing in it).
  const saved = savedSearches.find((s) => s.id === savedId);
  const savedActive = saved && (saved.query.q ?? '').trim() === (currentQuery.q ?? '') && (saved.query.kind ?? 'all') === filter
    && saved.query.smart === currentQuery.smart && saved.query.tags?.[0] === currentQuery.tags?.[0]
    && (saved.query.folder_id && tree.byId.has(saved.query.folder_id) ? saved.query.folder_id : null) === activeFolder ? saved : null;
  // Deleted while it is on: its filters go with it.
  const wasOn = useRef(false);
  useEffect(() => {
    if (savedId && !saved) { if (wasOn.current) clearSaved(); else setSavedId(null); }
    wasOn.current = !!savedActive;
  });
  const describeQuery = [
    currentQuery.q && `“${currentQuery.q}”`, currentQuery.kind && currentQuery.kind[0].toUpperCase() + currentQuery.kind.slice(1),
    currentQuery.smart && SMART_VIEWS.find((v) => v.id === currentQuery.smart)?.label, currentQuery.tags?.[0] && `#${currentQuery.tags[0]}`,
    activeFolder && `${tree.byId.get(activeFolder)?.name ?? 'Folder'} and inside`, currentQuery.sort && `Sorted by ${sortLabels[sortKey]}`,
  ].filter(Boolean) as string[];
  const activeView = savedActive ? { label: savedActive.name, count: filteredFiles.length, saved: true }
    : smart ? { label: SMART_VIEWS.find((v) => v.id === smart)!.label, count: filteredFiles.length }
    : tagFilter ? { label: `#${tagFilter}`, count: filteredFiles.length } : null;
  shortcutState.current = { selectMode, selectedSlugs, filteredFiles };
  handleBulkDeleteRef.current = handleBulkDelete;

  // Phones: long-press a card to start selecting (like Drive). The click that follows is swallowed.
  const longPress = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const swallowLongPressClick = () => {
    const lp = longPress.current;
    if (lp?.fired) { longPress.current = null; return true; }
    return false;
  };


  // Quick preview is separate from opening a file.
  const [peek, setPeek] = useState<FileItem | null>(null);
  const [peekFolder, setPeekFolder] = useState<string | null>(null);
  /** Quick Look into an encrypted folder asks for the passphrase first. */
  const lookInto = async (id: string) => {
    if (tree.byId.get(id)?.encrypted && getVault().status !== 'open' && !await requireVault().catch(() => false)) return;
    setPeek(null); setPeekFolder(id);
  };
  // Locked: whatever was picked or opened from encrypted files is let go of.
  useEffect(() => {
    if (vault.status !== 'locked') return;
    const secret = new Set(files.filter(isEncrypted).map((f) => f.slug || f.id));
    const free = <T extends FileItem | null>(f: T) => (f && isEncrypted(f) ? null : f);
    setSelectedSlugs((prev) => ([...prev].some((s) => secret.has(s)) ? new Set([...prev].filter((s) => !secret.has(s))) : prev));
    setPeek(free); setRenamingFile(free);
    setPeekFolder((id) => (id && tree.byId.get(id)?.encrypted ? null : id));
    setMoving((m) => (m?.slugs.some((s) => secret.has(s)) ? null : m));
    setUndo((u) => (u ? { ...u, detail: undefined } : u)); setDiscard(null); // these two name a file
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault.status]);
  // Windows-style new folder: /library?new=1 (from the sidebar, Dashboard…) or the New folder button.
  const [draftFolder, setDraftFolder] = useState(() => new URLSearchParams(window.location.search).get('new') === '1');
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('new') !== '1') return;
    setDraftFolder(true);
    const url = new URL(window.location.href); url.searchParams.delete('new');
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      // Quick Look open: Escape or Space closes it (like macOS), unless typing in a field.
      if (peekFolder && target instanceof HTMLElement && !target.closest('input, textarea, select, [contenteditable]') &&
        (event.key === 'Escape' || event.code === 'Space' || event.key === ' ')) { event.preventDefault(); setPeekFolder(null); return; }
      if (peek && target instanceof HTMLElement && !target.closest('input, textarea, select, [contenteditable]') &&
        (event.key === 'Escape' || ((event.code === 'Space' || event.key === ' ') && !target.closest('.flip-card')))) {
        event.preventDefault(); setPeek(null); return;
      }
      if (event.defaultPrevented || !(target instanceof HTMLElement) ||
        target.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"]')) return;
      if (event.key === 'Escape' && peek) { setPeek(null); return; }
      if (target.closest('.flip-card') || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat ||
        (event.code !== 'Space' && event.key !== ' ' && event.key !== 'Spacebar')) return;
      const folderTile = target.closest<HTMLElement>('[data-folder-peek]') ?? document.querySelector<HTMLElement>('[data-folder-peek]:hover');
      if (folderTile && !target.closest('[data-tile-menu]')) { event.preventDefault(); void lookInto(folderTile.dataset.folderPeek!); return; }
      const control = target.closest('button, a, [role="button"], [role="checkbox"]');
      if (!event.altKey && control && !control.matches('[data-drop-handle]')) return;
      const tile = target.closest<HTMLElement>('[data-drop-slug]') ??
        document.querySelector<HTMLElement>('[data-drop-slug]:hover');
      const slug = tile?.dataset.dropSlug ?? (selectedSlugs.size === 1 ? [...selectedSlugs][0] : undefined);
      const file = filteredFiles.find(file => (file.slug || file.id) === slug);
      if (!file) return;
      event.preventDefault();
      setPeek(current => (current?.slug || current?.id) === slug ? null : file);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [filteredFiles, peek, selectedSlugs]);
  useEffect(() => {
    if (peek && activeFolder && !searchAll && (files.find(f => (f.slug || f.id) === (peek.slug || peek.id))?.folder_id ?? null) !== activeFolder) setPeek(null);
    else if (peek && !files.some((f) => (f.slug || f.id) === (peek.slug || peek.id))) setPeek(null);
    else if (peek) setPeek(files.find((f) => (f.slug || f.id) === (peek.slug || peek.id)) || null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, activeFolder]);
  const copyDropLink = async (f: FileItem) => {
    const r = await shareOrCopy({ title: f.name || 'VoidBox file', text: 'Shared via VoidBox', url: `${window.location.origin}/file/${f.slug || f.id}` });
    if (r === 'copied') toast.success('Link copied'); else if (r === 'failed') toast.error('Could not copy the link');
  };
  const downloadDrop = (f: FileItem) => startDownload({ name: f.name || 'File', size: f.size, slug: f.slug || f.id });

  const handleFileView = (file: FileItem) => {
    onFileSelect(file);
  };

  // Trash is restorable, so it happens at once with an Undo toast (like Drive). Permanent delete
  // (inside Trash) still asks first.
  const handleDelete = async (file: FileItem) => {
    await moveToTrash([file.slug || file.id], true);
  };

  const tileActions = useStableActions<TileActions>({
    click: (file, e) => {
      if (swallowLongPressClick()) return;
      if (selectMode || e.ctrlKey || e.metaKey || e.shiftKey) { toggleSelected(file.slug || file.id); return; }
      handleFileView(file);
    },
    star: (file) => { void onUpdateFile?.(file.slug || file.id, { starred: !file.starred }).catch(error => toast.error(error.message)); },
    toggleMenu,
    closeMenu: () => setActionMenu(null),
    peek: setPeek,
    open: handleFileView,
    share: (file) => openShareDialog({ slug: file.slug || file.id, name: file.name, storage_mode: file.storage_mode }),
    copyLink: (file) => { void copyDropLink(file); },
    download: downloadDrop,
    rename: setRenamingFile,
    move: (slug) => setMovingSlugs([slug]),
    toggleSelected,
    trash: (file) => { void handleDelete(file); },
    aspect: rememberAspect,
    pointerDown: (slug, e) => {
      if (e.pointerType !== 'touch') return;
      const lp = { timer: 0, x: e.clientX, y: e.clientY, fired: false };
      lp.timer = window.setTimeout(() => { lp.fired = true; toggleSelected(slug); navigator.vibrate?.(12); }, 480);
      longPress.current = lp;
    },
    pointerMove: (e) => {
      const lp = longPress.current;
      if (lp && !lp.fired && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) { window.clearTimeout(lp.timer); longPress.current = null; }
    },
    pointerUp: () => { const lp = longPress.current; if (lp && !lp.fired) { window.clearTimeout(lp.timer); longPress.current = null; } },
    pointerCancel: () => { const lp = longPress.current; if (lp) window.clearTimeout(lp.timer); longPress.current = null; },
    contextMenu: (e) => { if (longPress.current) e.preventDefault(); },
  });
  const listActions = useStableActions({
    star: (f: FileItem) => { void onUpdateFile?.(f.slug || f.id, { starred: !f.starred }).catch((e) => toast.error(e.message)); },
    move: (f: FileItem) => setMovingSlugs([f.slug || f.id]),
    rename: (f: FileItem) => setRenamingFile(f),
  });
  // First screen at once, the rest as the user scrolls toward it. Restarts on another filter/view/sort.
  const batches = useRenderBatches(filteredFiles.length, `${filter}|${view}|${activeFolder}|${sortKey}|${sortDir}`);
  const shownFiles = useMemo(() => filteredFiles.slice(0, batches.count), [filteredFiles, batches.count]);
  const peekSlug = peek ? peek.slug || peek.id : undefined;
  const tilt = !isTouch && !reducedMotion;
  const renderTile = (file: FileItem) => {
    const slug = file.slug || file.id;
    const aspect = tileAspects[slug];
    return <DropTile key={slug} file={file} isSelected={selectedSlugs.has(slug)} isPeek={peekSlug === slug} selectMode={selectMode}
      menuAnchor={actionMenu?.key === slug ? actionMenu.anchor : null} tilt={tilt} lift={!reducedMotion}
      aspect={aspect ? clampAspect(aspect) : undefined} canUpdate={!!onUpdateFile} minute={minute} actions={tileActions} />;
  };

  // Quick Look: centered dialog over a blurred page; the grid never changes shape.
  const quickPreview = createPortal(
    <AnimatePresence>
      {peekFolder && !peek && (
        <motion.div
          key="quick-look-folder"
          role="dialog" aria-modal="true" aria-label={`Quick Look: folder ${tree.byId.get(peekFolder)?.name ?? ''}`}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/45 backdrop-blur-[10px]"
          onClick={() => setPeekFolder(null)}
        >
          <FolderPeek name={tree.byId.get(peekFolder)?.name ?? 'Folder'} files={files.filter((f) => f.folder_id === peekFolder)}
            onClose={() => setPeekFolder(null)}
            onOpenFolder={() => { const n = peekFolder; setPeekFolder(null); onOpenFolder?.(n); }}
            onPeekFile={(f) => { setPeekFolder(null); setPeek(f); }} />
        </motion.div>
      )}
      {peek && (
        <motion.div
          key="quick-look"
          role="dialog" aria-modal="true" aria-label={`Quick Look: ${peek.name}`}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/45 backdrop-blur-[10px]"
          onClick={() => setPeek(null)}
        >
          <DropPeek
            key={peek.slug || peek.id}
            file={peek}
            onClose={() => setPeek(null)}
            onOpen={handleFileView}
            onDownload={downloadDrop}
            onCopyLink={copyDropLink}
            onStar={(f) => onUpdateFile?.(f.slug || f.id, { starred: !f.starred }).catch((e) => toast.error(e.message))}
            onTags={onUpdateFile ? (f, tags) => onUpdateFile(f.slug || f.id, { tags }).catch((e) => toast.error(e.message)) : undefined}
          />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="min-h-screen px-5 md:px-12 pt-6 md:pt-9 bg-white dark:bg-black"
    >
      {renamingFile && createPortal(
        <NewFolderDialog open initialName={renamingFile.name} title="Rename" submitLabel="Rename" selectBaseName
          onClose={() => setRenamingFile(null)} onCreate={name => renameFile(renamingFile, name)} />, document.body)}
      {lookFolder && tree.byId.get(lookFolder) && <FolderLookDialog folder={tree.byId.get(lookFolder)!} onClose={() => setLookFolder(null)} />}
      {createPortal(<MoveDialog open={!!moving} {...moveDialogText()} onClose={() => setMoving(null)}
          onMove={async target => { await moveItems(moving?.slugs ?? [], moving?.folders ?? [], target); clearSelection(); }} />, document.body)}
      {importOpen && <Suspense fallback={null}><TelegramImportDialog folder={activeFolder ? { id: activeFolder, name: folderName(activeFolder) } : null} onClose={() => setImportOpen(false)} /></Suspense>}
      {(dragCount > 0 || discard) && createPortal(
        <div className="vb-drop-dock" aria-label="Drop destinations">
          {dragCount > 0 && <div className="vb-drop-folders">
            {activeFolder && <div data-drop-folder="" data-drop-label="My Drops">My Drops</div>}
            {tree.children(null).filter(f => f.id !== activeFolder).map(f => <div key={f.id} data-drop-folder={f.id} data-drop-label={f.name}><FolderOpen size={15} />{f.name}</div>)}
          </div>}
          {dragCount > 0 && <div data-drop-trash="" className="vb-drop-bin"><Trash2 size={18} /> Drop into Trash</div>}
          {discard && <div className="vb-shredder-stage" aria-hidden="true">
            <Shredder key={discard.id} items={[discard]} feedOnMount width={300} height={210} fallHeight={112} feedSpeed={105} stripWidth={12} slitHeight={7} slitColor="#09080b" className="vb-library-shredder"
              renderItem={item => <div className="flex items-center gap-2.5 truncate rounded-xl border border-white/15 bg-[#1b1b20] px-4 py-3 text-sm font-medium text-[#f4f4f5] shadow-[inset_0_1px_0_rgba(255,255,255,.12)]"><Trash2 size={14} className="shrink-0 opacity-60" /><span className="truncate">{item.name}</span></div>}
              onFeedComplete={() => setDiscard(current => current?.id === discard.id ? null : current)} />
          </div>}
        </div>, document.body)}
      {undo && <aside className="vb-glass fixed bottom-24 lg:bottom-6 right-6 z-[100001] flex items-center gap-3 rounded-full py-2 pl-4 pr-2 text-sm text-black dark:text-white">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-black/[0.07] dark:bg-white/[0.12]" aria-hidden="true"><Trash2 size={14} /></span>
        <span role="status" className="min-w-0 max-w-[60vw] sm:max-w-[320px]"><span className="block font-medium leading-snug">Moved to Trash</span>
          <span className="block truncate text-[12.5px] text-black/60 dark:text-white/60">{undo.detail ?? `${undo.count} ${undo.count === 1 ? 'file' : 'files'}`} · 30 days to restore</span></span>
        <FuseButton key={undo.operation} startArmed size="sm" fuseColor="#cfc9ff" undoWindow={Math.max(1, undo.expiresAt - Date.now())} pauseOnHover={false}
          onUndo={() => void restore(undo.operations ?? [undo.operation]).catch(error => { toast.error(error.message); setUndo(null); })}
          onFuseEnd={() => setUndo(current => current?.operation === undo.operation ? null : current)} />
      </aside>}
      {(pullDistance > 0 || refreshing) && (
        <div
          className="lg:hidden fixed left-0 right-0 flex items-center justify-center pointer-events-none z-20"
          style={{
            top: '4rem',
            transform: `translateY(${refreshing ? 16 : Math.min(pullDistance * 0.6, 64)}px)`,
            opacity: refreshing ? 1 : Math.min(1, pullDistance / PULL_THRESHOLD),
            transition: refreshing ? 'opacity 0.2s' : 'none',
          }}
        >
          <div className="w-10 h-10 rounded-full bg-white dark:bg-[#000000] border border-neutral-200 dark:border-white/10 flex items-center justify-center shadow-lg">
            <RefreshCw
              size={16}
              className={`text-neutral-700 dark:text-neutral-300 ${refreshing ? 'animate-spin' : ''}`}
              style={refreshing ? undefined : { transform: `rotate(${pullDistance * 3}deg)` }}
            />
          </div>
        </div>
      )}
      <div className="max-w-[1180px] mx-auto">
        <header className="flex flex-wrap items-end gap-3 sm:gap-3.5 mb-3 sm:mb-5">
          <div className="flex flex-col gap-1 sm:gap-2 flex-[1_1_380px] min-w-0">
            {pathEditing ? (
              <FolderPathBar currentId={activeFolder} onCancel={() => setPathEditing(false)}
                onGo={(id) => { setPathEditing(false); onOpenFolder(id); }} />
            ) : (
              <div className={activeFolder ? 'max-sm:hidden' : ''}>
                <FolderBreadcrumb currentId={activeFolder} onOpen={onOpenFolder} onHome={() => onPageChange('home')}
                  onEditPath={() => setPathEditing(true)} dragOver={drag.over} dragging={dragCount > 0} />
              </div>
            )}
            {activeFolder && !pathEditing && <MobileFolderHeader currentId={activeFolder} onOpen={onOpenFolder}
              onEditPath={() => setPathEditing(true)} countText={insideText} shared={sharedLinks > 0 && activeNode && <button type="button" className="vb-hit-y ml-[7px] inline-flex shrink-0 items-center gap-[5px]" aria-label={`Shared with ${sharedText}. Open sharing`} onClick={() => openSetShare({ folder: activeNode })}><LinkIcon size={13} />Shared</button>} />}
            <div className={`flex min-w-0 items-center gap-3.5 ${activeFolder ? 'max-sm:hidden' : ''}`}>
              <h1 title={activeFolder ? folderName(activeFolder) : undefined} className="min-w-0 font-serif font-normal text-[36px] sm:text-[44px] md:text-[56px] leading-none truncate pb-[0.25em] -mb-[0.25em] tracking-[-0.025em] text-black dark:text-white">{activeFolder ? folderName(activeFolder) : 'My Drops'}</h1>
              {(filesFetched && !(filesError && files.length === 0)) || filter === 'shared'
                ? <span className="shrink-0 whitespace-nowrap text-[13px] px-[11px] py-1 rounded-full border border-black/15 dark:border-white/14 tabular">
                    {searchAll || filter === 'shared' ? `${filteredFiles.length} ${filteredFiles.length === 1 ? 'drop' : 'drops'}` : insideText}
                  </span>
                : <span className="h-[26px] w-16 rounded-full bg-black/[0.05] dark:bg-white/[0.06] animate-pulse" aria-hidden="true" />}
              {activeNode && sharedLinks > 0 && <button type="button" onClick={() => openSetShare({ folder: activeNode })} title="Open this folder’s sharing"
                className="vb-hit-y -ml-1.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-black/15 px-[11px] py-1 text-[13px] hover:bg-black/[0.05] dark:border-white/14 dark:hover:bg-white/[0.07]"><LinkIcon size={13} />Shared · {sharedText}</button>}
            </div>
            <p className="hidden sm:block text-[15px] text-black/52 dark:text-white/52">
              {whereText}{expiringSoon > 0 && ` ${expiringSoon} will be deleted within a week.`}
            </p>
          </div>
          <div className="flex w-full sm:w-auto items-center gap-2">
          <label className="h-[46px] flex-1 min-w-0 sm:flex-none sm:w-[320px] rounded-full flex items-center gap-2.5 pl-[18px] pr-2 border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] text-black/45 dark:text-white/45">
            <Search size={17} />
            <input ref={searchInputRef} type="text" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} aria-label="Search drops" placeholder="Search drops"
              className="flex-1 min-w-0 bg-transparent border-0 text-[14px] text-black dark:text-white placeholder-black/45 dark:placeholder-white/45" />
            {searchInput ? (
              <IconAction type="button" onClick={() => setSearchInput('')} aria-label="Clear search" className="vb-hit w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"><X size={14} /></IconAction>
            ) : (
              <kbd className="text-[11px] font-sans border border-black/14 dark:border-white/14 rounded-md px-1.5 mr-1">/</kbd>
            )}
          </label>
          {user && (
            <IconAction type="button" data-drop-trash="" onClick={() => onPageChange('trash')} aria-label="Open Trash"
              className="h-[46px] w-[46px] rounded-full flex items-center justify-center border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] text-black/70 dark:text-white/75 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07]">
              <Trash2 size={18} />
            </IconAction>
          )}
          {/* One "New" in the same place on every size (Drive): upload, note or folder. */}
          <PrimaryAction type="button" className="vb-new-btn" aria-haspopup="menu" aria-expanded={!!newMenu} onClick={(e: React.MouseEvent<HTMLButtonElement>) => setNewMenu(newMenu ? null : e.currentTarget)}>
            <span className="flex items-center gap-1.5"><Plus size={16} />New</span>
          </PrimaryAction>
          {newMenu && <DropActionsPopup anchor={newMenu} close={() => setNewMenu(null)}>
            {([
              ['Upload files', Upload, () => onPageChange('upload')],
              ['Upload folder', FolderUp, uploadFolderHere],
              ['New note', FileText, () => onPageChange('text')],
              ['New folder', FolderPlus, () => setDraftFolder(true)],
              ...(encryptedHere ? [] : [['Encrypted folder', Lock, () => void newEncryptedFolder()]]),
              ...(user?.telegram_linked && !encryptedHere ? [['From Telegram', Send, () => setImportOpen(true)]] : []),
            ] as [string, React.ComponentType<{ size: number }>, () => void][]).map(([label, Glyph, run]) => (
              <button key={label} role="menuitem" type="button" className={dropActionClass + ' whitespace-nowrap'} onClick={() => { setNewMenu(null); run(); }}>
                <span className="shrink-0"><Glyph size={15} /></span>{label}
                {(label === 'Upload folder' || label === 'Encrypted folder') && <span className="ml-auto rounded-full bg-[#5d52c4]/[0.12] px-[7px] py-px text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#5d52c4] dark:bg-[#cfc9ff]/[0.14] dark:text-[#cfc9ff]">New</span>}
              </button>
            ))}
          </DropActionsPopup>}
          </div>
        </header>

        {encryptedHere && vault.status === 'open' && (
          <p className="mb-4 flex items-center gap-2 text-[13.5px] text-black/60 dark:text-white/60">
            <ShieldCheck size={16} className="shrink-0 text-[#5d52c4] dark:text-[#cfc9ff]" />Encrypted folder, unlocked
            <button type="button" className="ml-1 h-8 rounded-[10px] border border-black/15 px-3 text-[12.5px] font-medium text-black hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white dark:hover:bg-white/[0.06]" onClick={() => void engine().then(e => e.lock())}>Lock now</button>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 mb-4 sm:mb-5">
          {/* Phones: one row of chips that scrolls sideways, so files start near the top. */}
          <div className="flex w-full lg:w-auto gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mx-5 px-5 md:mx-0 md:px-0 lg:flex-wrap lg:overflow-visible">
          {([
            { id: 'all', label: 'All' }, { id: 'images', label: 'Images' }, { id: 'videos', label: 'Videos' },
            { id: 'documents', label: 'Documents' }, { id: 'archives', label: 'Archives' }, { id: 'notes', label: 'Notes' },
            { id: 'starred', label: 'Starred' }, { id: 'shared', label: 'Shared with me' }, { id: 'expiring', label: 'Expiring' },
          ] as const).map((tab) => (
            <button key={tab.id} type="button" aria-pressed={filter === tab.id} onClick={() => setFilter(tab.id)}
              className={`h-10 shrink-0 px-[15px] rounded-full border text-[13.5px] whitespace-nowrap transition-colors ${filter === tab.id
                ? 'border-[#cfc9ff]/50 bg-gradient-to-b from-[#cfc9ff]/[0.22] to-[#cfc9ff]/[0.06] text-black dark:text-white'
                : 'border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] text-black/75 dark:text-white/75 hover:text-black dark:hover:text-white'}`}>
              {tab.label}
            </button>
          ))}
          <span aria-hidden="true" className="mx-0.5 hidden h-[22px] w-px shrink-0 self-center bg-black/10 dark:bg-white/10 lg:block" />
          <ViewsMenu counts={smartCounts} saved={savedSearches} tags={topTags} activeLabel={activeView}
            onPick={pickView} onClear={savedActive ? clearSaved : clearViews}
            currentQuery={currentQuery} describe={describeQuery} />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <SortMenu sortKey={sortKey} sortDir={sortDir} onChoose={chooseSort} />
            <ViewMenu value={view} onChange={setView} starredOnTop={{ on: starredOnTop, set: setStarredOnTop }} />
          </div>
        </div>

        <AnimatePresence>
          {selectMode && (
            <motion.div role="toolbar" aria-label="Selected files"
              initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.15 }}
              // Floats over the page (Drive-style): selecting never shifts the grid, and on phones it
              // covers the app bar instead of the first row of files.
              className="vb-drop-surface fixed left-2 right-2 top-2 lg:left-1/2 lg:right-auto lg:-translate-x-1/2 lg:top-4 z-[45] flex items-center gap-0.5 rounded-2xl p-1 text-[13px] shadow-[0_16px_40px_-12px_rgba(0,0,0,.6)]">
              <button type="button" onClick={clearSelection} aria-label="Clear selection (Esc)" title="Clear selection (Esc)"
                className="grid size-10 shrink-0 place-items-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10"><X size={17} /></button>
              <span role="status" className="px-1.5 font-semibold tabular-nums whitespace-nowrap">{selectedSlugs.size + selectedFolders.size} selected</span>
              <span className="flex-1 min-w-2" />
              {(() => {
                const one = selectedSlugs.size === 1 && selectedFolders.size === 0 ? files.find(f => (f.slug || f.id) === [...selectedSlugs][0]) : undefined;
                const btn = 'flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40';
                const label = 'hidden md:inline';
                const folderOne = selectedSlugs.size === 0 && selectedFolders.size === 1 ? tree.byId.get([...selectedFolders][0]) : undefined;
                const several = selectedFolders.size === 0 && selectedSlugs.size > 1 ? files.filter(f => selectedSlugs.has(f.slug || f.id) && !f.shared_with_me && !isEncrypted(f)) : [];
                const share = one && !one.shared_with_me ? () => openShareDialog({ slug: one.slug || one.id, name: one.name, storage_mode: one.storage_mode })
                  : folderOne && !folderOne.encrypted ? () => openSetShare({ folder: folderOne })
                  : several.length ? () => openSetShare({ files: several.map(f => ({ slug: f.slug || f.id, name: f.name, size: f.size, mimetype: f.mimetype })), leftOut: selectedSlugs.size - several.length }) : undefined;
                return <>
                  {share && <button type="button" className={btn} onClick={share} aria-label="Share" title="Share"><UserPlus size={16} /><span className={label}>Share</span></button>}
                  {(selectedSlugs.size > 0 || selectedFolders.size > 1) && <button type="button" className={btn} onClick={downloadSelected} aria-label="Download" title="Download"><Download size={16} /><span className={label}>Download</span></button>}
                  {(selectedSlugs.size > 0 || selectedFolders.size > 0) && onUpdateFile && <button type="button" className={btn} onClick={() => unlockFirst(selectedFolders, () => setMoving({ slugs: [...selectedSlugs], folders: [...selectedFolders] }))} aria-label="Move to folder" title="Move to folder"><FolderOpen size={16} /><span className={label}>Move</span></button>}
                  {selectedSlugs.size > 0 && onUpdateFile && <button type="button" className={btn} onClick={starSelected} aria-label="Star" title="Star"><Star size={16} /><span className={label}>Star</span></button>}
                  {one && onUpdateFile && !one.shared_with_me && <button type="button" className={btn} onClick={() => setRenamingFile(one)} aria-label="Rename (F2)" title="Rename (F2)"><Pencil size={16} /><span className={label}>Rename</span></button>}
                  {selectedSlugs.size > 0 && <button type="button" disabled={bulkDeleting} className={`${btn} text-danger hover:!bg-red-500/15`} onClick={() => void handleBulkDelete()} aria-label="Move to Trash (Delete)" title="Move to Trash (Delete)"><Trash2 size={16} /><span className={label}>Trash</span></button>}
                  {selectedFolders.size === 1 && selectedSlugs.size === 0 && <button type="button" className={btn} onClick={() => downloadFolderZip([...selectedFolders][0])} aria-label="Download as ZIP" title="Download as ZIP"><Download size={16} /><span className={label}>Download</span></button>}
                  {selectedFolders.size > 0 && <button type="button" disabled={bulkDeleting} className={`${btn} text-danger hover:!bg-red-500/15`} onClick={() => void deleteFolders([...selectedFolders])} aria-label={`Delete ${selectedFolders.size} folders`}><Trash2 size={16} /><span className={label}>Delete folders</span></button>}
                  <button type="button" className={`${btn} hidden sm:flex`} onClick={() => selectAllVisible(filteredFiles)} title="Select all (Ctrl+A)">All</button>
                </>;
              })()}
            </motion.div>
          )}
        </AnimatePresence>

        {leftOut && (
          <p className="mb-4 flex flex-wrap items-center gap-2 text-[13.5px] text-black/60 dark:text-white/60">
            <Lock size={15} className="shrink-0" />Files in locked folders aren’t shown.
            <button type="button" className="h-8 rounded-[10px] border border-black/15 px-3 text-[12.5px] font-medium text-black hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white dark:hover:bg-white/[0.06]" onClick={() => void requireVault().catch(e => toast.error(e.message))}>Unlock</button>
          </p>
        )}
        <div className="flex gap-5 items-start">
        <div className="flex-1 min-w-0">
        {((!searchAll && filter === 'all' && childFolders.length > 0) || draftFolder) && (
          <section aria-labelledby="my-drops-folders" className="mb-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="my-drops-folders" className="font-serif text-2xl">Folders</h2>
              <button type="button" className="vb-glass-pill px-4 py-2 text-sm" onClick={() => setDraftFolder(true)}>New folder</button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-3 2xl:grid-cols-4">
              {draftFolder && (
                <div className="col-span-2 sm:col-span-1 flex min-h-[120px] sm:min-h-[174px] items-center gap-4 rounded-2xl border border-[#cfc9ff]/50 bg-black/[0.025] dark:bg-white/[0.025] px-5">
                  {draftEncrypted ? <Lock size={30} className="shrink-0 opacity-70" /> : <FolderOpen size={34} className="shrink-0 opacity-70" />}
                  <InlineFolderName className="flex-1 min-w-0" existing={childFolders.map(f => f.name)}
                    onCreate={async name => { try { await createFolder(name, activeFolder, 'error', draftEncrypted); } catch (e) { throw new Error(folderErrorMessage(e, name)); } }}
                    onDone={() => { setDraftFolder(false); setDraftEncrypted(false); }} />
                  {draftEncrypted && <p className="max-w-[150px] text-[12px] leading-[1.4] text-black/55 dark:text-white/55">Opens with the same passphrase as all your encrypted folders.</p>}
                </div>
              )}
              {childFolders.map(node => {
                const id = node.id;
                const name = node.name;
                const starred = stars.isStarred(id);
                const folderMenu = 'folder:' + id;
                const contents = files.filter(file => file.folder_id === id);
                const over = drag.over === id && dragCount > 0;
                const overOk = over && !!drag.items && dropVerdict(drag.items, id) === true;
                return (
                  <motion.div key={id} initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }} whileHover={reducedMotion ? undefined : { y: -2 }}
                    whileTap={reducedMotion ? undefined : { scale: 0.99 }} data-drop-folder={id} data-drop-label={name} data-drag-folder={id} data-drop-name={name} data-folder-peek={id}
                    className={`vb-folder-card relative isolate min-w-0 rounded-2xl ${menuFor === folderMenu ? 'z-40' : ''}`}
                    onMouseEnter={() => setPreviewFolder(id)} onMouseLeave={() => setPreviewFolder(null)}>
                    <CardPixels />
                    <CardLighting />
                    {starred && <StarBorder as="div" aria-hidden="true" className="vb-pin-border"
                      radius={16} color="#e2e2e2" trailColor="#8c8c8c" backgroundColor="transparent"
                      borderColor="var(--vb-pinned-edge)" glow={0.25} sparkle={false} />}
                    <div aria-hidden="true" {...{ inert: '' }} className={`vb-folder-art pointer-events-none absolute z-[3] flex items-center justify-center overflow-visible ${isPhone ? 'left-3 top-3 h-14 w-20' : 'inset-y-0 left-5 w-36'}`}>
                      <Folder size={isPhone ? 0.26 : 0.45} badge={node.icon && <FolderBadge icon={node.icon} size={isPhone ? 13 : 22} />} variant="matte" color={folderHex(node.color)} paperColor="#ece6f5" tilt={0} intro={false}
                        draggable={false} zoomOnClick={false} open={(overOk || (previewFolder === id && contents.length > 0)) && !reducedMotion}
                        items={contents.slice(0, 3).map(file => ({ title: node.encrypted && vault.status !== 'open' ? '' : file.name, image: file.thumbnail }))} />
                    </div>
                    {renamingFolder === id ? (
                      <div className="vb-folder-face flex min-h-[120px] sm:min-h-[174px] w-full flex-col justify-center gap-1 rounded-2xl border border-[#cfc9ff]/50 bg-black/[0.025] pl-3 pr-3 pt-[76px] sm:pl-40 sm:pr-4 sm:pt-8 dark:bg-white/[0.025]">
                        <InlineFolderName initial={name} label="Folder name" existing={tree.children(node.parent_id).filter(f => f.id !== id).map(f => f.name)}
                          onCreate={newName => commitFolderRename(id, newName)} onDone={() => setRenamingFolder(null)} />
                      </div>
                    ) : (
                    <button type="button" data-drop-handle="" aria-pressed={selectedFolders.has(id)} onClick={event => {
                      if (event.ctrlKey || event.metaKey || selectMode) toggleFolderSelected(id); else onOpenFolder(id);
                    }} onFocus={() => setPreviewFolder(id)} onBlur={() => setPreviewFolder(null)}
                      onKeyDown={event => { if (event.key === 'F2') { event.preventDefault(); unlockFirst([id], () => setRenamingFolder(id)); } else if (event.key === 'Delete') { event.preventDefault(); void deleteFolders([id]); } }}
                      className={`vb-folder-face flex min-h-[120px] sm:min-h-[174px] w-full flex-col justify-end sm:justify-center gap-0.5 sm:gap-1 rounded-2xl border bg-black/[0.025] pb-3 pl-3 pr-3 pt-[76px] sm:pb-0 sm:pl-40 sm:pr-4 sm:pt-8 text-left transition-colors hover:bg-black/[0.05] dark:bg-white/[0.025] dark:hover:bg-white/[0.06] ${selectedFolders.has(id) ? 'border-[#cfc9ff] ring-1 ring-[#cfc9ff]/40' : 'border-black/10 dark:border-white/10'}`}>
                      <strong title={name} className="max-w-full line-clamp-2 [overflow-wrap:anywhere] text-[13.5px] sm:text-sm font-medium leading-[1.35]">{name}</strong>
                      <span className="text-[11.5px] sm:text-xs text-neutral-600 dark:text-neutral-400">{node.encrypted && <><Lock size={12} aria-hidden="true" className="mr-1 inline-block align-[-1px]" />{vault.status === 'open' ? 'Unlocked' : 'Locked'} · </>}{folderCount(tree.folders, node)}</span>
                      {overOk && <span className="mt-1 hidden items-center gap-1.5 text-[12px] font-medium text-[#5d52c4] dark:text-[#cfc9ff] sm:flex"><FolderMove size={14} />Move {dragCount === 1 ? '1 item' : `${dragCount} items`} into {name}</span>}
                    </button>
                    )}
                    <div className="absolute right-1.5 top-1.5 sm:right-2 sm:top-2 z-[4] flex gap-1" data-tile-menu>
                      {selectMode && <button type="button" aria-label={`Select folder ${name}`} aria-pressed={selectedFolders.has(id)}
                        onClick={() => toggleFolderSelected(id)} className={`grid size-8 place-items-center rounded-lg border ${selectedFolders.has(id) ? 'bg-[#cfc9ff] text-black border-transparent' : 'border-black/20 dark:border-white/20'}`}>
                        {selectedFolders.has(id) && <Check size={15} />}
                      </button>}
                      <button type="button" aria-label={starred ? `Unstar folder ${name}` : `Star folder ${name}`} aria-pressed={starred}
                        className="hidden sm:grid size-10 place-items-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                        onClick={() => stars.toggle(id)}>
                        <Star size={16} className={starred ? 'fill-current text-[#a198d5] dark:text-[#e2deff]' : ''} />
                      </button>
                      <button type="button" aria-label={`More actions for folder ${name}`} aria-haspopup="menu" aria-expanded={menuFor === folderMenu}
                        className="grid size-10 place-items-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                        onClick={event => toggleMenu(folderMenu, event.currentTarget)}><MoreHorizontal size={17} /></button>
                      {actionMenu?.key === folderMenu && <DropActionsPopup anchor={actionMenu.anchor} close={() => setActionMenu(null)}>
                        {folderMenuItems(node).map(([label, Glyph, run, kbd, danger]) => (
                          <React.Fragment key={label}>
                            {danger && <div className="mx-1 my-1 h-px bg-black/[0.07] dark:bg-white/[0.08]" />}
                            <button role="menuitem" type="button" className={dropActionClass + (danger ? ' !text-danger' : '')}
                              onClick={() => { setActionMenu(null); run(); }}><Glyph size={15} />{label}
                              {kbd && <kbd aria-hidden="true" className="ml-auto font-sans text-[11px] opacity-55">{kbd}</kbd>}</button>
                          </React.Fragment>
                        ))}
                      </DropActionsPopup>}
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </section>
        )}

        {/* No AnimatePresence mode="wait" here: waiting for the old state's exit animation made every
            filter and grid/list switch take ~0.4 s. The new state swaps in at once and fades in. */}
        <>
          {filter === 'shared' && emailStep === 'done' && sharedFiles && !sharedFailed && (
            <p role="status" className="mb-3.5 flex items-center gap-2 text-[14px]"><Check size={16} className="shrink-0 text-[#5d52c4] dark:text-[#cfc9ff]" />
              Email confirmed.{sharedFiles.length > 0 && ` ${sharedFiles.length} ${sharedFiles.length === 1 ? 'drop was' : 'drops were'} waiting for you.`}</p>
          )}
          {filesError && files.length === 0 && filter !== 'shared' ? (
            <motion.div key="load-error" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="mx-auto mt-10 max-w-md rounded-[22px] border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-7 text-center">
              <RefreshCw size={22} className="mx-auto mb-3 opacity-60" />
              <h2 className="font-serif text-[26px] leading-tight mb-1.5">{filesError}</h2>
              <p className="text-[14.5px] text-black/55 dark:text-white/55 mb-5">Your files are safe. This is only the list failing to load.</p>
              <button type="button" disabled={filesLoading} onClick={() => user?.id && void fetchUserFiles(user.id).catch(() => {})}
                className="h-11 rounded-full px-6 bg-black text-white dark:bg-white dark:text-black text-sm font-semibold disabled:opacity-50">
                {filesLoading ? 'Retrying…' : 'Retry'}
              </button>
            </motion.div>
          ) : filter === 'shared' && emailStep === 'ask' ? (
            <SharedEmailGate email={user?.email ?? ''} onConfirmed={() => { setSharedFiles(null); setEmailStep('done'); }} />
          ) : filter === 'shared' && sharedFiles && !sharedFiles.length && !sharedFailed && !search ? (
            <NothingShared email={user?.email ?? ''} />
          ) : (filesLoading && !filesFetched) || (filter === 'shared' && !sharedFiles) ? (
            <motion.div
              key="skeleton"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <DropsSkeleton view={view} />
            </motion.div>
          ) : encryptedHere && vault.status !== 'open' && !searchAll && filter !== 'shared' ? (
            <motion.div key="locked" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
              <EncryptedGate what="folder" compact />
            </motion.div>
          ) : filteredFiles.length === 0 && (search || (files.length > 0 && filter !== 'all')) ? (
            <motion.div
              key="no-results"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="text-center py-20"
            >
              <div className="w-20 h-20 bg-neutral-100 dark:bg-neutral-900 rounded-2xl flex items-center justify-center mx-auto mb-6">
                <Search className="text-neutral-400 dark:text-neutral-600" size={32} />
              </div>
              <h3 className="text-xl text-neutral-900 dark:text-white mb-2">No matches.</h3>
              <p className="text-neutral-600 dark:text-neutral-400 mb-8">
                {search ? `No files match "${search}".` : 'Try a different filter.'}
              </p>
              {search && (
                <motion.button
                  onClick={() => setSearchInput('')}
                  className="px-6 py-3 rounded-xl border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white hover:bg-neutral-50 dark:hover:bg-neutral-900 font-medium transition-colors"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                >
                  Clear search
                </motion.button>
              )}
            </motion.div>
          ) : filteredFiles.length === 0 && activeFolder ? (
            childFolders.length > 0 || draftFolder ? null : (
            <motion.div key="empty-folder" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
              className="flex flex-col items-center gap-2 rounded-[22px] border border-dashed border-black/15 px-5 py-12 text-center dark:border-white/[0.14]">
              <div aria-hidden="true" {...{ inert: '' }} className="pointer-events-none mb-1.5 flex h-24 w-32 items-center justify-center">
                <Folder size={0.4} variant="matte" color="#aaa1bc" paperColor="#ece6f5" tilt={0} intro={false} draggable={false} zoomOnClick={false} items={[]} />
              </div>
              <h3 className="font-serif text-[28px] font-normal">This folder is empty</h3>
              <p className="max-w-[360px] text-[13.5px] text-black/55 dark:text-white/55">Drop files or a whole folder here, or start with one of these.</p>
              <div className="mt-2.5 flex flex-wrap justify-center gap-2">
                <PrimaryAction type="button" onClick={() => onPageChange('upload')}><span className="flex items-center gap-1.5"><Upload size={16} />Upload files</span></PrimaryAction>
                <button type="button" onClick={uploadFolderHere} className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/15 px-3.5 text-[13.5px] font-medium hover:bg-black/[0.04] dark:border-white/[0.14] dark:hover:bg-white/[0.06]"><FolderUp size={16} />Upload folder</button>
                <button type="button" onClick={() => setDraftFolder(true)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/15 px-3.5 text-[13.5px] font-medium hover:bg-black/[0.04] dark:border-white/[0.14] dark:hover:bg-white/[0.06]"><FolderPlus size={16} />New folder</button>
              </div>
            </motion.div>)
          ) : filteredFiles.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="text-center py-20"
            >
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 0.2, type: "spring", stiffness: 200 }}
                className="w-20 h-20 bg-neutral-100 dark:bg-neutral-900 rounded-2xl flex items-center justify-center mx-auto mb-6"
              >
                <FolderOpen className="text-neutral-400 dark:text-neutral-600" size={32} />
              </motion.div>
              <motion.h3
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.4 }}
                className="text-xl text-neutral-900 dark:text-white mb-2"
              >
                Nothing here yet.
              </motion.h3>
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.5 }}
                className="text-neutral-600 dark:text-neutral-400 mb-8"
              >
                {filter === 'notes'
                  ? 'Create notes to get started.'
                  : filter !== 'all'
                    ? 'Nothing matches this filter yet.'
                    : 'Upload files or create notes to get started.'}
              </motion.p>
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.6 }}
                className="flex flex-col sm:flex-row gap-4 justify-center"
              >
                {filter !== 'notes' && (
                  <motion.button
                    onClick={() => onPageChange('upload')}
                    className="bg-neutral-900 dark:bg-white text-white dark:text-black px-6 py-3 rounded-xl font-semibold transition-colors"
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                  >
                    Upload Files
                  </motion.button>
                )}
                {(filter === 'all' || filter === 'notes') && (
                  <motion.button
                    onClick={() => onPageChange('text')}
                    className={
                      filter === 'notes'
                        ? 'bg-white text-black px-6 py-3 rounded-xl font-semibold transition-colors dark:bg-white dark:text-black'
                        : 'border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white px-6 py-3 rounded-xl font-semibold hover:border-neutral-400 dark:hover:border-neutral-600 hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors'
                    }
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                  >
                    Create Note
                  </motion.button>
                )}
              </motion.div>
            </motion.div>
          ) : (
            viewMode === 'list' ? (
            <motion.div key="list" className="flex items-start gap-5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
              <div className={`min-w-0 flex-1 ${view === 'list' ? 'vb-list-compact' : ''}`}><DropsList
                files={shownFiles}
                selectMode={selectMode}
                selected={selectedSlugs}
                onToggleSelect={toggleSelected}
                onOpen={handleFileView}
                onPreview={setPeek}
                onStar={listActions.star}
                onMove={listActions.move}
                onCopyLink={copyDropLink}
                onDownload={downloadDrop}
                onDelete={handleDelete}
                onRename={onUpdateFile ? listActions.rename : undefined}
              /></div>
            </motion.div>
          ) : (
            <div key="files" className="flex gap-5 items-start">
            <div ref={masonryHostRef} className="flex-1 min-w-0">
              <VaultRows animate={animateGrid} items={shownFiles} rowKey={file => file.slug || file.id}
                grid={`vb-masonry vb-size-${view}`} render={renderTile} />
            </div>
            </div>
          ))}
          {batches.sentinel}
        </>
        </div>
        </div>
      </div>
      {quickPreview}
    </motion.div>
  );
};

export default LibraryPage;

