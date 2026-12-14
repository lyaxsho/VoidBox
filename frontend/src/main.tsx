import { TooltipScope } from './components/approved/controls';
import { StrictMode } from 'react';
import { MotionConfig } from 'framer-motion';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { BrowserRouter } from 'react-router-dom';
import { ToastProvider } from './components/Toast';
import AppErrorBoundary, { isChunkError, reloadIfNewBuild } from './components/AppErrorBoundary';
import { installKeyboardInset } from './lib/keyboardInset';

installKeyboardInset();

// Stale tab after a deploy: Vite reports failed chunk preloads here; lazy imports that fail outside
// React rendering surface as unhandled rejections. Either way, reload once onto the new build, but only
// after confirming the network works: offline, the error reaches AppErrorBoundary's offline card instead.
window.addEventListener('vite:preloadError', () => { void reloadIfNewBuild(); });
window.addEventListener('unhandledrejection', (event) => { if (isChunkError(event.reason)) void reloadIfNewBuild(); });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <MotionConfig reducedMotion="user">
      <ToastProvider>
        <TooltipScope><App /></TooltipScope>
      </ToastProvider>
      </MotionConfig>
    </BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>
);
