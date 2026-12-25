type Theme = 'dark' | 'light';
const OPTIONS: [Theme, string][] = [['dark', 'Dark'], ['light', 'Light']];

/** Dark or Light, both in view: in the account menu (as menu items) and in the Account window. */
export default function ThemeChoice({ theme, onToggle, menu = false }: { theme: Theme; onToggle: () => void; menu?: boolean }) {
  return (
    <span role={menu ? 'group' : 'radiogroup'} aria-label="Theme" className="inline-flex shrink-0 gap-0.5 rounded-xl bg-black/[0.045] p-[3px] dark:bg-white/[0.055]">
      {OPTIONS.map(([value, label]) => {
        const on = theme === value;
        return (
          <button key={value} type="button" role={menu ? 'menuitemradio' : 'radio'} aria-checked={on} tabIndex={menu || on ? 0 : -1}
            onClick={() => { if (!on) onToggle(); }}
            onKeyDown={(e) => {
              if (menu || !/^Arrow/.test(e.key)) return;
              e.preventDefault(); onToggle();
              const other = (e.currentTarget.nextElementSibling ?? e.currentTarget.previousElementSibling) as HTMLElement | null;
              other?.focus();
            }}
            className={`${menu ? 'h-[35px] min-w-[49px] text-[12px]' : 'h-[39px] min-w-[54px] text-[13px]'} vb-hit-y rounded-[9px] px-2 ${on ? 'bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] font-medium text-[#111]' : 'text-black/60 hover:text-black dark:text-white/60 dark:hover:text-white'}`}>{label}</button>
        );
      })}
    </span>
  );
}
