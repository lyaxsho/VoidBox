import { useEffect, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import FadeContent from './approved/FadeContent/FadeContent';
import { AlertTriangle, X } from './icons';
import './modals.css';

/** Tracks the app theme (the `dark` class on <html>) for components that take explicit colours. */
export function useIsDark() {
  const read = () => document.documentElement.classList.contains('dark');
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** Matte panel shared by the Account, Sign-in and Link Telegram modals: scale-in + FadeContent. */
export function ModalPanel({ children, className = '' }: { children: ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className={'vbm-panel ' + className}
      initial={reduced ? false : { scale: 0.97 }}
      animate={{ scale: 1 }}
      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
    >
      <FadeContent trigger="mount" duration={0.22} initialOpacity={0}>{children}</FadeContent>
    </motion.div>
  );
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="vbm-x" aria-label="Close" onClick={onClick}><X size={16} /></button>;
}

export function FieldError({ id, children, center = false }: { id?: string; children: ReactNode; center?: boolean }) {
  return (
    <p id={id} role="alert" className="vbm-err" style={center ? { justifyContent: 'center', textAlign: 'center' } : undefined}>
      <AlertTriangle size={14} /><span>{children}</span>
    </p>
  );
}

/**
 * Focus an element once it can take focus. The dialog grabs focus when it opens, and FadeContent
 * keeps content `visibility: hidden` for its first frames, where focus() silently does nothing.
 * Returns a cancel function.
 */
export function focusSoon(get: () => HTMLElement | null | undefined, tries = 30) {
  let n = 0;
  let timer: ReturnType<typeof setTimeout>;
  const run = () => {
    const el = get();
    if (el) {
      el.focus({ preventScroll: true });
      if (document.activeElement === el) return;
    }
    if (n++ < tries) timer = setTimeout(run, 40);
  };
  timer = setTimeout(run, 0);
  return () => clearTimeout(timer);
}

/** Seconds countdown for resend buttons. */
export function useCountdown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  return [left, setLeft] as const;
}

export const formatCountdown = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** CodeSlots colours for the current theme: charcoal slots, filled digits in lavender. */
export function codeSlotColors(dark: boolean) {
  return dark
    ? { accentColor: '#c4bcf4', inkColor: '#f2f2f2', slotColor: '#1c1c1f', digitColor: '#0f0c1a', dangerColor: '#f04438' }
    : { accentColor: '#cfc8f7', inkColor: '#171717', slotColor: '#ececef', digitColor: '#0f0c1a', dangerColor: '#d92d20' };
}
