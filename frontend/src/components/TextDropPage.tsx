import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Clock } from 'lucide-react';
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

const TextDropPage: React.FC<TextDropPageProps> = ({ onPageChange, onFileAdd, theme, user, triggerLoginModal }) => {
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

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="min-h-screen p-6 md:p-12 bg-white dark:bg-black"
    >
      <div className="max-w-4xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
        >
          <h1 className="text-4xl font-light text-gray-900 dark:text-white mb-2" style={{ fontFamily: 'Playfair Display, serif' }}>
            Create Note
          </h1>
          <p className="text-gray-600 dark:text-gray-400 mb-12">
            Write your thoughts, ideas, or any text you want to save.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="space-y-6 mb-8"
        >
          <div>
            <label className="block text-gray-900 dark:text-white text-sm font-medium mb-2">
              Title (optional)
            </label>
            <motion.input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Give your note a title..."
              className="w-full bg-white dark:bg-black border border-gray-200 dark:border-white/10 rounded-xl px-4 py-3 text-gray-900 dark:text-white placeholder-gray-500 focus:border-gray-400 dark:focus:border-white/20 focus:outline-none transition-colors"
              style={{ fontFamily: 'Inter, sans-serif' }}
              whileFocus={{ scale: 1.01 }}
            />
          </div>

          <div>
            <label className="block text-gray-900 dark:text-white text-sm font-medium mb-2">
              Content
            </label>
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Start writing..."
              rows={4}
              className="w-full bg-white dark:bg-black border border-gray-200 dark:border-white/10 rounded-xl px-6 py-4 text-gray-900 dark:text-white placeholder-gray-500 focus:border-gray-400 dark:focus:border-white/20 focus:outline-none resize-none overflow-hidden transition-colors"
              style={{ fontFamily: 'Inter, sans-serif', fontSize: '16px', lineHeight: '1.6', minHeight: '140px' }}
            />
          </div>

          {/* Expiry Section */}
          <div className="border border-gray-200 dark:border-white/10 rounded-2xl p-5 bg-transparent transition-all">
            <AnimatePresence initial={false} mode="wait">
              {!showExpiryInput ? (
                <motion.button
                  key="expiry-button"
                  type="button"
                  onClick={() => {
                    setShowExpiryInput(true);
                    handlePresetClick('7d', 7 * 24 * 60 * 60 * 1000);
                  }}
                  className="flex items-center gap-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-all bg-transparent text-sm font-semibold w-full text-left focus:outline-none"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <Clock size={16} />
                  <span>Add Expiry</span>
                </motion.button>
              ) : (
                <motion.div
                  key="expiry-input"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="space-y-3 overflow-hidden"
                >
                  <div className="flex justify-between items-center">
                    <label className="text-gray-900 dark:text-white text-sm font-semibold">
                      Expiry
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setShowExpiryInput(false);
                        setSelectedPreset('none');
                        setCustomExpiryDate('');
                      }}
                      className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
                    >
                      Remove
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {presets.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => handlePresetClick(preset.value)}
                        className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${
                          selectedPreset === preset.value
                            ? 'bg-gray-900 dark:bg-white text-white dark:text-black border-transparent'
                            : 'bg-transparent border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-400 hover:border-gray-400 dark:hover:border-white/20'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {selectedPreset === 'custom' && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="mt-3"
                    >
                      <input
                        type="datetime-local"
                        value={customExpiryDate}
                        min={getMinDateTimeString()}
                        onChange={(e) => setCustomExpiryDate(e.target.value)}
                        className="w-full bg-transparent border border-gray-200 dark:border-white/10 rounded-xl px-5 py-3.5 text-base text-gray-900 dark:text-white placeholder-gray-500 focus:border-gray-400 dark:focus:border-white/20 focus:outline-none transition-colors"
                      />
                    </motion.div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>

        <motion.button
          onClick={handleSave}
          disabled={!content.trim() || saving}
          className="w-full bg-gray-900 dark:bg-white text-white dark:text-black py-4 rounded-xl font-semibold text-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          whileHover={!content.trim() || saving ? {} : {
            scale: 1.02,
            boxShadow: theme === 'dark'
              ? '0 0 30px rgba(255, 255, 255, 0.3)'
              : '0 0 30px rgba(0, 0, 0, 0.3)'
          }}
          whileTap={{ scale: 0.98 }}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
        >
          {saving ? (
            <div className="flex items-center justify-center space-x-2">
              <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" />
              <span>Saving...</span>
            </div>
          ) : (
            'Save Note'
          )}
        </motion.button>
      </div>
    </motion.div>
  );
};

export default TextDropPage;