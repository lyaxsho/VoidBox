import { useEffect, useRef, useState } from 'react';
import BellToggle from './approved/BellToggle/BellToggle';
import { Copy } from './icons';

/** Copy button with the BellToggle motion: icon rings, label crossfades to "Copied", then resets. */
export default function CopyChip({ onCopy, label = 'Copy share link' }: { onCopy: () => Promise<unknown> | void; label?: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <BellToggle size="sm" badge={false} waves={false} clapper={false} icon={<Copy size={14} />}
      offLabel="Copy" onLabel="Copied" label={label} radius={11}
      background="#ffffff" color="#0b0a14" onBackground="#cfc9ff" onColor="#0b0a14"
      pressed={done}
      onChange={() => {
        void onCopy();
        setDone(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setDone(false), 1600);
      }} />
  );
}
