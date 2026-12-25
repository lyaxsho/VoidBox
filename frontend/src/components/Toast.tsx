import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, X, AlertTriangle, Info } from './icons';
import Glass from './Glass';

export type ToastKind = 'success' | 'error' | 'info' | 'warn';
interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  duration: number;
  detail?: string;
  action?: { label: string; run: () => void };
}
type Extra = Pick<Toast, 'detail' | 'action'>;

interface ToastCtx {
  toast: (message: string, opts?: { kind?: ToastKind; duration?: number }) => void;
  success: (message: string, duration?: number, extra?: Extra) => void;
  error: (message: string, duration?: number) => void;
  info: (message: string, duration?: number) => void;
}

const Ctx = createContext<ToastCtx | null>(null);

export function useToast(): ToastCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useToast must be used inside <ToastProvider>');
  return v;
}

// Monochrome; only errors carry the danger colour (on the icon, not the whole toast).
const kindStyles: Record<ToastKind, { icon: React.ReactNode; tone: string }> = {
  success: { icon: <Check size={15} strokeWidth={2} />, tone: 'bg-black text-white dark:bg-white dark:text-black' },
  error: { icon: <X size={15} strokeWidth={2} />, tone: 'bg-danger text-white' },
  warn: { icon: <AlertTriangle size={15} />, tone: 'bg-black/[0.07] text-black dark:bg-white/[0.12] dark:text-white' },
  info: { icon: <Info size={15} />, tone: 'bg-black/[0.07] text-black dark:bg-white/[0.12] dark:text-white' },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const idRef = useRef(0);

  const push = useCallback((message: string, opts?: { kind?: ToastKind; duration?: number } & Extra) => {
    const id = ++idRef.current;
    const t: Toast = { id, kind: opts?.kind || 'info', message, duration: opts?.duration ?? 2800, detail: opts?.detail, action: opts?.action };
    setToasts((prev) => [...prev, t]);
    if (t.duration > 0) {
      setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), t.duration);
    }
  }, []);

  const value: ToastCtx = {
    toast: push,
    success: (m, d, extra) => push(m, { kind: 'success', duration: d, ...extra }),
    error: (m, d) => push(m, { kind: 'error', duration: d ?? 4000 }),
    info: (m, d) => push(m, { kind: 'info', duration: d }),
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="vb-above-bar fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 lg:left-auto lg:translate-x-0 lg:right-6 z-[100000] flex flex-col items-center lg:items-end gap-2 pointer-events-none"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const s = kindStyles[t.kind];
            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: 6, filter: 'blur(4px)' }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                className="pointer-events-auto max-w-[min(92vw,26rem)]"
              >
                <Glass radius={999} bezel={16} strength={30} className="flex items-center gap-3 pl-2 pr-2 py-2 text-sm text-black dark:text-white">
                <div className="flex items-center gap-3">
                <span className={`flex items-center justify-center w-7 h-7 rounded-full shrink-0 ${s.tone}`}>{s.icon}</span>
                <span className="flex-1 min-w-0 leading-snug [overflow-wrap:anywhere]">{t.message}{t.detail && <span className="block text-[12.5px] text-black/60 dark:text-white/60">{t.detail}</span>}</span>
                {t.action && <button type="button" className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 font-medium text-[#5d52c4] hover:bg-black/[0.05] dark:text-[#cfc9ff] dark:hover:bg-white/10"
                  onClick={() => { t.action!.run(); setToasts((prev) => prev.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
                <button
                  onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                  className="p-1.5 rounded-full text-black/40 hover:text-black hover:bg-black/[0.06] dark:text-white/40 dark:hover:text-white dark:hover:bg-white/10"
                  aria-label="Dismiss"
                >
                  <X size={13} />
                </button>
                </div>
                </Glass>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
};
