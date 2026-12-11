import React, { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

/**
 * Upload folder animation, matched to the reference video (3.72 s @ 60 fps).
 *
 * Layers, back to front: ambient shadow, rear panel, internal light, file card,
 * front panel, metallic rim. The card is drawn between the panels, so on drop it
 * really slides behind the front panel instead of fading out.
 *
 * Driven by real events, not a fixed video:
 *   hover        -> 'open'  (rear rises, front tips forward)
 *   drag over    -> 'carry' (file card hovers above the opening)
 *   drop         -> bump `dropKey`: card slides in, light builds/peaks/fades, folder closes
 * Reference timings after a drop: slide 0–490 ms, glow up 490–730, peak 730–970,
 * fade 970–1460, close 1460–1950.
 */
export type FolderMode = 'rest' | 'open' | 'carry';
type Phase = FolderMode | 'drop' | 'glowUp' | 'peak' | 'fade' | 'close';

interface Props {
  mode: FolderMode;
  /** Increment to play the drop sequence (e.g. once per dropped batch). */
  dropKey?: number;
  fileName?: string;
  className?: string;
  /** File-type labels to stack inside the folder, oldest first (e.g. ['PNG', 'TXT']). Newest sits in front. */
  stack?: string[];
}

const EASE = [0.22, 1, 0.36, 1] as const;

const UploadFolder: React.FC<Props> = ({ mode, dropKey = 0, fileName = 'Drop to upload', className = '', stack = [] }) => {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<Phase>(mode);
  const timers = useRef<number[]>([]);
  const sequencing = useRef(false);

  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  // Follow hover/drag state unless a drop sequence is running.
  useEffect(() => { if (!sequencing.current) setPhase(mode); }, [mode]);

  useEffect(() => {
    if (!dropKey) return;
    clear();
    sequencing.current = true;
    const at = (ms: number, p: Phase) => timers.current.push(window.setTimeout(() => setPhase(p), ms));
    setPhase('drop');
    at(490, 'glowUp');
    at(730, 'peak');
    at(970, 'fade');
    at(1460, 'close');
    timers.current.push(window.setTimeout(() => { sequencing.current = false; setPhase('rest'); }, 1950));
    return clear;
  }, [dropKey]);

  useEffect(() => clear, []);

  const open = phase !== 'rest' && phase !== 'close';
  const dur: Record<Phase, number> = { rest: 0.45, open: 0.26, carry: 0.48, drop: 0.48, glowUp: 0.24, peak: 0.24, fade: 0.49, close: 0.49 };
  const t = { duration: reduce ? 0 : dur[phase], ease: EASE };
  const light = phase === 'glowUp' ? 0.55 : phase === 'peak' ? 1 : 0;
  const lit = phase === 'glowUp' ? 0.5 : phase === 'peak' ? 1 : phase === 'fade' ? 0.15 : 0;

  const card =
    phase === 'carry' ? { x: -70, y: 30, rotate: -3, opacity: 1, scale: 1 }
    : phase === 'drop' ? { x: -80, y: 150, rotate: -1, opacity: 1, scale: 0.94 }
    : phase === 'rest' || phase === 'open' ? { x: 150, y: -150, rotate: 10, opacity: 0, scale: 1 }
    : { x: -80, y: 170, rotate: 0, opacity: 0, scale: 0.9 };

  const g = (n: string) => `vbuf-${uid}-${n}`;
  const backPath = 'M92 66 Q92 54 104 54 L158 54 Q166 54 171 59 L186 74 Q191 79 199 79 L340 79 Q352 79 352 91 L352 300 L92 300 Z';
  const frontPath = 'M44 120 Q44 106 58 106 L134 106 Q143 106 149 112 L167 130 Q173 136 182 136 L380 136 Q395 136 394 150 L378 330 L62 330 Z';

  return (
    <svg viewBox="0 0 440 330" className={className} aria-hidden="true" style={{ overflow: 'visible' }}>
      <defs>
        <linearGradient id={g('back')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2b2c31" /><stop offset=".55" stopColor="#1a1b1f" /><stop offset="1" stopColor="#121214" /></linearGradient>
        <linearGradient id={g('front')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2e2f35" /><stop offset=".5" stopColor="#1c1d22" /><stop offset="1" stopColor="#121214" /></linearGradient>
        <linearGradient id={g('lit')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e9e8f5" stopOpacity=".55" /><stop offset=".55" stopColor="#9c9ab0" stopOpacity=".18" /><stop offset="1" stopColor="#121214" stopOpacity="0" /></linearGradient>
        <linearGradient id={g('rim')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".85" /><stop offset=".6" stopColor="#fff" stopOpacity=".12" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <radialGradient id={g('core')} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#fff" /><stop offset=".35" stopColor="#e6e3ff" stopOpacity=".85" /><stop offset="1" stopColor="#cfcaff" stopOpacity="0" /></radialGradient>
        <linearGradient id={g('sheet')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#eeeef3" stopOpacity=".95" /><stop offset=".6" stopColor="#c9c9d3" stopOpacity=".85" /><stop offset="1" stopColor="#9d9daa" stopOpacity=".7" /></linearGradient>
        <radialGradient id={g('halo')} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#d9d5ff" stopOpacity=".35" /><stop offset="1" stopColor="#d9d5ff" stopOpacity="0" /></radialGradient>
        <radialGradient id={g('shadow')} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#000" stopOpacity=".7" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
        <linearGradient id={g('fade')} x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <mask id={g('mask')}><rect x="-200" y="-200" width="840" height="530" fill={`url(#${g('fade')})`} /></mask>
      </defs>

      <ellipse cx="220" cy="300" rx="170" ry="26" fill={`url(#${g('shadow')})`} />
      <motion.ellipse cx="220" cy="128" rx="210" ry="120" fill={`url(#${g('halo')})`} animate={{ opacity: light * 0.9 }} transition={t} />

      <g mask={`url(#${g('mask')})`}>
        <motion.g animate={{ y: open ? -14 : 8 }} transition={t}>
          <path d={backPath} fill={`url(#${g('back')})`} />
          <motion.path d={backPath} fill={`url(#${g('lit')})`} animate={{ opacity: lit }} transition={t} />
          <path d="M92 300 L92 66 Q92 54 104 54 L158 54 Q166 54 171 59 L186 74 Q191 79 199 79 L340 79 Q352 79 352 91 L352 300" fill="none" stroke={`url(#${g('rim')})`} strokeWidth=".8" opacity=".55" />
        </motion.g>

        <motion.ellipse
          cx="222" cy="128" rx="96" ry="20" fill={`url(#${g('core')})`}
          style={{ transformOrigin: '222px 128px', transformBox: 'view-box' }}
          animate={{ opacity: light, scale: 0.6 + light * 0.4 }}
          transition={t}
        />

        {/* Files already in the folder: newest in front, older ones fanned behind. */}
        <motion.g animate={{ y: open ? -10 : 0 }} transition={t}>
          {(() => {
            const shown = stack.slice(-4);
            const extra = stack.length - shown.length;
            const slots = [
              { x: 168, y: 70, r: -2 },
              { x: 216, y: 62, r: 5 },
              { x: 122, y: 58, r: -7 },
              { x: 258, y: 54, r: 9 },
            ];
            return shown.map((label, i) => {
              const depth = shown.length - 1 - i; // 0 = newest (front)
              const slot = slots[depth];
              return (
                <motion.g
                  key={`${stack.length - shown.length + i}-${label}`}
                  initial={reduce ? false : { y: -90, opacity: 0, rotate: slot.r + 8 }}
                  animate={{ y: 0, opacity: 1 - depth * 0.14, rotate: slot.r }}
                  transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 170, damping: 20 }}
                  style={{ transformOrigin: `${slot.x + 44}px ${slot.y + 60}px`, transformBox: 'view-box' }}
                >
                  <g transform={`translate(${slot.x} ${slot.y})`}>
                    <path d="M0 8 a8 8 0 0 1 8 -8 h56 l24 24 v96 a8 8 0 0 1 -8 8 h-72 a8 8 0 0 1 -8 -8 z" fill={`url(#${g('sheet')})`} stroke="rgba(255,255,255,.55)" strokeWidth=".8" />
                    <path d="M64 0 v16 a8 8 0 0 0 8 8 h16" fill="rgba(255,255,255,.18)" stroke="rgba(255,255,255,.45)" strokeWidth=".8" />
                    <text x="12" y="30" fill="#18181c" fontFamily="Inter, sans-serif" fontSize="13" fontWeight="600" letterSpacing=".04em">
                      {label.length > 5 ? label.slice(0, 5) : label}
                    </text>
                    <rect x="12" y="40" width="48" height="3" rx="1.5" fill="rgba(24,24,28,.22)" />
                    <rect x="12" y="48" width="36" height="3" rx="1.5" fill="rgba(24,24,28,.16)" />
                    {depth === shown.length - 1 && extra > 0 && (
                      <g>
                        <rect x="56" y="34" width="30" height="18" rx="9" fill="#18181c" />
                        <text x="71" y="47" textAnchor="middle" fill="#fff" fontFamily="Inter, sans-serif" fontSize="11" fontWeight="600">+{extra}</text>
                      </g>
                    )}
                  </g>
                </motion.g>
              );
            });
          })()}
        </motion.g>

        <motion.g style={{ transformOrigin: '311px 43px', transformBox: 'view-box' }} initial={false} animate={card} transition={{ duration: reduce ? 0 : phase === 'drop' ? 0.48 : 0.52, ease: EASE }}>
          <rect x="236" y="20" width="150" height="46" rx="12" fill="rgba(170,172,188,.42)" stroke="rgba(255,255,255,.35)" strokeWidth=".8" />
          <path d="M252 32 h12 l6 6 v16 a2 2 0 0 1 -2 2 h-16 a2 2 0 0 1 -2 -2 v-20 a2 2 0 0 1 2 -2 z" fill="#d9dae2" />
          <text x="280" y="48" fill="rgba(255,255,255,.78)" fontFamily="Inter, sans-serif" fontSize="12.5">
            {fileName.length > 15 ? fileName.slice(0, 14) + '…' : fileName}
          </text>
        </motion.g>

        <motion.g
          style={{ transformOrigin: '220px 330px', transformBox: 'view-box', transformPerspective: 700 }}
          animate={{ rotateX: open ? -9 : 0, scaleX: open ? 1.035 : 1 }}
          transition={t}
        >
          <path d={frontPath} fill={`url(#${g('front')})`} />
          <motion.path d={frontPath} fill={`url(#${g('lit')})`} animate={{ opacity: lit }} transition={t} />
          <path d="M62 330 L44 120 Q44 106 58 106 L134 106 Q143 106 149 112 L167 130 Q173 136 182 136 L380 136 Q395 136 394 150 L378 330" fill="none" stroke={`url(#${g('rim')})`} strokeWidth="1.1" />
        </motion.g>
      </g>
    </svg>
  );
};

export default UploadFolder;
