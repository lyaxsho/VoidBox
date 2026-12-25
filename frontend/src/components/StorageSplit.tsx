import React from 'react';
import { motion } from 'framer-motion';
import { formatSize } from './DropsList';

const EASE = [0.22, 1, 0.36, 1] as const;
const R = 2 * Math.PI * 68;

export interface StoragePart { label: string; bytes: number; color: string }

/** What is stored, as a ring and its legend. They stay side by side: the ring shrinks on phones instead of wrapping. */
export default function StorageSplit({ parts, drops, small = false }: { parts: StoragePart[]; drops: number; small?: boolean }) {
  const total = parts.reduce((s, p) => s + p.bytes, 0);
  let offset = 0;
  const arcs = parts.filter((p) => p.bytes > 0).map((p) => {
    const len = (p.bytes / total) * R;
    const arc = { ...p, len: Math.max(0, len - 6), offset };
    offset += len;
    return arc;
  });
  const count = `${drops} ${drops === 1 ? 'drop' : 'drops'}`;
  return (
    <div className={`flex items-center gap-5 ${small ? 'sm:gap-7' : 'sm:gap-10'}`}>
      <svg width="170" height="170" className={`h-[112px] w-[112px] shrink-0 min-[400px]:h-[132px] min-[400px]:w-[132px] ${small ? '' : 'sm:h-[170px] sm:w-[170px]'}`} viewBox="0 0 170 170" role="img" aria-label={`${formatSize(total)} stored across ${count}`}>
        <circle cx="85" cy="85" r="68" fill="none" className="stroke-black/[0.08] dark:stroke-white/[0.07]" strokeWidth="12" />
        {arcs.map((a) => (
          <motion.circle
            key={a.label} cx="85" cy="85" r="68" fill="none" style={{ stroke: a.color }} strokeWidth="12" strokeLinecap="round"
            strokeDasharray={`${a.len} ${R}`} strokeDashoffset={-a.offset} transform="rotate(-90 85 85)"
            initial={{ strokeDasharray: `0 ${R}` }} animate={{ strokeDasharray: `${a.len} ${R}` }} transition={{ duration: 0.9, ease: EASE }}
          />
        ))}
        <text x="85" y="84" textAnchor="middle" className="fill-black dark:fill-white" fontSize={small ? 24 : 22} fontWeight="500">{formatSize(total)}</text>
        <text x="85" y={small ? 107 : 106} textAnchor="middle" className="fill-black/50 dark:fill-white/50" fontSize={small ? 14 : 12.5}>{count}</text>
      </svg>
      <div className="grid min-w-0 flex-1 grid-cols-[14px_1fr_auto] items-center gap-x-2.5 gap-y-3 text-[13px] sm:text-[14px]">
        {parts.map((p) => (
          <React.Fragment key={p.label}>
            <span className="size-[11px] rounded-full" style={{ background: p.color }} />
            <span className="min-w-0 leading-snug text-black/70 dark:text-white/75">{p.label}</span>
            <span className="tabular whitespace-nowrap text-right">{formatSize(p.bytes)}</span>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}
