import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { App } from './App';
import { guardStorage } from './db/guard';
import { RootBoundary } from './recovery/ui/Boundary';
import { keepTimer, toast } from './state/hooks';

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <RootBoundary>
      <App />
    </RootBoundary>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => undefined);
  });
}

// Nothing is saved while storage does not answer: the app loads itself again, with the rest timer still running.
guardStorage(() => {
  keepTimer();
  location.reload();
}, () => toast('Nothing can be saved right now. Close the app and open it again.'));

// Ask the browser to keep this site's data (the phone is the source of truth).
if (navigator.storage?.persist) navigator.storage.persist().catch(() => undefined);
