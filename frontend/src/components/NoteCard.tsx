import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Check, Copy, FileText, Pencil, Undo } from './icons';
import LeaveNoteDialog from './LeaveNoteDialog';
import { copyText } from './ShareLinks';
import { useToast } from './Toast';
import { sameAccount } from '../lib/account';
import { uploadNote } from '../lib/api';
import { clockOrDay, dayTimeIn } from '../lib/dates';
import { useLeaveGuard } from '../lib/leaveGuard';
import { readEdit, writeEdit, type NoteEdit } from '../lib/noteDraft';
import { NoteError, saveNote, type Saved } from '../lib/notes';
import { parseNote, wordCount, type NoteParts } from '../lib/noteText';
import { plural } from '../lib/plural';
import { getCachedNoteContent, refreshFileInfo } from '../lib/previewCache';
import { engine, entries } from '../lib/vault';
import './viewer.css';

const MarkdownView = lazy(() => import('./MarkdownView'));

/** A note's text as a page: its title, then Markdown. A new line stays a new line. */
export function NoteBody({ title, body }: { title?: string; body: string }) {
  return (
    <>
      {title && <h2 className="vv-title">{title}</h2>}
      <Suspense fallback={<div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</div>}><MarkdownView source={body} breaks /></Suspense>
    </>
  );
}

/** Write / Preview. */
export function PaneSwitch({ preview, onChange }: { preview: boolean; onChange: (preview: boolean) => void }) {
  return (
    <div className="vv-seg" role="group" aria-label="View">
      <button type="button" aria-pressed={!preview} onClick={() => onChange(false)}>Write</button>
      <button type="button" aria-pressed={preview} onClick={() => onChange(true)}>Preview</button>
    </div>
  );
}

export type Kept = 'yes' | 'tab' | 'no' | null;
export function DraftKept({ kept }: { kept: Kept }) {
  if (!kept) return null;
  if (kept === 'no') return <span className="vv-kept no" role="status"><AlertTriangle size={15} /><span>This browser can’t keep a draft</span></span>;
  return <span className="vv-kept"><Check size={15} /><span>{kept === 'tab' ? 'Draft kept until you close this tab' : 'Draft kept on this device'}</span></span>;
}

/** A line above the text: news about it, and what can be done. */
export function Say({ warn, alert, children, actions }: { warn?: boolean; alert?: boolean; children: ReactNode; actions?: ReactNode }) {
  return <div className={`vv-say${warn ? ' warn' : ''}`} role={alert ? 'alert' : 'status'}><span>{children}</span>{actions && <span className="acts">{actions}</span>}</div>;
}

/** The text box grows with what is in it. */
export function GrowingText({ value, onChange, focus, ...rest }: { value: string; onChange: (v: string) => void; focus?: boolean; id?: string; placeholder?: string; className?: string; 'aria-label'?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    const y = window.scrollY; // measuring makes the page shorter for a moment
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
    if (window.scrollY !== y) window.scrollTo(0, y);
  }, [value]);
  useEffect(() => { if (focus) ref.current?.focus({ preventScroll: true }); }, [focus]);
  return <textarea ref={ref} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

type Problem = { kind: 'changed'; rev: number; at?: string | null } | { kind: 'failed'; why: string; gone?: boolean };

interface Props {
  slug: string; name: string; text: string; rev: number;
  /** Editing is the owner's. */
  owner: boolean; userId?: string; folderId?: string | null; encrypted?: boolean;
  onSaved: (saved: Saved) => void;
  /** Somebody else's save is newer than this page. */
  onStale: () => void;
  /** An older version to look at instead (Details → Versions). */
  old?: { at: string; parts: NoteParts } | null;
  onBack: () => void;
}

