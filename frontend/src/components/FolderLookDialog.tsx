import { useState, type ComponentType } from 'react';
import './modals.css';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import Folder from './approved/Folder/Folder';
import { Book, Briefcase, Camera, Code, Film, Gamepad, GraduationCap, Heart, Home, Lock, Music, Plane, Receipt, type IconProps } from './icons';
import { FOLDER_COLORS, FOLDER_ICONS, folderHex, getFoldersSnapshot, setFolderLook, type FolderColor, type FolderIcon, type FolderNode } from '../lib/folders';
import { folderCount } from '../lib/folderCopy';

/** Folder icon glyphs (preset names stored on the server). */
export const FOLDER_GLYPH: Record<Exclude<FolderIcon, ''>, ComponentType<IconProps>> = {
  brief: Briefcase, cap: GraduationCap, camera: Camera, music: Music, code: Code, heart: Heart, plane: Plane,
  home: Home, book: Book, film: Film, receipt: Receipt, game: Gamepad, lock: Lock,
};
const ICON_LABEL: Record<FolderIcon, string> = {
  '': 'No icon', brief: 'Work', cap: 'School', camera: 'Photos', music: 'Music', code: 'Code', heart: 'Favourites', plane: 'Travel',
  home: 'Home', book: 'Reading', film: 'Video', receipt: 'Money', game: 'Games', lock: 'Private',
};

/** The icon drawn on a folder's front panel (white, soft), sized to the art. */
export function FolderBadge({ icon, size = 18 }: { icon?: FolderIcon; size?: number }) {
  const G = icon ? FOLDER_GLYPH[icon as Exclude<FolderIcon, ''>] : null;
  if (!G) return null;
  return <G size={size} strokeWidth={1.8} className="text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,.35)]" />;
}

/** Folder ⋯ → "Colour and icon…" (docs/organization-mockups §7). Saves on Save; Reset = default look. */
export default function FolderLookDialog({ folder, onClose }: { folder: FolderNode; onClose: () => void }) {
  const [color, setColor] = useState<FolderColor>(folder.color ?? 'default');
  const [icon, setIcon] = useState<FolderIcon>(folder.icon ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await setFolderLook(folder.id, { color, icon }); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save'); }
    finally { setBusy(false); }
  };
  return (
    <Modal label="Colour and icon" onClose={onClose} className="vbm-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <div className="vbm-stack">
          <div className="pr-10">
            <h2 className="vbm-h">Colour and icon</h2>
            <p className="vbm-sub mt-1 [overflow-wrap:anywhere]">{folder.name}</p>
          </div>
          <div className="flex items-center gap-4 rounded-2xl p-3" style={{ background: 'var(--vbm-chip)' }}>
            <div className="relative grid h-[76px] w-[104px] flex-none place-items-center">
              <Folder size={0.36} variant="matte" color={folderHex(color)} paperColor="#ece6f5" tilt={0} intro={false} draggable={false} zoomOnClick={false} />
              <span className="pointer-events-none absolute left-1/2 top-[58%] -translate-x-1/2 -translate-y-1/2"><FolderBadge icon={icon} size={20} /></span>
            </div>
            <div className="min-w-0">
              <b className="block font-medium [overflow-wrap:anywhere]">{folder.name}</b>
              <span className="vbm-row-t2">{folderCount(getFoldersSnapshot(), folder)}</span>
            </div>
          </div>
          <div>
            <span className="vbm-label" id="vb-look-colour">Colour</span>
            <div role="radiogroup" aria-labelledby="vb-look-colour" className="flex flex-wrap gap-2">
              {FOLDER_COLORS.map((c) => (
                <button key={c.id} type="button" role="radio" aria-checked={color === c.id} title={c.label} aria-label={c.label}
                  onClick={() => setColor(c.id)}
                  className={`size-[30px] rounded-full shadow-[inset_0_0_0_1px_rgba(255,255,255,.18)] outline-none focus-visible:ring-2 focus-visible:ring-[#a89de9] ${color === c.id ? 'ring-2 ring-[#6f64d6] dark:ring-[#cfc9ff] ring-offset-2 ring-offset-[var(--vbm-surface)]' : ''}`}
                  style={{ background: `linear-gradient(180deg, ${c.hex}, color-mix(in srgb, ${c.hex} 70%, #000))` }} />
              ))}
            </div>
          </div>
          <div>
            <span className="vbm-label" id="vb-look-icon">Icon</span>
            <div role="radiogroup" aria-labelledby="vb-look-icon" className="grid grid-cols-7 gap-1.5">
              {FOLDER_ICONS.map((i) => {
                const G = i ? FOLDER_GLYPH[i as Exclude<FolderIcon, ''>] : null;
                const on = icon === i;
                return (
                  <button key={i || 'none'} type="button" role="radio" aria-checked={on} title={ICON_LABEL[i]} aria-label={ICON_LABEL[i]} onClick={() => setIcon(i)}
                    className={`grid h-[38px] place-items-center rounded-[10px] border text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-[#a89de9] ${on ? 'border-[var(--vbm-accent-edge)] bg-[var(--vbm-accent-tint)] text-[var(--vbm-ink)]' : 'border-[var(--vbm-line)] text-[var(--vbm-muted)] hover:text-[var(--vbm-ink)]'}`}>
                    {G ? <G size={17} /> : 'None'}
                  </button>
                );
              })}
            </div>
          </div>
          {error && <FieldError>{error}</FieldError>}
          <div className="flex items-center gap-2">
            <button type="button" className="vbm-btn sm" onClick={() => { setColor('default'); setIcon(''); }}>Reset</button>
            <span className="flex-1" />
            <button type="button" className="vbm-btn" onClick={onClose}>Cancel</button>
            <button type="button" className="vbm-btn vbl-go" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </ModalPanel>
    </Modal>
  );
}
