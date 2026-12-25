/** On or off. Small to look at; the place around it to tap is 40 px and more. */
export default function Switch({ on, onChange, label, className = '' }: { on: boolean; onChange: (on: boolean) => void; label?: string; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={`vb-hit relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${on ? 'bg-[#a89de9]' : 'bg-black/20 dark:bg-white/20'} ${className}`}>
      <span className={`absolute top-[3px] size-4 rounded-full bg-white transition-[left] ${on ? 'left-[19px]' : 'left-[3px]'}`} />
    </button>
  );
}
