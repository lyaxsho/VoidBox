import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { FileItem } from '../types';
import { useFolders, type FolderNode } from '../lib/folders';
import { folderCount, isLive } from '../lib/folderCopy';
import { shownName } from '../lib/fileName';
import { useNoteHits } from '../lib/noteCards';
import { find, lockedCount, newest, rowAt, tidyQuery } from '../lib/search';
import { requireVault, useVault, withoutLocked } from '../lib/vault';
import { dropSize, fileKind } from './DropsList';
import { FoundIn, FoundName } from './FoundIn';
import { Marked } from './NoteSnippet';
import Modal from './Modal';
import { focusSoon } from './ModalKit';
import { ArrowRight, Bell, Code, FileText, FolderOpen, FolderPlus, Home, Image, Info, LinkIcon, Lock, LogOut, Moon, Search, Sun, Transfers, Trash2, Upload, User, type IconProps } from './icons';
import './search.css';

export type SearchAction = 'new-folder' | 'theme' | 'account' | 'shortcuts' | 'transfers' | 'notifications' | 'sidebar' | 'sign-out';

interface Props {
  files: FileItem[];
  loaded: boolean;
  theme: 'dark' | 'light';
  onClose: () => void;
  onOpenFile: (f: FileItem) => void;
  onOpenFolder: (id: string) => void;
  /** Everything that matched, in My Drops. */
  onSeeAll: (query: string) => void;
  onGo: (path: string) => void;
  onAction: (action: SearchAction) => void;
}

interface Command { label: string; icon: React.ComponentType<IconProps>; keys?: string[]; run: () => void; /** Other words people type for it. */ words?: string; /** Listed only once something is typed. */ typed?: boolean }
interface Row { id: string; className: string; run: () => void; content: ReactNode }

