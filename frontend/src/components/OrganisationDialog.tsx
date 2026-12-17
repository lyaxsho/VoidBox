import { useRef, useState, type ComponentType } from 'react';
import './modals.css';
import Modal from './Modal';
import { CloseButton, FieldError, ModalPanel } from './ModalKit';
import { Bookmark, Download, FolderOpen, Info, Star, Tag, Upload, type IconProps } from './icons';
import { exportOrganisation, importOrganisation, type ImportCounts } from '../lib/organize';
import { refreshFolders } from '../lib/folders';
import { refreshSavedSearches } from '../lib/organize';

/**
 * Account → Organisation (docs/organization-mockups §8): export folders, colours, stars, tags and
 * saved searches as JSON; import shows a dry-run preview first, then merges (or keeps both).
 */
export default function OrganisationDialog({ onClose, onImported }: { onClose: () => void; onImported?: () => void }) {
  const [busy, setBusy] = useState<'export' | 'read' | 'import' | null>(null);
  const [error, setError] = useState('');
  const [file, setFile] = useState<{ name: string; data: unknown; exported?: string } | null>(null);
  const [clash, setClash] = useState<'merge' | 'keep_both'>('merge');
  const [preview, setPreview] = useState<ImportCounts | null>(null);
  const [done, setDone] = useState<ImportCounts | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const doExport = async () => {
    setBusy('export'); setError('');
    try {
      const blob = await exportOrganisation();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `voidbox-organisation-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not export'); } finally { setBusy(null); }
  };
  const runPreview = async (data: unknown, mode: 'merge' | 'keep_both') => {
    setBusy('read'); setError('');
    try { setPreview(await importOrganisation(data, mode, true)); }
    catch (e) { setPreview(null); setError(e instanceof Error ? e.message : 'Could not read the file'); }
    finally { setBusy(null); }
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setDone(null); setPreview(null); setError('');
    if (f.size > 20 * 1024 * 1024) { setError('That file is too big to be an organisation export.'); return; }
    try {
      const data = JSON.parse(await f.text());
      setFile({ name: f.name, data, exported: typeof data?.exported_at === 'string' ? data.exported_at : undefined });
      await runPreview(data, clash);
    } catch { setFile(null); setError('That file isn’t a VoidBox organisation export.'); }
  };
  const doImport = async () => {
    if (!file) return;
    setBusy('import'); setError('');
    try {
      const r = await importOrganisation(file.data, clash, false);
      setDone(r); setPreview(null);
      void refreshFolders().catch(() => {}); void refreshSavedSearches();
      onImported?.();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not import'); } finally { setBusy(null); }
  };

  const rows: [ComponentType<IconProps>, string, { in_file: number; will_add: number }][] = preview || done ? [
    [FolderOpen, 'Folders', (preview ?? done)!.folders], [Bookmark, 'Saved searches', (preview ?? done)!.saved_searches],
    [Tag, 'Tags on drops', (preview ?? done)!.tags], [Star, 'Stars', (preview ?? done)!.stars],
  ] : [];
  const counts = preview ?? done;

  return (
    <Modal label="Organisation" onClose={onClose} className="vbm-dialog">
      <ModalPanel className="vbm">
        <CloseButton onClick={onClose} />
        <div className="vbm-stack">
          <div className="pr-10">
            <h2 className="vbm-h">Organisation</h2>
            <p className="vbm-sub mt-1">Your folders, colours, stars, tags and saved searches as one file. Use it as a backup or to set up another account. No files are inside it.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="vbm-btn vbl-go" disabled={!!busy} onClick={() => void doExport()}><Download size={15} />{busy === 'export' ? 'Exporting…' : 'Export'}</button>
            <button type="button" className="vbm-btn" disabled={!!busy} onClick={() => input.current?.click()}><Upload size={15} />Import…</button>
            <input ref={input} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {file && counts && (
            <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--vbm-line)' }}>
              <p className="text-[13.5px] font-medium [overflow-wrap:anywhere]">{file.name}</p>
              {file.exported && <p className="vbm-row-t2">Exported {new Date(file.exported).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</p>}
              <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 text-[13px]">
                <span className="vbm-faint text-[11px] uppercase tracking-[0.12em] py-1.5">What</span>
                <span className="vbm-faint text-[11px] uppercase tracking-[0.12em] py-1.5 text-right">In the file</span>
                <span className="vbm-faint text-[11px] uppercase tracking-[0.12em] py-1.5 text-right">{done ? 'Added' : 'Will add'}</span>
                {rows.map(([I, label, c]) => (
                  <div key={label} className="contents">
                    <span className="flex min-w-0 items-center gap-2 border-t py-2" style={{ borderColor: 'var(--vbm-line)' }}><I size={15} /><span className="truncate">{label}</span></span>
                    <span className="border-t py-2 text-right tabular-nums vbm-muted" style={{ borderColor: 'var(--vbm-line)' }}>{c.in_file}</span>
                    <span className="border-t py-2 text-right tabular-nums" style={{ borderColor: 'var(--vbm-line)', color: c.will_add ? 'var(--vbm-accent-ink)' : 'var(--vbm-muted)' }}>{c.will_add ? `+${c.will_add}` : '0'}</span>
                  </div>
                ))}
              </div>
              {counts.moved_into_folders > 0 && <p className="vbm-row-t2 mt-2">{counts.moved_into_folders} drop{counts.moved_into_folders === 1 ? '' : 's'} at the top level {done ? 'went' : 'will go'} into their folders.</p>}
            </div>
          )}
          {preview && <>
            <div>
              <span className="vbm-label">When a folder or saved search already exists</span>
              <div role="radiogroup" className="flex flex-wrap gap-1.5">
                {([['merge', 'Merge into it'], ['keep_both', 'Keep both']] as const).map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={clash === v} disabled={!!busy}
                    onClick={() => { setClash(v); void runPreview(file!.data, v); }}
                    className={`h-8 rounded-full border px-3 text-[12.5px] ${clash === v ? 'border-[var(--vbm-accent-edge)] bg-[var(--vbm-accent-tint)] text-[var(--vbm-ink)]' : 'border-[var(--vbm-line)] text-[var(--vbm-muted)]'}`}>{l}</button>
                ))}
              </div>
            </div>
            <p className="vbm-note"><Info size={15} /><span>{preview.skipped_drops > 0 ? `${preview.skipped_drops} drop${preview.skipped_drops === 1 ? '' : 's'} in this file ${preview.skipped_drops === 1 ? 'isn’t' : 'aren’t'} in your vault, so ${preview.skipped_drops === 1 ? 'it’ll' : 'they’ll'} be skipped. ` : ''}Nothing is deleted or moved out of a folder.</span></p>
          </>}
          {done && <p className="vbm-note ok" role="status"><Info size={15} /><span>Imported. {done.skipped_drops > 0 ? `${done.skipped_drops} drop${done.skipped_drops === 1 ? '' : 's'} weren’t in your vault, so they were skipped.` : 'Everything in the file matched your vault.'}</span></p>}
          {error && <FieldError>{error}</FieldError>}
          <div className="flex justify-end gap-2">
            <button type="button" className="vbm-btn" onClick={onClose}>{done ? 'Done' : 'Cancel'}</button>
            {preview && <button type="button" className="vbm-btn vbl-go" disabled={!!busy} onClick={() => void doImport()}>{busy === 'import' ? 'Importing…' : 'Import'}</button>}
          </div>
        </div>
      </ModalPanel>
    </Modal>
  );
}
