import React, { useId } from 'react';

/** Two-panel glass folder (back + front with tab), lit along the front rim. Decorative. */
const FolderArt: React.FC<{ className?: string; open?: boolean }> = ({ className = '', open = false }) => {
  const id = useId();
  return (
  <svg viewBox="0 0 190 130" className={className} aria-hidden="true">
    <defs>
      <linearGradient id={id + "-back"} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".16" /><stop offset="1" stopColor="currentColor" stopOpacity=".03" /></linearGradient>
      <linearGradient id={id + "-front"} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".14" /><stop offset="1" stopColor="currentColor" stopOpacity=".04" /></linearGradient>
      <linearGradient id={id + "-rim"} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="currentColor" stopOpacity=".2" /><stop offset=".5" stopColor="currentColor" stopOpacity=".95" /><stop offset="1" stopColor="currentColor" stopOpacity=".2" /></linearGradient>
      <radialGradient id={id + "-glow"} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#dcd8ff" stopOpacity=".6" /><stop offset="1" stopColor="#dcd8ff" stopOpacity="0" /></radialGradient>
    </defs>
    <g className="text-black dark:text-white">
      <path d="M30 18h46l12 12h72a8 8 0 0 1 8 8v58H22V26a8 8 0 0 1 8-8z" fill={`url(#${id}-back)`} stroke="currentColor" strokeOpacity=".22" />
      <ellipse cx="100" cy="44" rx="70" ry="14" fill={`url(#${id}-glow)`} opacity={open ? 1 : 0.7} />
      <path className="vb-folder-sheet" style={{ transform: open ? 'translateY(-15px)' : 'none' }} d="M57 51V28a4 4 0 0 1 4-4h60l13 13v26H57z" fill="currentColor" fillOpacity=".10" stroke="currentColor" strokeOpacity=".35" />
      <g className="vb-folder-front" style={{ transformOrigin: '95px 125px', transform: open ? 'perspective(400px) rotateX(-28deg)' : 'none', transition: 'transform .5s cubic-bezier(.22,1,.36,1)' }}>
        <path d="M12 48h58l12-12h86a8 8 0 0 1 8 8l-10 74a8 8 0 0 1-8 7H26a8 8 0 0 1-8-7z" fill={`url(#${id}-front)`} stroke="currentColor" strokeOpacity=".3" />
        <path d="M12 48h58l12-12h86" fill="none" stroke={`url(#${id}-rim)`} strokeWidth="1.4" />
      </g>
    </g>
  </svg>
);
};

export default FolderArt;
