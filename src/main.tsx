import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { requestPersistence } from './data/db';
import { reloadWhenSafe, updateOnReturn } from './ui/reload';
import { startAccount } from './sync/account';
import { whenPhotosArrive } from './sync/local';
import { clearByItself, clearOnReturn, notWhenLeft } from './ui/clear';
import { drawOnReturn, drawShopPictures, shareOldMarks, shopSince } from './ui/shop';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline app shell. The service worker caches only the app's own files; Open-Meteo calls are never cached.
if ('serviceWorker' in navigator) registerSW({ immediate: true, onNeedReload: () => reloadWhenSafe(), onRegisteredSW: (_, app) => app && updateOnReturn(app) });
void requestPersistence();
whenPhotosArrive((items) => clearByItself(items)); // the account keeps the photos as they were taken
// Optional account: restores a signed-in session and starts background sync (no-op when signed out).
shopSince(); // what is added from here on gets a shop picture by itself
void shareOldMarks().catch(() => undefined).then(startAccount).then(drawShopPictures);
drawOnReturn();
clearOnReturn();
notWhenLeft();