const Keys = ({ keys }: { keys: string[] }) => <span className="vbs-keys" aria-hidden="true">{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span>;

/** One search for the whole app (Ctrl K): recent files, then folders, files and notes as you type, and every action. */
export default function SearchWindow({ files, loaded, theme, onClose, onOpenFile, onOpenFolder, onSeeAll, onGo, onAction }: Props) {
  const tree = useFolders();
  const { status } = useVault();
  const open = status === 'open';
  const [typed, setTyped] = useState('');
  const query = useDeferredValue(typed);
  /** The chosen row, by its id: a note found a moment later must not move the choice. null = the first result. */
  const [active, setActive] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => focusSoon(() => input.current), []);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();

  const mine = useMemo(() => withoutLocked(files, tree.byId, status).filter(isLive), [files, tree.byId, status]);
  const inside = useNoteHits(mine, query);
  const found = useMemo(() => find(query, mine, tree.folders, tree.byId, open, inside.found), [query, mine, tree.folders, tree.byId, open, inside.found]);
  const recent = useMemo(() => newest(mine, 3), [mine]);
  const locked = lockedCount(tree.folders, tree.byId, open);
  const q = tidyQuery(query), total = found.folders.length + found.files.length + found.notes.length;

  const commands: { title: string; list: Command[] }[] = [
    { title: 'Do', list: [
      { label: 'Upload files', icon: Upload, keys: ['U'], words: 'add send', run: () => onGo('/upload') },
      { label: 'New note', icon: FileText, keys: ['N'], words: 'write text', run: () => onGo('/text') },
      { label: 'New folder', icon: FolderPlus, words: 'make create', run: () => onAction('new-folder') },
      { label: theme === 'dark' ? 'Switch to light' : 'Switch to dark', icon: theme === 'dark' ? Sun : Moon, words: 'theme dark light mode', run: () => onAction('theme') },
      { label: 'Open or close the sidebar', icon: ArrowRight, keys: ['['], typed: true, run: () => onAction('sidebar') },
      { label: 'Sign out', icon: LogOut, words: 'log out logout', typed: true, run: () => onAction('sign-out') },
    ] },
    { title: 'Go to', list: [
      { label: 'My Drops', icon: FolderOpen, keys: ['G', 'D'], words: 'files library', run: () => onGo('/library') },
      { label: 'Media', icon: Image, keys: ['M'], words: 'photos videos gallery', run: () => onGo('/media') },
      { label: 'Links', icon: LinkIcon, keys: ['G', 'L'], words: 'shared', run: () => onGo('/links') },
      { label: 'Trash', icon: Trash2, words: 'deleted bin', run: () => onGo('/trash') },
      { label: 'Account', icon: User, words: 'settings profile name telegram encryption', run: () => onAction('account') },
      { label: 'Dashboard', icon: Home, words: 'home storage', typed: true, run: () => onGo('/dashboard') },
      { label: 'Transfers', icon: Transfers, words: 'uploads downloads', typed: true, run: () => onAction('transfers') },
      { label: 'Notifications', icon: Bell, words: 'alerts', typed: true, run: () => onAction('notifications') },
      { label: 'Developer settings', icon: Code, words: 'api token command line cli', typed: true, run: () => onGo('/settings/developer') },
      { label: 'Keyboard shortcuts', icon: Info, keys: ['?'], words: 'keys help', typed: true, run: () => onAction('shortcuts') },
      { label: 'About', icon: Info, keys: ['G', 'P'], words: 'privacy terms policies', typed: true, run: () => onGo('/policies') },
    ] },
  ];

  const leave = (run: () => void) => () => { onClose(); run(); };
  const commandRow = (c: Command): Row => ({
    id: c.label, className: 'vbs-row is-short', run: leave(c.run),
    content: <><span className="vbs-pic"><c.icon size={17} aria-hidden="true" /></span><span className="vbs-text">{c.label}</span>{c.keys && <Keys keys={c.keys} />}</>,
  });
  const folderRow = (f: FolderNode): Row => {
    const where = tree.pathTo(f.parent_id).map((p) => p.name).join(' / ') || 'My Drops';
    return {
      id: f.id, className: 'vbs-row', run: leave(() => onOpenFolder(f.id)),
      content: <><span className="vbs-pic">{f.encrypted ? <Lock size={18} aria-hidden="true" /> : <FolderOpen size={18} aria-hidden="true" />}</span>
        <span className="vbs-text"><span className="vbs-name"><Marked text={f.name} find={query} /></span><small><span className="cut">{where}</span><i>·</i>{folderCount(tree.folders, f)}</small></span></>,
    };
  };
  const fileRow = (f: FileItem): Row => {
    const name = shownName(f), folder = f.folder_id ? tree.byId.get(f.folder_id)?.name : undefined;
    const Icon = fileKind(f).Icon, words = inside.found.get(f.slug || f.id);
    return {
      id: f.slug || f.id, className: 'vbs-row', run: leave(() => onOpenFile(f)),
      content: <><span className="vbs-pic">{f.thumbnail ? <img src={f.thumbnail} alt="" loading="lazy" decoding="async" /> : <Icon size={18} aria-hidden="true" />}</span>
        <span className="vbs-text">
          <FoundName name={name} query={query} title={f.type === 'note'} />
          <small>{words ? <span className="cut"><Marked text={words} find={query} /></span> : <><FoundIn file={f} folder={folder} query={query} /><i>·</i>{dropSize(f)}</>}</small>
        </span></>,
    };
  };

  const groups: { title: string; rows: Row[] }[] = [];
  const add = (title: string, rows: Row[]) => { if (rows.length) groups.push({ title, rows }); };
  if (!q) add('Recent', recent.map(fileRow));
  add('Folders', found.folders.slice(0, 3).map(folderRow));
  add('Files', found.files.slice(0, 5).map(fileRow));
  add('Notes', found.notes.slice(0, 3).map(fileRow));
  const unlock: Row = { id: 'unlock', className: 'vbs-more', run: () => void requireVault().catch(() => {}),
    content: <><Lock size={16} aria-hidden="true" /><span>{locked} locked {locked === 1 ? 'folder isn’t' : 'folders aren’t'} searched. <b>Unlock</b></span></> };
  if (q && (total || locked)) groups.push({ title: '', rows: [
    ...(total ? [{ id: 'all', className: 'vbs-more', run: leave(() => onSeeAll(query.trim())),
      content: <><ArrowRight size={16} aria-hidden="true" /><span><b>{total === 1 ? 'See this' : `See all ${total.toLocaleString()} results`}</b> in My Drops</span></> }] : []),
    ...(locked ? [unlock] : []),
  ] });
  let anyCommand = false;
  for (const { title, list: all } of commands) {
    const hits = q ? all.filter((c) => c.label.toLowerCase().includes(q) || c.words?.split(' ').some((w) => w.startsWith(q))) : all.filter((c) => !c.typed);
    anyCommand ||= hits.length > 0;
    add(title, hits.map(commandRow));
  }
  const nothing = !!q && !total && !anyCommand;
  if (nothing) add('Do', commands[0].list.slice(0, 2).map(commandRow));

  const rows = groups.flatMap((g) => g.rows);
  // Enter should never land on "Unlock" by itself.
  const at = rowAt(rows.map((r) => r.id), active, unlock.id);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);

  /** Enter came before the list caught up with the typing: it opens the first of the new results. */
  const enter = useRef(false);
  useEffect(() => { if (enter.current && typed === query) { enter.current = false; rows[at]?.run(); } });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === '?' && !typed) { e.preventDefault(); leave(() => onAction('shortcuts'))(); return; }
    const move = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'PageDown' ? Math.min(at + 6, rows.length - 1) : e.key === 'PageUp' ? Math.max(at - 6, 0) : null;
    if (move !== null) { e.preventDefault(); if (rows.length) setActive(rows[(move + rows.length) % rows.length].id); }
    else if (e.key === 'Enter') { e.preventDefault(); if (typed === query) rows[at]?.run(); else enter.current = true; }
    else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); onClose(); }
  };

  let n = -1;
  return (
    <Modal label="Search and actions" onClose={onClose} className="vbs-dialog">
      <div className="vbs">
        <div className="vbs-top">
          <Search size={20} aria-hidden="true" />
          <input ref={input} type="text" value={typed} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="go"
            role="combobox" aria-expanded="true" aria-controls={`${uid}list`} aria-activedescendant={rows.length ? `${uid}${at}` : undefined} aria-autocomplete="list"
            aria-label="Search files, folders and notes, or type an action" placeholder="Search files, folders and notes, or type an action"
            onChange={(e) => { enter.current = false; setTyped(e.target.value); setActive(null); }} onKeyDown={onKeyDown} />
          <kbd aria-hidden="true">Esc</kbd>
          <button type="button" className="vbs-cancel" onClick={onClose}>Cancel</button>
        </div>
        <p role="status" className="sr-only">{!q ? '' : total ? `${total} ${total === 1 ? 'result' : 'results'}` : nothing ? (inside.busy ? 'Looking inside your notes…' : 'Nothing found') : 'Actions found'}</p>
        <div ref={list} className="vbs-list">
          {nothing && (loaded
            ? <div className="vbs-none"><b>{inside.busy ? 'Looking inside your notes…' : <>Nothing called “{query.trim()}”</>}</b>
              {!inside.busy && <p>{inside.failed ? 'Couldn’t look inside your notes. Names, tags and folders were searched.' : 'Names, tags, folders and the words in your notes were searched. The inside of other files isn’t.'}</p>}</div>
            : <div className="vbs-none"><b>Still loading your files…</b></div>)}
          <div id={`${uid}list`} role="listbox" aria-label="Results">
            {groups.map((g, i) => (
              <div key={g.title || 'more'} role="group" aria-labelledby={g.title ? `${uid}g${i}` : undefined} aria-label={g.title ? undefined : 'More'}>
                {g.title && <h3 id={`${uid}g${i}`} role="presentation">{g.title}</h3>}
                {g.rows.map((row) => {
                  const me = ++n;
                  return (
                    <div key={row.id} id={`${uid}${me}`} role="option" aria-selected={me === at} className={row.className} onMouseMove={() => { if (me !== at) setActive(row.id); }} onClick={row.run}>
                      {row.content}<kbd className="go" aria-hidden="true">↵</kbd>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="vbs-foot" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd>move</span><span><kbd>↵</kbd>open</span><span><kbd>Esc</kbd>close</span><span><kbd>?</kbd>all shortcuts</span>
        </div>
      </div>
    </Modal>
  );
}
