/** A file's tags: the same on every file page. Typing offers the tags that are used already. */
import { useEffect, useId, useRef, useState } from 'react';
import { IconAction } from './approved/controls';
import { Check, Plus, X } from './icons';
import { plural } from '../lib/plural';
import { suggestTags, type KnownTag } from '../lib/tags';
import './viewer.css';

const MOST = 12;
/** `onTags` answers whether the change was saved. */
export default function TagsEditor({ tags, known, saving, onTags }: { tags: string[]; known: KnownTag[]; saving: boolean; onTags: (tags: string[]) => Promise<boolean> }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [at, setAt] = useState<number | null>(null);
  const [done, setDone] = useState<{ text: string; tag?: string } | null>(null);
  const button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null), refocus = useRef(false), id = useId();
  const { list, make } = suggestTags(known, tags, draft);
  const options = [...list.map((k) => ({ tag: k.tag, note: plural(k.files, 'file') })), ...(make ? [{ tag: make, note: '' }] : [])];
  // Enter takes a tag that starts with what was typed, else makes the new one. Nothing typed, nothing chosen.
  const starts = !!draft.trim() && !!list[0]?.tag.toLowerCase().startsWith(draft.trim().toLowerCase());
  const active = at !== null ? Math.min(at, options.length - 1) : !draft.trim() ? -1 : starts ? 0 : options.length - 1;

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), 2600);
    return () => clearTimeout(t);
  }, [done]);
  useEffect(() => { if (!adding && !saving && refocus.current) { refocus.current = false; button.current?.focus(); } }, [adding, saving]);
  const close = (back = true) => { refocus.current = back; setDraft(''); setAt(null); setAdding(false); };
  const save = async (next: string[], text: string, tag?: string) => { setDone(null); if (await onTags(next)) setDone({ text, tag }); };
  const add = (tag: string) => { close(); void save([...tags, tag].slice(0, MOST), 'Saved', tag); };
  const remove = (tag: string) => {
    void save(tags.filter((t) => t !== tag), 'Removed').then(() => { if (document.activeElement === document.body) (button.current ?? box.current?.querySelector('button'))?.focus(); });
  };
  return (
    <div ref={box} className="vv-tags" data-tags="">
      {tags.map((t) => (
        <span key={t} className={`vv-tag${done?.tag === t ? ' new' : ''}`}><span className="max-w-[15rem] truncate" title={t}>{t}</span>
          <IconAction type="button" disabled={saving} onClick={() => remove(t)} aria-label={`Remove tag ${t}`}><X size={13} /></IconAction></span>
      ))}
      {adding ? (
        <span className="relative">
          <input autoFocus value={draft} maxLength={40} placeholder="Type a tag" aria-label="New tag" autoComplete="off" autoCapitalize="none" enterKeyHint="done"
            role="combobox" aria-expanded={options.length > 0} aria-controls={id} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
            className="vv-tagin" onChange={(e) => { setDraft(e.target.value); setAt(null); }} onBlur={() => close(false)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (options.length) setAt((active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); }
              else if (e.key === 'Enter') { e.preventDefault(); if (options[active]) add(options[active].tag); else if (!draft.trim() || tags.some((t) => t.toLowerCase() === draft.trim().toLowerCase())) close(); }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
            }} />
          {options.length > 0 && (
            <span className="vv-sug" role="listbox" id={id} aria-label="Your tags" onMouseDown={(e) => e.preventDefault()}>
              {list.length > 0 && <small>Your tags</small>}
              {options.map((o, i) => (
                <button key={o.tag} type="button" role="option" id={`${id}-${i}`} tabIndex={-1} aria-selected={i === active} className={i === active ? 'on' : undefined} onMouseEnter={() => setAt(i)} onClick={() => add(o.tag)}>
                  <span className="truncate">{o.note ? o.tag : `Create “${o.tag}”`}</span>{o.note && <i>{o.note}</i>}</button>
              ))}
            </span>
          )}
        </span>
      ) : tags.length < MOST && <button ref={button} type="button" disabled={saving} onClick={() => { setDone(null); setAdding(true); }} className="vv-addtag"><Plus size={15} />Add tag</button>}
      <span role="status" className="vv-ok">{done && <><Check size={15} />{done.text}</>}</span>
    </div>
  );
}
