import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isTauriDesktop } from './services/platform';
import './index.css';

// Register offline Workbox Service Worker on Web / iOS Safari PWA (skip inside native Tauri shell)
if (
  import.meta.env.PROD &&
  !isTauriDesktop() &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator
) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, {
        scope: import.meta.env.BASE_URL,
      })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {
        // Ignore SW registration errors on restricted origins
      });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
