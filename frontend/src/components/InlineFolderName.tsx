import { useEffect, useRef, useState } from 'react';

interface Props {
  existing: string[];
  onCreate: (name: string) => Promise<unknown>;
  onDone: (created?: string) => void;
  className?: string;
}

/** Windows-style new folder: the name field appears in place, pre-selected. Enter creates, Esc cancels. */
export default function InlineFolderName({ existing, onCreate, onDone, className = '' }: Props) {
  const [name, setName] = useState('New folder');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = async () => {
    if (finished.current) return;
    const v = name.trim();
    if (!v) { finished.current = true; onDone(); return; }
    if (existing.some((n) => n.toLowerCase() === v.toLowerCase())) { setError('A folder with that name exists.'); ref.current?.select(); return; }
    finished.current = true;
    setBusy(true);
    try { await onCreate(v); onDone(v); }
    catch (e) { finished.current = false; setError(e instanceof Error ? e.message : 'Could not create the folder.'); setBusy(false); }
  };
  return (
    <span className={`flex flex-col gap-1 ${className}`}>
      <input ref={ref} value={name} maxLength={60} disabled={busy} aria-label="New folder name" aria-invalid={!!error}
        onChange={(e) => { setName(e.target.value); setError(''); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finished.current = true; onDone(); } }}
        onBlur={() => { if (!busy) void commit(); }}
        className="w-full h-9 rounded-[10px] border border-black/15 dark:border-white/20 bg-black/[0.03] dark:bg-white/[0.06] px-2.5 text-[14px] text-black dark:text-white" />
      {error && <span role="alert" className="text-[12px] text-danger">{error}</span>}
    </span>
  );
}
