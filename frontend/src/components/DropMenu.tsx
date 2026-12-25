import { Fragment, type ComponentType } from 'react';
import DropActionsPopup, { dropActionClass } from './DropActionsPopup';
import { ArrowRight, CheckSquare, Download, Eye, FolderOpen, LinkIcon, Pencil, Star, Trash2, UserPlus } from './icons';
import { linkOpens } from '../lib/fileActions';
import { shownName } from '../lib/fileName';
import type { FileItem } from '../types';

export type DropMenuActions = {
  /** Quick preview: My Drops only. */
  peek?: (file: FileItem) => void;
  open: (file: FileItem) => void;
  share: (file: FileItem) => void;
  copyLink: (file: FileItem) => void;
  download: (file: FileItem) => void;
  star: (file: FileItem) => void;
  rename: (file: FileItem) => void;
  move: (slug: string) => void;
  toggleSelected: (slug: string) => void;
  trash: (file: FileItem) => void;
};

/** The ⋯ menu of a file, the same on cards, rows and in Media. What can't be taken back lightly sits behind a line. */
export default function DropMenu({ file, anchor, close, selected, actions, canUpdate = true, starClass = '' }: {
  file: FileItem; anchor: HTMLButtonElement; close: () => void; selected: boolean; actions: DropMenuActions; canUpdate?: boolean;
  /** Hides Star where the card has its own star button. */
  starClass?: string;
}) {
  const own = !file.shared_with_me, slug = file.slug || file.id;
  const items = [
    actions.peek && ['Quick preview', Eye, () => actions.peek!(file)],
    ['Open', ArrowRight, () => actions.open(file)],
    own && ['Share…', UserPlus, () => actions.share(file)],
    linkOpens(file) && ['Copy link', LinkIcon, () => actions.copyLink(file)],
    file.type === 'file' && ['Download', Download, () => actions.download(file)],
    own && canUpdate && [file.starred ? 'Remove star' : 'Star', Star, () => actions.star(file), starClass],
    own && canUpdate && ['Rename', Pencil, () => actions.rename(file)],
    own && canUpdate && ['Move to…', FolderOpen, () => actions.move(slug)],
    own && [selected ? 'Deselect' : 'Select', CheckSquare, () => actions.toggleSelected(slug)],
    own && ['Move to Trash', Trash2, () => actions.trash(file), '!text-danger'],
  ].filter(Boolean) as [string, ComponentType<{ size: number }>, () => void, string?][];
  return (
    <DropActionsPopup anchor={anchor} close={close} title={shownName(file)}>
      {items.map(([label, Glyph, run, extra = '']) => (
        <Fragment key={label}>
          {label === 'Move to Trash' && <div role="separator" className="mx-1 my-1 h-px bg-black/[0.09] dark:bg-white/[0.11]" />}
          <button role="menuitem" type="button" className={`${dropActionClass} ${extra}`} onClick={() => { close(); run(); }}>
            <Glyph size={15} />{label}
            {label === 'Quick preview' && <kbd aria-hidden="true" className="ml-auto text-[10px] opacity-55">Space</kbd>}
          </button>
        </Fragment>
      ))}
    </DropActionsPopup>
  );
}
