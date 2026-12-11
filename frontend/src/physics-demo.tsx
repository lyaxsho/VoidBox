// Demo page for scrolltide componentcheck (not part of the app bundle).
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { TiltCard } from './components/physics/TiltCard';
import UploadFolder, { FolderMode } from './components/UploadFolder';

function FolderDemo() {
  const [mode, setMode] = useState<FolderMode>('rest');
  const [key, setKey] = useState(0);
  return (
    <button
      type="button"
      aria-label="Upload a file"
      onPointerEnter={() => setMode('open')}
      onPointerLeave={() => setMode('rest')}
      onFocus={() => setMode('open')}
      onBlur={() => setMode('rest')}
      onClick={() => setKey((k) => k + 1)}
      style={{ background: '#121214', border: 0, borderRadius: 26, padding: 24, width: 440 }}
    >
      <UploadFolder mode={mode} dropKey={key} fileName="FinalDraft.pdf" className="w-full h-auto" />
    </button>
  );
}

function Demo() {
  return (
    <main style={{ display: 'grid', gap: 40, padding: 48, gridTemplateColumns: 'repeat(2, 320px)', fontFamily: 'Inter, sans-serif', color: '#fff' }}>
      <div data-component="tilt-card" style={{ height: 140 }}>
        <TiltCard bare maxTilt={6} className="h-full">
          <button type="button" style={{ width: '100%', height: '100%', borderRadius: 20, border: '1px solid rgba(255,255,255,.09)', background: 'linear-gradient(180deg,rgba(255,255,255,.06),rgba(255,255,255,.012))', color: '#fff', textAlign: 'left', padding: 20 }}>
            <strong>Semester 3</strong><br /><span style={{ opacity: 0.55 }}>24 items</span>
          </button>
        </TiltCard>
      </div>
      <div data-component="upload-folder"><FolderDemo /></div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Demo /></React.StrictMode>);
