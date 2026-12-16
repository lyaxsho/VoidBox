import Modal from './Modal';
import { CloseButton, ModalPanel } from './ModalKit';

type Row = [keys: string[], label: string];

const GROUPS: Array<{ title: string; rows: Row[] }> = [
  {
    title: 'Anywhere',
    rows: [
      [['/'], 'Search'],
      [['U'], 'Upload'],
      [['N'], 'New note'],
      [['['], 'Show or hide the sidebar'],
      [['?'], 'This list'],
    ],
  },
  {
    title: 'Go to',
    rows: [
      [['G', 'D'], 'My Drops'],
      [['G', 'L'], 'Links'],
      [['G', 'U'], 'Upload'],
      [['G', 'T'], 'Notes'],
      [['G', 'H'], 'Home'],
      [['G', 'P'], 'About'],
    ],
  },
  {
    title: 'In My Drops',
    rows: [
      [['Space'], 'Quick look'],
      [['F2'], 'Rename'],
      [['Del'], 'Move to trash'],
      [['Ctrl', 'A'], 'Select all'],
      [['Esc'], 'Clear selection'],
    ],
  },
];

const kbd = 'inline-flex min-w-[24px] justify-center rounded-md border border-black/10 dark:border-white/15 px-1.5 text-[12px] leading-[22px] font-sans text-black/70 dark:text-white/75';

/** Keyboard shortcuts sheet, opened with "?". */
export default function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  return (
    <Modal label="Keyboard shortcuts" onClose={onClose} className="vbm-dialog vbm-narrow">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <h2 className="vbm-h pr-10">Keyboard shortcuts</h2>
        {GROUPS.map((group) => (
          <section key={group.title} className="vbm-group" aria-label={group.title}>
            <h3 className="vbm-group-label">{group.title}</h3>
            <dl className="flex flex-col gap-2 px-0.5">
              {group.rows.map(([keys, label]) => (
                <div key={label + keys.join()} className="flex items-center justify-between gap-4 text-[14px]">
                  <dt className="text-black/80 dark:text-white/80">{label}</dt>
                  <dd className="flex items-center gap-1 text-[12px] text-black/40 dark:text-white/40">
                    {keys.map((k, i) => (
                      <span key={k} className="flex items-center gap-1">
                        {i > 0 && <span aria-hidden="true">{keys[0] === 'G' ? 'then' : '+'}</span>}
                        <kbd className={kbd}>{k}</kbd>
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </ModalPanel>
    </Modal>
  );
}
