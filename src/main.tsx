import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { requestPersistence } from './data/db';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline app shell. The service worker caches only the app's own files; Open-Meteo calls are never cached.
if ('serviceWorker' in navigator) registerSW({ immediate: true });
void requestPersistence();
