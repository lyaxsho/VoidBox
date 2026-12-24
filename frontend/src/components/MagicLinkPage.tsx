import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { XCircle } from './icons';

/** Emailed links of this kind were replaced by codes. Opening one never signs this browser in to any account. */
export default function MagicLinkPage() {
  // The token does nothing any more; keep it out of the history and of what gets copied.
  useEffect(() => { window.history.replaceState(window.history.state, '', window.location.pathname); }, []);

  return (
    <div className="min-h-screen bg-white dark:bg-black flex items-center justify-center p-6">
      <motion.div
        initial={{ scale: 0.96, opacity: 0, y: 8 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 30 }}
        className="vb-glass-strong rounded-2xl w-full max-w-sm p-10 text-center"
        style={{ fontFamily: 'Inter, sans-serif' }}
      >
        <XCircle size={36} className="mx-auto mb-5 text-neutral-500" />
        <h2 className="text-2xl font-normal text-neutral-900 dark:text-white mb-2">
          Sign-in failed
        </h2>
        <p className="text-sm text-neutral-500 dark:text-neutral-500 mb-6">This link has expired. Sign in with your email and we will send you a code.</p>
        <motion.button
          onClick={() => { window.location.href = '/'; }}
          className="w-full py-3 rounded-xl border border-neutral-200 dark:border-white/10 text-neutral-700 dark:text-neutral-300 text-sm font-medium"
          whileTap={{ scale: 0.98 }}
          whileHover={{ scale: 1.01 }}
        >
          Back to home
        </motion.button>
      </motion.div>
    </div>
  );
}
