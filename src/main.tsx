import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { requestPersistence } from './data/db';
import { holdReload, updateOnReturn, updateWhenIdle, watchPicking } from './ui/reload';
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
// A new version waits until nothing is in the way. Until then the old one keeps its files, and can still load them.
if ('serviceWorker' in navigator) {
  watchPicking();
  const takeOver = registerSW({
    immediate: true, onNeedRefresh: () => updateWhenIdle(() => void takeOver()), onNeedReload: () => updateWhenIdle(() => location.reload()),
    onRegisteredSW: (_, app) => app && updateOnReturn(app),
  });
}
void requestPersistence();
whenPhotosArrive((items) => clearByItself(items)); // the account keeps the photos as they were taken
// Optional account: restores a signed-in session and starts background sync (no-op when signed out).
shopSince(); // what is added from here on gets a shop picture by itself
const signedIn = holdReload(); // a sign-in may be on its way back, and its code works once
void shareOldMarks().catch(() => undefined).then(startAccount).finally(signedIn).then(drawShopPictures);
drawOnReturn();
clearOnReturn();
notWhenLeft();
