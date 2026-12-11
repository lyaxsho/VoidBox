import { PrimaryAction } from './approved/controls';
import React, { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Clock } from './icons';
import { PageType } from '../types';
import { uploadNote } from '../lib/api';
import { EXPIRY_PRESETS as presets, getMinDateTimeString } from '../lib/expiryUtils';

interface TextDropPageProps {
  onPageChange: (page: PageType) => void;
  onFileAdd: (file: { name: string; type: 'note'; content: string; slug?: string }) => void;
  theme: 'dark' | 'light';
  user?: any;
  triggerLoginModal?: () => void;
}

const TextDropPage: React.FC<TextDropPageProps> = ({ onPageChange, onFileAdd, user, triggerLoginModal }) => {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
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

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(ta.scrollHeight, 140)}px`;
  }, [content]);

  const handleSave = async () => {
    if (!user && triggerLoginModal) {
      triggerLoginModal();
      return;
    }
    if (content.trim()) {
      setSaving(true);
      try {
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

        const response = await uploadNote(title, content, options);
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
        onPageChange('library');
      } catch (err) {
        alert('Note upload failed.');
        setSaving(false);
      }
    }
  };

  const panel = 'rounded-[22px] border border-black/[0.08] dark:border-white/[0.09] bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]';
  const words = content.trim() ? content.trim().split(/\s+/).length : 0;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="min-h-screen px-5 sm:px-8 xl:px-12 py-8 xl:py-10 text-black dark:text-white"
    >
      <div className="max-w-[1180px] mx-auto flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <span className="text-[16px] text-black/70 dark:text-white/75">New note</span>
          <h1 className="font-serif font-normal text-[44px] xl:text-[60px] leading-[1.02] tracking-[-0.025em]">Write it down.</h1>
          <p className="text-[16px] text-black/55 dark:text-white/55">Text, links and snippets, kept in your vault like any other drop.</p>
        </header>

        <section className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-start">
          <div className={`${panel} rounded-[28px] flex flex-col`}>
            <label className="sr-only" htmlFor="vb-note-title">Title (optional)</label>
            <input
              id="vb-note-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Untitled note"
              className="bg-transparent border-0 px-7 pt-7 pb-2 font-serif text-[30px] leading-tight tracking-[-0.015em] placeholder-black/30 dark:placeholder-white/30 focus:outline-none"
            />
            <label className="sr-only" htmlFor="vb-note-body">Content</label>
            <textarea
              id="vb-note-body"
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Start writing…"
              rows={12}
              className="bg-transparent border-0 px-7 pb-7 text-[16px] leading-[1.65] placeholder-black/35 dark:placeholder-white/35 focus:outline-none resize-none overflow-hidden"
              style={{ minHeight: '360px' }}
            />
            <div className="flex items-center justify-between px-7 py-3.5 border-t border-black/[0.06] dark:border-white/[0.06] text-[13px] text-black/50 dark:text-white/50 tabular">
              <span>{words} {words === 1 ? 'word' : 'words'}</span>
              <span>{content.length} characters</span>
            </div>
          </div>

          <aside className="flex flex-col gap-3.5" aria-label="Note settings">
            <div className={`${panel} p-[18px] flex flex-col gap-3`}>
              <div className="flex items-center gap-3">
                <Clock size={18} />
                <span className="font-medium text-[15.5px]">Delete after</span>
                {showExpiryInput && (
                  <button type="button" className="ml-auto text-[13px] text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white"
                    onClick={() => { setShowExpiryInput(false); setSelectedPreset('none'); setCustomExpiryDate(''); }}>Keep forever</button>
                )}
              </div>
              {!showExpiryInput ? (
                <button type="button" onClick={() => { setShowExpiryInput(true); handlePresetClick('7d'); }}
                  className="self-start h-9 px-3.5 rounded-full border border-black/12 dark:border-white/12 text-[13.5px] text-black/75 dark:text-white/80 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
                  Never · add expiry
                </button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {presets.map((preset) => (
                    <button key={preset.value} type="button" aria-pressed={selectedPreset === preset.value} onClick={() => handlePresetClick(preset.value)}
                      className={`h-9 px-3.5 rounded-full border text-[13.5px] transition-colors ${selectedPreset === preset.value
                        ? 'border-[#cfc9ff]/50 bg-gradient-to-b from-[#cfc9ff]/[0.22] to-[#cfc9ff]/[0.06] text-black dark:text-white'
                        : 'border-black/10 dark:border-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white'}`}>
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
              {showExpiryInput && selectedPreset === 'custom' && (
                <input type="datetime-local" aria-label="Custom expiry" value={customExpiryDate} min={getMinDateTimeString()}
                  onChange={(e) => setCustomExpiryDate(e.target.value)}
                  className="h-11 rounded-[13px] border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] px-3.5 text-[14px]" />
              )}
            </div>

            <PrimaryAction type="button" onClick={handleSave} disabled={!content.trim() || saving} className="w-full">
              {saving ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  Saving…
                </span>
              ) : 'Save note'}
            </PrimaryAction>
            <p className="text-[13px] text-black/50 dark:text-white/50 px-1">Notes are stored like files: open them from My Drops, share the link, or move them into a folder.</p>
          </aside>
        </section>
      </div>
    </motion.div>
  );
};

export default TextDropPage;
