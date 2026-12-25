import Modal from './Modal';
import { CloseButton, ModalPanel } from './ModalKit';
import { modKey } from '../lib/keys';

type Row = [keys: string[], label: string];

const groups = (): Array<{ title: string; rows: Row[] }> => [
  {
    title: 'Anywhere',
    rows: [
      [[modKey('K')], 'Search and actions'],
      [['/'], 'Search'],
      [['U'], 'Upload'],
      [['N'], 'New note'],
      [['M'], 'Media'],
      [['['], 'Open or close the sidebar'],
      [['?'], 'This list'],
    ],
  },
  {
    title: 'Go to',
    rows: [
      [['G', 'D'], 'My Drops'],
      [['G', 'L'], 'Links'],
      [['G', 'M'], 'Media'],
      [['G', 'U'], 'Upload'],
      [['G', 'T'], 'Notes'],
      [['G', 'H'], 'Home'],
      [['G', 'P'], 'About'],
    ],
  },
  {
    title: 'In My Drops and Media',
    rows: [
      [['Space'], 'Quick look'],
      [['F2'], 'Rename'],
      [['Del'], 'Move to Trash'],
      [[modKey('A')], 'Select all'],
      [['Esc'], 'Clear selection'],
    ],
  },
];

const kbd = 'inline-flex min-w-[24px] justify-center whitespace-nowrap rounded-[7px] border border-black/10 dark:border-white/15 px-[7px] text-[12px] font-medium leading-[22px] font-sans text-black/60 dark:text-white/65';

/** Keyboard shortcuts sheet, opened with "?" or from the sidebar. */
export default function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  return (
    <Modal label="Keyboard shortcuts" onClose={onClose} className="vbm-dialog vbm-keys-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <h2 className="vbm-h pr-10">Keyboard shortcuts</h2>
        <div className="mt-[18px] grid gap-x-[30px] gap-y-5 md:grid-cols-3">
          {groups().map((group) => (
            <section key={group.title} aria-label={group.title} className="min-w-0">
              <h3 className="mb-2 text-[13px] font-medium text-black/60 dark:text-white/60">{group.title}</h3>
              <dl>
                {group.rows.map(([keys, label]) => (
                  <div key={label + keys.join()} className="flex min-h-[38px] items-center justify-between gap-2.5 border-t border-black/10 text-[14px] dark:border-white/[0.11]">
                    <dt className="text-black/80 dark:text-white/80">{label}</dt>
                    <dd className="flex flex-none items-center gap-1 text-[12px] text-black/60 dark:text-white/60">
                      {keys.map((k, i) => (
                        <span key={k} className="flex items-center gap-1">
                          {i > 0 && <span className="sr-only">then</span>}
                          <kbd className={kbd}>{k}</kbd>
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <p className="mt-[18px] flex items-center gap-3 rounded-[14px] bg-[rgba(111,100,214,0.12)] px-4 py-3.5 text-[14px] dark:bg-[rgba(207,201,255,0.13)]">
          <kbd className={kbd}>{modKey('K')}</kbd>
          <span>You only need to remember this one. It finds your files and opens everything in the first two lists.</span>
        </p>
      </ModalPanel>
    </Modal>
  );
}
