import { PrimaryAction } from './approved/controls';
import React, { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Clock, FolderOpen, Lock } from './icons';
import { onLeaveAccount, sameAccount } from '../lib/account';
import { uploadNote } from '../lib/api';
import { readDraft, sealedKey, takePasted, writeDraft } from '../lib/noteDraft';
import { useFolders } from '../lib/folders';
import { engine, requireVault, useVault } from '../lib/vault';
import { guardSignOut, type UnsavedNote } from '../lib/signOutGuard';
import { useLeaveGuard } from '../lib/leaveGuard';
import { wordCount } from '../lib/noteText';
import { plural } from '../lib/plural';
import LeaveNoteDialog from './LeaveNoteDialog';
import { DraftKept, NoteBody, PaneSwitch, type Kept } from './NoteCard';
import { EXPIRY_PRESETS as presets, EXPIRY_WORDS, getMinDateTimeString } from '../lib/expiryUtils';

interface TextDropPageProps {
  /** Where the note was started; null = My Drops. */
  folderId: string | null;
  onSaved: (folderId: string | null) => void;
  onFileAdd: (file: { name: string; type: 'note'; content: string; slug?: string }) => void;
  theme: 'dark' | 'light';
  user?: any;
  triggerLoginModal?: () => void;
}

/** Refused before anything was sent; the message says why. */
class NotSaved extends Error {}

type Preset = 'none' | '15m' | '1h' | '1d' | '7d' | '30d' | 'custom';
interface Draft { title: string; content: string; showExpiry: boolean; preset: Preset; custom: string }

