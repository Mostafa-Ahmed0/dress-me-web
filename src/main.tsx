import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { requestPersistence } from './data/db';
import { reloadWhenSafe, updateOnReturn } from './ui/reload';
import { startAccount } from './sync/account';
import { whenPhotosArrive } from './sync/local';
import { clearByItself } from './ui/clear';
import { drawShopPictures, shareOldMarks } from './ui/shop';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline app shell. The service worker caches only the app's own files; Open-Meteo calls are never cached.
if ('serviceWorker' in navigator) registerSW({ immediate: true, onNeedReload: () => reloadWhenSafe(), onRegisteredSW: (_, app) => app && updateOnReturn(app) });
void requestPersistence();
whenPhotosArrive(clearByItself); // the account keeps the photos as they were taken
// Optional account: restores a signed-in session and starts background sync (no-op when signed out).
void shareOldMarks().catch(() => undefined).then(startAccount).then(drawShopPictures);
