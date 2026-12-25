// The List view of My Drops and Media: one line per file with its type, size and date.
import { memo, type MouseEvent, type PointerEvent } from 'react';
import DropMenu, { type DropMenuActions } from './DropMenu';
import { dropSize, fileKind } from './DropsList';
import MediaArt from './MediaArt';
import { WatchMeter } from './MediaBits';
import Matches, { FoundIn, FoundName } from './Matches';
import { Marked } from './NoteSnippet';
import Tick from './Tick';
import { FolderOpen, Globe, Lock, MoreHorizontal, Star } from './icons';
import { ago, noteDay } from '../lib/dates';
import { shownName } from '../lib/fileName';
import { isVideo } from '../lib/mediaList';
import { useNote } from '../lib/noteCards';
import { noteLine } from '../lib/noteLines';
import { keepText } from '../lib/picks';
import { fmtTime } from '../lib/playback';
import type { FileItem } from '../types';

export type RowActions = DropMenuActions & {
  click: (file: FileItem, event: MouseEvent) => void;
  /** The tick; Shift picks everything since the last one. */
  tick: (slug: string, event: MouseEvent) => void;
  toggleMenu: (slug: string, anchor: HTMLButtonElement) => void;
  closeMenu: () => void;
  pointerDown: (slug: string, event: PointerEvent) => void;
  pointerMove: (event: PointerEvent) => void;
  pointerUp: () => void;
  pointerCancel: () => void;
  contextMenu: (event: MouseEvent) => void;
};

/** What a search found: two more columns say where each file is and how it is stored. */
export interface Found {
  query: string;
  folder: (file: FileItem) => { name: string; path: string } | undefined;
  /** The words around the match in the notes that hold it (by slug). */
  notes: Map<string, string>;
}

const Row = memo(function Row({ file, selected, menuAnchor, pictures, note, query, folder, path, match, canUpdate, actions }: {
  query?: string; folder?: string; path?: string; match?: string;
  file: FileItem; selected: boolean; menuAnchor: HTMLButtonElement | null; pictures?: boolean; note?: string; canUpdate: boolean; actions: RowActions; minute: number;
}) {
  const slug = file.slug || file.id, { label, Icon } = fileKind(file), text = useNote(file), name = shownName({ ...file, note: text ?? undefined });
  const video = isVideo(file), length = video && file.media?.dur ? fmtTime(file.media.dur) : '';
  const type = `${label}${length && ` · ${length}`}`, size = dropSize(file), when = ago(file.created_at || file.uploadedAt);
  return (
    <div data-drop-slug={slug} data-drop-name={name} className={`vb-row ${selected ? 'on' : ''}`}
      onPointerDown={(e) => actions.pointerDown(slug, e)} onPointerMove={actions.pointerMove} onPointerUp={actions.pointerUp} onPointerCancel={actions.pointerCancel}
      onContextMenu={actions.contextMenu} onMouseDown={keepText} onClick={(e) => actions.click(file, e)}>
      {file.shared_with_me ? <span /> : <Tick on={selected} label={`Select ${name}`} onPick={(e) => actions.tick(slug, e)} />}
      <span className="vb-row-pic">{pictures ? <><MediaArt file={file} iconSize={16} />{video && <span aria-hidden="true" className="vb-row-play"><svg width="11" height="11" viewBox="0 0 24 24" fill="#fff"><path d="M7 4v16l13-8z" /></svg></span>}</> : <Icon size={18} />}</span>
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1.5">
          <button type="button" data-drop-handle="" aria-keyshortcuts="Space" aria-label={name} className="vb-hit-y min-w-0 text-left font-medium text-black dark:text-white"><FoundName name={name} query={query} title={file.type === 'note'} /></button>
          {file.starred && <Star size={13} aria-label="Starred" aria-hidden={undefined} className="flex-none fill-current text-[#a198d5] dark:text-[#e2deff]" />}
        </span>
        {text && (match || text.snippet) && <span className="vv-sub">{match ? <Marked text={match} find={query} /> : noteLine(text.snippet)}</span>}
        <span className="vb-row-sub">{query ? <FoundIn file={file} folder={folder} path={path} query={query} /> : file.type === 'note' ? `Note · ${noteDay(file)}` : `${type} · ${size} · ${when}`}</span>
        {note && <span className="block truncate text-[12.5px]" title={note}>{note}</span>}
        <WatchMeter file={file} />
      </span>
      {query && <><span className="vb-row-c"><span className="flex min-w-0 items-center gap-[7px]" title={path ?? 'My Drops'}><FolderOpen size={14} aria-hidden="true" className="flex-none" /><span className="min-w-0 truncate">{folder ? <Matches text={folder} query={query} /> : 'My Drops'}</span></span></span>
        <span className="vb-row-c"><span className="flex items-center gap-[7px]">{file.storage_mode === 'secure' ? <><Lock size={14} aria-hidden="true" />Secure</> : <><Globe size={14} aria-hidden="true" />Standard</>}</span></span></>}
      <span className="vb-row-c">{type}</span><span className="vb-row-c">{size}</span><span className="vb-row-c">{when}</span>
      <span className="relative justify-self-end" data-tile-menu>
        <button type="button" aria-label={`More actions for ${name}`} aria-haspopup="menu" aria-expanded={!!menuAnchor}
          onClick={(e) => { e.stopPropagation(); actions.toggleMenu(slug, e.currentTarget); }}
          className="grid size-[45px] place-items-center rounded-[10px] hover:bg-[#6f64d6]/[0.13] hover:text-black dark:hover:bg-[#cfc9ff]/[0.14] dark:hover:text-white"><MoreHorizontal size={17} /></button>
        {menuAnchor && <DropMenu file={file} anchor={menuAnchor} close={actions.closeMenu} selected={selected} actions={actions} canUpdate={canUpdate} />}
      </span>
    </div>
  );
});

export default function FileRows({ files, selected, menu, pictures, note, found, canUpdate = true, minute = 0, actions }: {
  files: FileItem[]; selected: Set<string>; menu: { key: string; anchor: HTMLButtonElement } | null;
  /** Media: a small picture in place of the type's icon. */
  pictures?: boolean;
  /** A second line where the row needs one: whose file it is, which folder a search found it in. */
  note?: (file: FileItem) => string | undefined;
  found?: Found;
  canUpdate?: boolean;
  /** Changes once a minute so "5 min ago" stays true. */
  minute?: number;
  actions: RowActions;
}) {
  return (
    <div className={`vb-rows ${found ? 'is-found' : ''}`}>
      <div aria-hidden="true" className="vb-row vb-row-head"><span /><span /><span>Name</span>{found && <><span>Folder</span><span>Stored</span></>}<span>Type</span><span>Size</span><span>Added</span><span /></div>
      {files.map((file) => {
        const slug = file.slug || file.id, where = found?.folder(file);
        return <Row key={slug} file={file} selected={selected.has(slug)} menuAnchor={menu?.key === slug ? menu.anchor : null} pictures={pictures} note={note?.(file)}
          query={found?.query} folder={where?.name} path={where?.path} match={found?.notes.get(slug)} canUpdate={canUpdate} minute={minute} actions={actions} />;
      })}
    </div>
  );
}
