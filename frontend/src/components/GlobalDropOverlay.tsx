import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import UploadFolder from './UploadFolder';
import { grabDroppedEntries } from '../lib/folderUpload';

interface Props {
  onFiles: (files: File[]) => void;
  /** Keep catching drops but draw nothing (the Upload page shows its own folder). */
  hideVisual?: boolean;
  /** Told when a file drag enters or leaves the window. */
  onDragActive?: (active: boolean, label?: string) => void;
}

/** Browsers hide file names until the drop; count and type are all a drag reveals. */
function describeDrag(e: DragEvent): string {
  const items = Array.from(e.dataTransfer?.items || []).filter((i) => i.kind === 'file');
  if (items.length > 1) return `${items.length} files`;
  const t = items[0]?.type || '';
  if (t === 'application/pdf') return 'PDF file';
  if (t.startsWith('image/')) return 'Image';
  if (t.startsWith('video/')) return 'Video';
  if (t.startsWith('audio/')) return 'Audio file';
  if (t.includes('zip') || t.includes('compressed') || t.includes('tar')) return 'Archive';
  if (t.startsWith('text/')) return 'Text file';
  return '1 file';
}

const GlobalDropOverlay: React.FC<Props> = ({ onFiles, hideVisual = false, onDragActive }) => {
  const [active, setActive] = useState(false);
  const activeCb = useRef(onDragActive);
  activeCb.current = onDragActive;
  const labelRef = useRef<string | undefined>(undefined);
  useEffect(() => { activeCb.current?.(active, labelRef.current); }, [active]);
  const dragCounter = useRef(0);

  useEffect(() => {
    const isFileDrag = (e: DragEvent): boolean => {
      const types = e.dataTransfer?.types;
      if (!types) return false;
      return Array.from(types).includes('Files');
    };

    const onEnter = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      if (dragCounter.current === 0) labelRef.current = describeDrag(e);
      dragCounter.current++;
      setActive(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      dragCounter.current--;
      if (dragCounter.current <= 0) {
        dragCounter.current = 0;
        setActive(false);
      }
    };
    const onOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragCounter.current = 0;
      setActive(false);
      // Folders: read their entries now (the DataTransfer empties once this handler returns) and hand them to
      // the Upload page ('vb-folder-drop'; it sets detail.handled). Loose files dropped alongside go the usual way.
      const grabbed = grabDroppedEntries(e.dataTransfer);
      if (grabbed) {
        const detail: { dirs: unknown[]; handled?: boolean } = { dirs: grabbed.dirs };
        window.dispatchEvent(new CustomEvent('vb-folder-drop', { detail }));
        if (grabbed.files.length > 0) onFiles(grabbed.files);
        if (detail.handled) return;
      }
      const files = grabbed ? [] : Array.from(e.dataTransfer?.files || []);
      if (files.length > 0) onFiles(files);
    };

    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [onFiles]);

  return (
    <AnimatePresence>
      {active && !hideVisual && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[99998] flex items-center justify-center p-6 pointer-events-none"
          style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(6px)' }}
        >
          <motion.div
            initial={{ scale: 0.98, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.98, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            className="w-[70%] h-[70%] text-center rounded-3xl border-2 border-dashed border-white/40 bg-white/5 flex flex-col items-center justify-center"
          >
            <UploadFolder className="w-64 h-auto mb-3" mode="carry" />
            <p className="text-3xl font-light text-white mb-2">
              Drop to upload
            </p>
            <p className="text-sm text-white/60">
              Release anywhere on the page
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default GlobalDropOverlay;