const TextDropPage: React.FC<TextDropPageProps> = ({ folderId, onSaved, onFileAdd, user, triggerLoginModal, theme }) => {
  // The draft survives leaving the page, a failed save or a reload.
  const [initial] = useState(() => (folderId ? null : readDraft<Draft>(user?.id)));
  const [title, setTitle] = useState(initial?.title ?? '');
  const [content, setContent] = useState(initial?.content ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [showExpiryInput, setShowExpiryInput] = useState(initial?.showExpiry ?? false);
  const [selectedPreset, setSelectedPreset] = useState<Preset>(initial?.preset ?? 'none');
  const [customExpiryDate, setCustomExpiryDate] = useState(initial?.custom ?? '');
  const [preview, setPreview] = useState(false);
  const [kept, setKept] = useState<Kept>(null);
  const savedRef = useRef(false);
  const savingRef = useRef(false);

  const tree = useFolders();
  const folder = folderId ? tree.byId.get(folderId) : undefined;
  const encrypted = !!folder?.encrypted;
  const { status: vaultStatus } = useVault();
  /** The stored draft is on screen (or there was none), so it may be written over. */
  const draftRead = useRef(!folderId);
  const showDraft = (d: Draft | null) => {
    draftRead.current = true;
    if (!d) return;
    setTitle(d.title); setContent(d.content); setShowExpiryInput(d.showExpiry); setSelectedPreset(d.preset); setCustomExpiryDate(d.custom);
  };
  const empty = !title.trim() && !content.trim();
  const emptyRef = useRef(empty);
  emptyRef.current = empty;
  // A note in an ordinary folder shares the usual draft.
  useEffect(() => { if (folder && !encrypted && !draftRead.current) { if (emptyRef.current) showDraft(readDraft<Draft>(user?.id)); else draftRead.current = true; } }, [folder, encrypted]);
  // Encrypted folder: unlocked first, so the draft can be read and kept sealed while writing.
  useEffect(() => {
    if (!encrypted || !user) return;
    if (vaultStatus !== 'open') { void requireVault().catch(() => {}); return; }
    if (draftRead.current || savingRef.current) return;
    if (!localStorage.getItem(sealedKey(user.id))) { draftRead.current = true; return; }
    if (!emptyRef.current) return;
    let live = true;
    void (async () => {
      const raw = localStorage.getItem(sealedKey(user.id));
      const d = raw ? JSON.parse(await (await engine()).openDraft(JSON.parse(raw))) as Draft : null;
      if (live && emptyRef.current) showDraft(d);
    })().catch(() => { /* locked again, or not readable: left as it is */ });
    return () => { live = false; };
  }, [encrypted, vaultStatus, user?.id]);
  // Pasted on the Upload page. It waits for the draft, so neither replaces the other.
  useEffect(() => {
    if (!draftRead.current || (folderId && !folder)) return;
    const text = takePasted();
    if (text) setContent((c) => [c, text].filter((x) => x.trim()).join('\n\n'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId, folder?.id, vaultStatus, title, content]);
  // Locked while it was open: the text leaves the screen, unless its last words aren't in the sealed draft yet.
  const sealedText = useRef('');
  const wasOpen = useRef(false);
  useEffect(() => {
    if (vaultStatus === 'open') { wasOpen.current = true; return; }
    if (!encrypted || !wasOpen.current) return;
    wasOpen.current = false;
    if (savingRef.current || !sealedText.current || sealedText.current !== JSON.stringify([title, content])) return;
    draftRead.current = false; sealedText.current = '';
    setTitle(''); setContent('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encrypted, vaultStatus]);

  const unkept = useRef(false);
  const locked = encrypted && vaultStatus !== 'open';
  const guard = useLeaveGuard(!empty && (kept === 'no' || locked));
  /** What is on screen but not kept yet: written when the page or the account is left before its turn comes. */
  const keepNow = useRef<(() => void) | null>(null);
  useEffect(() => {
    const flush = () => { keepNow.current?.(); keepNow.current = null; };
    const off = onLeaveAccount(flush);
    // Text that can't be kept (its encrypted folder is locked) or isn't yet: the browser asks before closing.
    const ask = (e: BeforeUnloadEvent) => { flush(); if (unkept.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', ask);
    return () => { off(); flush(); window.removeEventListener('beforeunload', ask); };
  }, []);
  // Signed in with a note on screen, and this account kept another one: both stay, one under the other.
  const writer = useRef(user?.id);
  useEffect(() => {
    if (writer.current || !user?.id) return;
    writer.current = user.id;
    const kept = folderId ? null : readDraft<Draft>(user.id);
    if (!kept || (kept.title === title && kept.content === content)) return;
    if (emptyRef.current) showDraft(kept);
    else setContent([content, kept.title, kept.content].filter((t) => t.trim()).join('\n\n'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  useEffect(() => {
    if (savedRef.current || (folderId && !folder)) return;
    unkept.current = Boolean(title.trim() || content.trim());
    const draft: Draft | null = unkept.current ? { title, content, showExpiry: showExpiryInput, preset: selectedPreset, custom: customExpiryDate } : null;
    const keepPlain = () => { if (draftRead.current && !savedRef.current) {
      const ok = writeDraft(user?.id, draft);
      unkept.current = !ok && !!draft;
      setKept(!draft ? null : !ok ? 'no' : user?.id ? 'yes' : 'tab');
    } };
    if (!encrypted) keepNow.current = keepPlain;
    const timer = setTimeout(async () => {
      if (!draftRead.current) return;
      keepNow.current = null;
      if (!encrypted) return keepPlain();
      try {
        if (!draft) { setKept(null); return void localStorage.removeItem(sealedKey(user?.id)); }
        const same = sameAccount();
        const value = await (await engine()).sealDraft(JSON.stringify(draft));
        if (!value) setKept(null);
        if (!value || savedRef.current || !same()) return;
        localStorage.setItem(sealedKey(user?.id), JSON.stringify(value));
        sealedText.current = JSON.stringify([title, content]);
        unkept.current = false;
        setKept('yes');
      } catch { setKept('no'); /* storage full or blocked */ }
    }, 400);
    return () => clearTimeout(timer);
  }, [title, content, showExpiryInput, selectedPreset, customExpiryDate, folderId, folder?.id, encrypted, user?.id]);

  // Signing out with a note for an encrypted folder: sealed if that still works, else they are asked first.
  const beforeSignOut = useRef<() => Promise<UnsavedNote | null>>(async () => null);
  beforeSignOut.current = async () => {
    if (!user || !encrypted || !folder || savedRef.current || empty || sealedText.current === JSON.stringify([title, content])) return null;
    if (draftRead.current) {
      const draft: Draft = { title, content, showExpiry: showExpiryInput, preset: selectedPreset, custom: customExpiryDate };
      const value = vaultStatus === 'open' && await Promise.race([engine().then((v) => v.sealDraft(JSON.stringify(draft))).catch(() => null), new Promise<null>((r) => setTimeout(r, 3000, null))]);
      try { if (value) { localStorage.setItem(sealedKey(user.id), JSON.stringify(value)); return null; } } catch { /* full or blocked */ }
    }
    return {
      title: title.trim(), text: [title, content].filter((t) => t.trim()).join('\n\n'), folder: folder.name, locked: vaultStatus !== 'open',
      save: async () => (await requireVault() ? handleSave(true) : null),
    };
  };
  useEffect(() => guardSignOut(() => beforeSignOut.current()), []);

  const handlePresetClick = (presetValue: string) => {
    setSelectedPreset(presetValue as any);
    if (presetValue === 'custom') {
      setCustomExpiryDate(getMinDateTimeString());
    } else {
      setCustomExpiryDate('');
    }
  };

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(ta.scrollHeight, 140)}px`;
  }, [content, preview]);

  /** Says what went wrong, or '' once it is saved. `any`: a title alone will do. */
  const handleSave = async (any = false): Promise<string> => {
    if (!user && triggerLoginModal) {
      triggerLoginModal();
      return '';
    }
    if (content.trim() || (any && title.trim())) {
      setSaving(true);
      savingRef.current = true;
      setSaveError('');
      let release: (() => void) | undefined;
      try {
        // Which folder, and whether it is encrypted, is settled before any text leaves this device.
        const home = folderId ? folder ?? (await tree.refresh()).find((f) => f.id === folderId) : undefined;
        if (folderId && !home) throw new NotSaved('This note’s folder no longer exists, so it wasn’t saved. Copy the text, open another folder and start the note there.');
        if (home?.encrypted) {
          if (!await requireVault()) throw new NotSaved('Not saved: this folder is encrypted and locked. Unlock it to save the note here.');
          release = (await engine()).hold();
        }
        const options: any = {};
        if (user?.id) options.user_id = user.id;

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

        if (home) options.folder_id = home.id;
        if (home?.encrypted) options.encrypted = true;

        const response = await uploadNote(title, content, options);
        savedRef.current = true;
        unkept.current = false; keepNow.current = null; guard.release();
        if (draftRead.current) { if (home?.encrypted) localStorage.removeItem(sealedKey(user?.id)); else writeDraft(user?.id, null); }
        onFileAdd({
          name: response.file.name,
          type: 'note',
          content: content,
          slug: response.slug,
        });
        setTitle('');
        setContent('');
        setShowExpiryInput(false);
        setSelectedPreset('none');
        setCustomExpiryDate('');
        setSaving(false);
        onSaved(home?.id ?? null);
        return '';
      } catch (err) {
        const reason = String((err as Error)?.message || '');
        const why = err instanceof NotSaved || (err as any)?.code ? reason
          : !navigator.onLine || /failed to fetch|network/i.test(reason)
          ? `You’re offline, so the note wasn’t saved. ${kept === 'no' ? 'Copy the text before you leave, or try' : 'It’s kept on this device: try'} again when you’re back online.`
          : `The server couldn’t save your note right now. ${kept === 'no' ? 'Copy the text before you leave, or try' : 'Your text is kept on this device: try'} again in a moment.`;
        setSaveError(why);
        setSaving(false);
        return why;
      } finally { savingRef.current = false; release?.(); }
    }
    return '';
  };

  const panel = 'rounded-[22px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="min-h-screen px-5 md:px-12 py-6 sm:py-8 xl:py-10 text-black dark:text-white"
    >
      <div className="max-w-[1180px] mx-auto flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <span className="text-[16px] text-black/70 dark:text-white/75">New note</span>
          <h1 className="font-serif font-normal text-[38px] sm:text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Write it down.</h1>
          <p className="text-[16px] text-black/55 dark:text-white/55">Text, links and snippets, kept in your vault like any other drop.</p>
          {folder && (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[13.5px] text-black/70 dark:text-white/70">
              {encrypted ? <Lock size={15} className="shrink-0 text-[#5d52c4] dark:text-[#cfc9ff]" /> : <FolderOpen size={15} className="shrink-0" />}
              <span className="min-w-0 [overflow-wrap:anywhere]">Saves in <b className="font-medium text-black dark:text-white">{folder.name}</b>{encrypted && (vaultStatus === 'open' ? ', encrypted on this device first' : ', which is locked')}</span>
              {encrypted && vaultStatus !== 'open' && <button type="button" onClick={() => void requireVault().catch(() => {})} className="h-8 rounded-[10px] border border-black/15 px-3 text-[12.5px] font-medium text-black hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white dark:hover:bg-white/[0.06]">Unlock</button>}
            </p>
          )}
        </header>

        <section className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-start">
          <div className={`${panel} rounded-[28px] flex flex-col min-w-0`}>
            <div className="vv-bar">
              <span className="what"><DraftKept kept={empty ? null : kept} /></span>
              <PaneSwitch preview={preview} onChange={setPreview} />
            </div>
            {preview ? (
              <div className="vv-pad min-h-[440px]">{empty ? <p className="vv-mut">Nothing to preview yet.</p> : <NoteBody title={title.trim() || undefined} body={content} />}</div>
            ) : <>
            <label className="sr-only" htmlFor="vb-note-title">Title (optional)</label>
            <input
              id="vb-note-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Untitled note"
              className="w-full min-w-0 bg-transparent border-0 px-5 sm:px-7 pt-6 sm:pt-7 pb-2 font-serif text-[26px] sm:text-[30px] leading-tight tracking-[-0.015em] placeholder-black/30 dark:placeholder-white/30 focus:outline-none"
            />
            <label className="sr-only" htmlFor="vb-note-body">Content</label>
            <textarea
              id="vb-note-body"
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Start writing…"
              rows={12}
              className="w-full min-w-0 bg-transparent border-0 px-5 sm:px-7 pb-6 sm:pb-7 text-[16px] leading-[1.65] placeholder-black/35 dark:placeholder-white/35 focus:outline-none resize-none overflow-hidden"
              style={{ minHeight: '360px' }}
            />
            </>}
            <div className="flex items-center justify-between px-5 sm:px-7 py-3.5 border-t border-black/[0.06] dark:border-white/[0.06] text-[13px] text-black/50 dark:text-white/50 tabular">
              <span>{plural(wordCount(content), 'word')}</span>
              <span>{content.length} characters</span>
            </div>
          </div>

          <aside className="flex flex-col gap-3.5" aria-label="Note settings">
            <div className={`${panel} p-[18px] flex flex-col gap-3`}>
              <div className="flex items-center gap-3">
                <Clock size={18} />
                <span className="font-medium text-[15.5px]">Delete note after</span>
                {showExpiryInput && (
                  <button type="button" className="ml-auto text-[13px] text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white"
                    onClick={() => { setShowExpiryInput(false); setSelectedPreset('none'); setCustomExpiryDate(''); }}>Keep forever</button>
                )}
              </div>
              {!showExpiryInput ? (
                <button type="button" onClick={() => { setShowExpiryInput(true); handlePresetClick('7d'); }}
                  className="self-start h-10 px-3.5 rounded-full border border-black/12 dark:border-white/12 text-[13.5px] text-black/75 dark:text-white/80 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
                  Never · choose a time
                </button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {presets.map((preset) => (
                    <button key={preset.value} type="button" aria-pressed={selectedPreset === preset.value} onClick={() => handlePresetClick(preset.value)}
                      className={`h-10 px-3.5 rounded-full border text-[13.5px] transition-colors ${selectedPreset === preset.value
                        ? 'border-[#cfc9ff]/50 bg-gradient-to-b from-[#cfc9ff]/[0.22] to-[#cfc9ff]/[0.06] text-black dark:text-white'
                        : 'border-black/10 dark:border-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white'}`}>
                      {EXPIRY_WORDS[preset.value]}
                    </button>
                  ))}
                </div>
              )}
              {showExpiryInput && selectedPreset === 'custom' && (
                <input type="datetime-local" aria-label="Delete on" value={customExpiryDate} min={getMinDateTimeString()}
                  onChange={(e) => setCustomExpiryDate(e.target.value)}
                  className="h-11 rounded-[13px] border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] px-3.5 text-[14px]" />
              )}
            </div>

            {/* Phones/tablets: the Save action floats above the fixed bottom nav (or the keyboard while typing). */}
            <div onMouseDown={(e) => e.preventDefault() /* keeps the text focused: losing it moves this bar, and the tap would miss */} className="flex flex-col gap-2 max-lg:fixed max-lg:inset-x-4 max-lg:z-30 max-lg:bottom-[calc(env(safe-area-inset-bottom)+84px)] [html.vb-typing_&]:max-lg:bottom-[calc(env(safe-area-inset-bottom)+12px)] max-lg:rounded-[30px] max-lg:p-1.5 max-lg:bg-white/80 max-lg:dark:bg-black/70 max-lg:backdrop-blur-xl max-lg:shadow-[0_10px_30px_-12px_rgba(0,0,0,0.35)]">
              <PrimaryAction type="button" onClick={() => void handleSave()} disabled={!content.trim() || saving} className="w-full"
                style={theme === 'light' ? (!content.trim() || saving
                  ? { background: '#ececf0', color: 'rgba(0,0,0,0.42)', boxShadow: 'none', opacity: 1 }
                  : { background: 'linear-gradient(180deg,#7a6be6 0%,#5646c9 100%)', color: '#fff' }) : undefined}>
                {saving ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    Saving…
                  </span>
                ) : saveError ? 'Try again' : 'Save note'}
              </PrimaryAction>
              {saveError && (
                <p role="alert" className="text-[13.5px] leading-snug text-[#b4414f] dark:text-[#ff8a95] px-3 pb-1">{saveError}</p>
              )}
            </div>
            <p className="text-[13px] text-black/50 dark:text-white/50 px-1">Notes are stored like files: open them from My Drops, share the link, or move them into a folder.</p>
            <div aria-hidden className="lg:hidden h-24" />
          </aside>
        </section>
      </div>
      {guard.leaving && <LeaveNoteDialog locked={locked} text={[title, content].filter((t) => t.trim()).join('\n\n')} onLeave={guard.go} onStay={guard.stay} />}
    </motion.div>
  );
};

export default TextDropPage;
