// The List view of My Drops and Media: one line per file with its type, size and date.
import { memo, type MouseEvent, type PointerEvent } from 'react';
import DropMenu, { type DropMenuActions } from './DropMenu';
import { dropSize, fileKind } from './DropsList';
import MediaArt from './MediaArt';
import { WatchMeter } from './MediaBits';
import MiddleName from './MiddleName';
import { Marked } from './NoteSnippet';
import Tick from './Tick';
import { MoreHorizontal, Star } from './icons';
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

const Row = memo(function Row({ file, selected, menuAnchor, pictures, note, find, match, canUpdate, actions }: {
  file: FileItem; selected: boolean; menuAnchor: HTMLButtonElement | null; pictures?: boolean; note?: string; find?: string; match?: string; canUpdate: boolean; actions: RowActions; minute: number;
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
          <button type="button" data-drop-handle="" aria-keyshortcuts="Space" aria-label={name} className="vb-hit-y min-w-0 text-left font-medium text-black dark:text-white"><MiddleName name={name} title={file.type === 'note'} /></button>
          {file.starred && <Star size={13} aria-label="Starred" aria-hidden={undefined} className="flex-none fill-current text-[#a198d5] dark:text-[#e2deff]" />}
        </span>
        {text && (match || text.snippet) && <span className="vv-sub">{match ? <Marked text={match} find={find} /> : noteLine(text.snippet)}</span>}
        <span className="vb-row-sub">{file.type === 'note' ? `Note · ${noteDay(file)}` : `${type} · ${size} · ${when}`}</span>
        {note && <span className="block truncate text-[12.5px]" title={note}>{note}</span>}
        <WatchMeter file={file} />
      </span>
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

export default function FileRows({ files, selected, menu, pictures, note, find, matches, canUpdate = true, minute = 0, actions }: {
  files: FileItem[]; selected: Set<string>; menu: { key: string; anchor: HTMLButtonElement } | null;
  /** Media: a small picture in place of the type's icon. */
  pictures?: boolean;
  /** A second line where the row needs one: whose file it is, which folder a search found it in. */
  note?: (file: FileItem) => string | undefined;
  /** What is searched for, and the words around it in the notes that hold it (by slug). */
  find?: string;
  matches?: Map<string, string>;
  canUpdate?: boolean;
  /** Changes once a minute so "5 min ago" stays true. */
  minute?: number;
  actions: RowActions;
}) {
  return (
    <div className="vb-rows">
      <div aria-hidden="true" className="vb-row vb-row-head"><span /><span /><span>Name</span><span>Type</span><span>Size</span><span>Added</span><span /></div>
      {files.map((file) => {
        const slug = file.slug || file.id;
        return <Row key={slug} file={file} selected={selected.has(slug)} menuAnchor={menu?.key === slug ? menu.anchor : null} pictures={pictures} note={note?.(file)} find={matches?.has(slug) ? find : undefined} match={matches?.get(slug)} canUpdate={canUpdate} minute={minute} actions={actions} />;
      })}
    </div>
  );
}
