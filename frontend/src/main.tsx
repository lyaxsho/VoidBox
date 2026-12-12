import { TooltipScope } from './components/approved/controls';
import { StrictMode } from 'react';
import { MotionConfig } from 'framer-motion';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { BrowserRouter } from 'react-router-dom';
import { ToastProvider } from './components/Toast';
import AppErrorBoundary, { isChunkError, reloadForNewBuild } from './components/AppErrorBoundary';

// Stale tab after a deploy: Vite reports failed chunk preloads here; lazy imports that fail outside
// React rendering surface as unhandled rejections. Either way, reload once onto the new build.
window.addEventListener('vite:preloadError', (event) => { event.preventDefault(); reloadForNewBuild(); });
window.addEventListener('unhandledrejection', (event) => { if (isChunkError(event.reason)) reloadForNewBuild(); });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
    <BrowserRouter>
      <MotionConfig reducedMotion="user">
      <ToastProvider>
        <TooltipScope><App /></TooltipScope>
      </ToastProvider>
      </MotionConfig>
    </BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>
);
