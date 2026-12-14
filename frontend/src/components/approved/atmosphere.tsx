import { lazy, Suspense, useEffect, useState } from 'react';
import { hasFastGpu } from '../../lib/gpu';

const GhostFibers = lazy(() => import('./GhostFibers/GhostFibers'));
const GradientASCII = lazy(() => import('./GradientASCII/GradientASCII'));
const GradientWaves = lazy(() => import('./GradientWaves/GradientWaves'));
const Beams = lazy(() => import('./Beams/Beams'));
const DarkVeil = lazy(() => import('./DarkVeil/DarkVeil'));

export function Atmosphere({ kind }: { kind: 'fibers' | 'veil' | 'share' | 'cta' | 'missing' }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const query = matchMedia('(min-width: 1024px) and (prefers-reduced-motion: no-preference)');
    const update = () => setEnabled(query.matches && (navigator.hardwareConcurrency || 4) >= 4 && hasFastGpu());
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  // Full-screen shaders are the heaviest thing on a page. They are soft backdrops, so they render
  // at reduced resolution, move for a few seconds after the page opens, then hold their last frame.
  // A hidden tab never renders them.
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    setStill(false);
    const timer = window.setTimeout(() => setStill(true), 4000);
    const onVisibility = () => { if (document.hidden) setStill(true); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [enabled, kind]);
  const dpr = 0.6;
  return <div className={'vb-atmosphere vb-atmosphere-' + kind} aria-hidden="true">
    {enabled && <Suspense fallback={null}>
      {kind === 'fibers' ? <GhostFibers glowColor="#ffffff" lineColor="#a8a8ae" secondaryColor="#75757f"
        speed={0.24} fiberStyle="lines" particles={0} paused={still} dpr={dpr} /> : kind === 'veil' ? <DarkVeil speed={0.18} color="#393245" paused={still} dpr={dpr} />
        : kind === 'share' ? <GradientWaves speed={0.22} waveColor="#8d7bac" crestColor="#cec1e6" opacity={0.5} quality="low" paused={still} dpr={dpr} />
        : kind === 'missing' ? <GradientASCII colors={['#29243b','#83729f','#d8cce9']} speed={0.24} dpr={dpr} />
        : <Beams color="#b3a3d9" speed={0.25} paused={still} dpr={dpr} />}
    </Suspense>}
  </div>;
}
