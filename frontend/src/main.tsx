import { TooltipScope } from './components/approved/controls';
import { StrictMode } from 'react';
import { MotionConfig } from 'framer-motion';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { BrowserRouter } from 'react-router-dom';
import { ToastProvider } from './components/Toast';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <MotionConfig reducedMotion="user">
      <ToastProvider>
        <TooltipScope><App /></TooltipScope>
      </ToastProvider>
      </MotionConfig>
    </BrowserRouter>
  </StrictMode>
);