/** A note on its own page: reading it, and for its owner writing in the same place. */
export default function NoteCard({ slug, name, text, rev, owner, userId, folderId, encrypted, onSaved, onStale, old, onBack }: Props) {
  const toast = useToast(), navigate = useNavigate();
  const parts = useMemo(() => parseNote(name, text), [name, text]);
  const [edit, setEdit] = useState<NoteEdit | null>(null);
  const [preview, setPreview] = useState(false);
  const [kept, setKept] = useState<Kept>(null);
  const [waiting, setWaiting] = useState<NoteEdit | null>(null); // left here earlier
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [theirs, setTheirs] = useState<NoteParts | null>(null);
  /** What the note says without the edit. */
  const from = useRef(parts);
  const titleOf = (p: NoteParts) => (p.named ? p.title : '');
  const dirty = !!edit && (edit.title !== titleOf(from.current) || edit.body !== from.current.body);

  // ── The draft ──
  useEffect(() => {
    if (!owner || !userId) return;
    let live = true;
    const k = readEdit(userId, slug);
    if (!k) return;
    void (async () => {
      const d: NoteEdit = 'sealed' in k ? JSON.parse(await (await engine()).openDraft(k.sealed)) : k;
      if (live && (d.title !== titleOf(parts) || d.body !== parts.body)) setWaiting(d);
    })().catch(() => { /* locked again: it stays where it is */ });
    return () => { live = false; };
  // Once per note: later drafts are made here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, owner, userId]);
  const latest = useRef<NoteEdit | null>(null);
  latest.current = dirty ? edit : null;
  /** The draft to keep: an older one that is still being sealed gives way to it. */
  const wanted = useRef<NoteEdit | null>(null);
  const keep = useCallback(async (e: NoteEdit | null) => {
    if (!userId) return;
    wanted.current = e;
    if (!e) { writeEdit(userId, slug, null); setKept(null); return; }
    let ok = false;
    if (!encrypted) ok = writeEdit(userId, slug, e);
    else {
      const same = sameAccount(), sealed = await engine().then((v) => v.sealDraft(JSON.stringify(e))).catch(() => null);
      if (!sealed || !same() || wanted.current !== e) return;
      ok = writeEdit(userId, slug, { sealed, at: e.at });
    }
    if (wanted.current === e) setKept(ok ? 'yes' : 'no');
  }, [userId, slug, encrypted]);
  const unsaved = useRef(false);
  useEffect(() => {
    if (!edit) return;
    if (!dirty) { unsaved.current = false; void keep(null); return; }
    unsaved.current = true;
    const t = setTimeout(() => void keep(edit).then(() => { if (latest.current === edit) unsaved.current = false; }), 400);
    return () => clearTimeout(t);
  }, [edit, dirty, keep]);
  const lost = (dirty || !!waiting) && kept === 'no'; // also after Cancel: only this page has it
  useEffect(() => {
    // Leaving before the draft had its turn: a plain one is written on the way out, a sealed one a moment later.
    const flush = () => {
      if (!unsaved.current || !latest.current || !userId) return;
      if (encrypted) void keep(latest.current); else if (writeEdit(userId, slug, latest.current)) unsaved.current = false;
    };
    const ask = (e: BeforeUnloadEvent) => { flush(); if (lost || (latest.current && unsaved.current)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', ask);
    return () => { flush(); window.removeEventListener('beforeunload', ask); };
  }, [encrypted, keep, lost, slug, userId]);
  const guard = useLeaveGuard(lost);

  // ── Editing ──
  const start = (d?: NoteEdit) => {
    from.current = parts;
    setEdit(d ?? { title: titleOf(parts), body: parts.body, base: rev, at: Date.now() });
    setKept((k) => (d ? k ?? 'yes' : null)); setWaiting(null); setProblem(null); setPreview(false);
  };
  const change = (c: Partial<NoteEdit>) => setEdit((e) => e && { ...e, ...c, at: Date.now() });
  const close = () => {
    if (dirty && edit) { void keep(edit); setWaiting(edit); } // nothing typed is thrown away by accident
    unsaved.current = false;
    setEdit(null); setProblem(null); setTheirs(null);
  };
  const finish = (saved: Saved, restored: boolean) => {
    unsaved.current = false; latest.current = null;
    // Restoring a version is no answer to an edit that waits here: it stays, now on top of that version.
    const draft = restored && waiting ? { ...waiting, base: saved.rev } : null;
    if (draft || !restored) void keep(draft);
    setEdit(null); setWaiting(draft); setProblem(null); setTheirs(null);
    onSaved(saved);
    toast.success(restored ? 'Version restored' : 'Note saved');
  };
  const send = async (what: { title: string; body: string }, base: number, restored = false) => {
    if (saving) return;
    setSaving(true); setProblem(null);
    const free = encrypted ? await engine().then((v) => v.hold()).catch(() => undefined) : undefined;
    try {
      finish(await saveNote(slug, base, name, parts, what, !!encrypted), restored);
    } catch (err) {
      const e = err as NoteError;
      if (e.code === 'changed') { setProblem({ kind: 'changed', rev: e.rev ?? 0, at: e.edited_at }); setTheirs(null); onStale(); }
      else setProblem({ kind: 'failed', gone: /not found|expired/i.test(e.message), why: ['not_saved', undefined].includes(e.code) && !/not found|expired/i.test(e.message) ? '' : e.message });
    } finally { free?.(); setSaving(false); }
  };
  const saveAsNew = async () => {
    if (!edit || saving) return;
    setSaving(true);
    try {
      if (folderId === undefined || (encrypted && !entries.has(slug))) throw new Error('Unlock the folder first.');
      const r = await uploadNote(edit.title.trim(), edit.body, { ...(folderId && { folder_id: folderId }), encrypted });
      void keep(null);
      unsaved.current = false; latest.current = null;
      setEdit(null); guard.release();
      toast.success('Saved as a new note');
      navigate(`/file/${r.slug}`);
    } catch (err) { toast.error((err as Error).message || 'Couldn’t save it as a new note. Try again.'); } finally { setSaving(false); }
  };
  const seeTheirs = async () => {
    try {
      const info = await refreshFileInfo(slug);
      setTheirs(parseNote(info.name, await getCachedNoteContent(slug, info.note_rev, !!encrypted)));
    } catch { toast.error('Couldn’t load the other version. Try again.'); }
  };
  const copy = async (p: { title: string; body: string }) => {
    if (await copyText([p.title, p.body].filter((x) => x.trim()).join('\n\n'))) toast.success('Text copied'); else toast.error('Couldn’t copy the text.');
  };

  const mine = edit ?? waiting;
  const leave = guard.leaving && mine && <LeaveNoteDialog text={[mine.title, mine.body].filter((x) => x.trim()).join('\n\n')} onLeave={guard.go} onStay={guard.stay} />;

  // ── Reading ──
  if (!edit || old) {
    const p = old?.parts ?? parts;
    return (
      <div className="vv-card" data-note={old ? 'old' : 'read'}>
        {old ? (
          <Say actions={<>
            <button type="button" className="vv-btn line" onClick={onBack}>Back to now</button>
            <button type="button" className="vv-btn lav" disabled={saving || !!edit} onClick={() => void send({ title: titleOf(old.parts), body: old.parts.body }, rev, true)}><Undo size={17} /><span>{saving ? 'Restoring…' : 'Restore this version'}</span></button>
          </>}><b>Version from {dayTimeIn(old.at)}.</b> The note as it is now stays until you restore this one.</Say>
        ) : waiting && (
          <Say actions={<>
            <button type="button" className="vv-btn line" onClick={() => { void keep(null); setWaiting(null); }}>Discard</button>
            <button type="button" className="vv-btn lav" onClick={() => start(waiting)}>Continue editing</button>
          </>}><b>You have unsaved changes</b> from {clockOrDay(waiting.at)}{kept === 'no' ? '. This browser can’t keep them, so they’re gone if you leave.' : ' on this device.'}</Say>
        )}
        {old && problem && <Say warn alert>{problem.kind === 'changed' ? <><b>This note was just changed in another tab.</b> Nothing was overwritten. Go back to now to see it.</> : <><b>The version wasn’t restored.</b> The note is still as it was. {problem.why}</>}</Say>}
        <div className="vv-bar">
          <span className="what"><FileText size={16} /><b>Note</b>{plural(wordCount(p.body), 'word')}</span>
          <button type="button" className="vv-btn" aria-label="Copy the text" onClick={() => void copy({ title: titleOf(p), body: p.body })}><Copy size={17} /><span className="vv-lbl">Copy</span></button>
          {owner && !old && <button type="button" className="vv-btn ink" onClick={() => start(waiting ?? undefined)}><Pencil size={17} /><span>Edit</span></button>}
        </div>
        <div className="vv-pad">{p.body.trim() || p.named ? <NoteBody title={p.named ? p.title : undefined} body={p.body} /> : <p className="vv-mut">This note is empty.</p>}</div>
        {leave}
      </div>
    );
  }

  // ── Writing ──
  const words = plural(wordCount(edit.body), 'word');
  const cancel = <button type="button" className="vv-btn line" disabled={saving} onClick={close}>Cancel</button>;
  const asNew = <button type="button" className="vv-btn line" disabled={saving || !edit.body.trim()} onClick={() => void saveAsNew()}>Save mine as a new note</button>;
  return (
    <div className="vv-card" data-note="edit">
      {problem?.kind === 'changed' && (
        <Say warn alert actions={<>
          <button type="button" className="vv-btn line" onClick={() => (theirs ? setTheirs(null) : void seeTheirs())}>{theirs ? 'Back to my text' : 'See the other version'}</button>
          {asNew}
          <button type="button" className="vv-btn ink" disabled={saving || !edit.body.trim()} onClick={() => void send(edit, problem.rev)}>Replace it with mine</button>
        </>}><b>This note was changed in another tab</b>{problem.at ? ` at ${clockOrDay(problem.at)}` : ''}. Nothing was overwritten, and your text is still here.</Say>
      )}
      {problem?.kind === 'failed' && (
        <Say warn alert actions={problem.gone ? asNew : undefined}><b>Your changes weren’t saved.</b> {problem.why && `${problem.why} `}{!problem.gone && 'The old note is still there, and '}{kept === 'no' ? 'your text is still here: copy it before you leave.' : `${problem.gone ? 'Your' : 'your'} text is kept on this device.`}</Say>
      )}
      <div className="vv-bar">
        <span className="what"><Pencil size={16} /><b>{theirs ? 'The other version' : 'Editing'}</b></span>
        {!theirs && <PaneSwitch preview={preview} onChange={setPreview} />}
      </div>
      {theirs ? <div className="vv-pad"><NoteBody title={theirs.named ? theirs.title : undefined} body={theirs.body} /></div>
        : preview ? <div className="vv-pad" style={{ minHeight: 420 }}>{edit.body.trim() || edit.title.trim() ? <NoteBody title={edit.title.trim() || undefined} body={edit.body} /> : <p className="vv-mut">Nothing to preview yet.</p>}</div>
        : <>
          <input className="vv-et vv-title" aria-label="Title" placeholder="Untitled note" maxLength={190} value={edit.title} onChange={(e) => change({ title: e.target.value })} />
          <GrowingText className="vv-ed" aria-label="Note text" placeholder="Start writing…" focus value={edit.body} onChange={(body) => change({ body })} />
        </>}
      <div className="vv-foot edit">
        <span>{words}</span>
        <DraftKept kept={dirty ? kept : null} />
        <span className="end">
          {cancel}
          {problem?.kind !== 'changed' && <button type="button" className="vv-btn lav" disabled={saving || !dirty || !edit.body.trim()} onClick={() => void send(edit, edit.base)}>{saving ? 'Saving…' : problem ? 'Try again' : 'Save changes'}</button>}
        </span>
      </div>
      {leave}
    </div>
  );
}
