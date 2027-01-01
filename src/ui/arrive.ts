// Pictures shared to this app from another one, such as the browser with a shop open. In the installed web app the
// service worker takes them in (public/share-target.js) and keeps them in a cache; in the Android app the phone does.
import { sharedToApp } from './phone';

const CACHE = 'wm-shared';
const place = (url: string) => Number(url.split('/').pop());

/** What was shared and not dealt with yet. */
export async function readShared(): Promise<File[]> {
  const fromPhone = sharedToApp();
  if (fromPhone) return fromPhone.files();
  if (!('caches' in globalThis) || !(await caches.has(CACHE).catch(() => false))) return [];
  const cache = await caches.open(CACHE);
  const keys = [...(await cache.keys())].sort((a, b) => place(a.url) - place(b.url));
  return Promise.all(keys.map(async (k, i) => {
    const blob = await (await cache.match(k))!.blob();
    return new File([blob], `shared-${i + 1}`, { type: blob.type });
  }));
}
export async function forgetShared() {
  const fromPhone = sharedToApp();
  if (fromPhone) fromPhone.forget();
  else if ('caches' in globalThis) await caches.delete(CACHE).catch(() => undefined);
}

/** In the Android app: opens what was shared, now and whenever something is. A browser opens the page by itself. */
export function watchShared(open: () => void) {
  const look = () => void (sharedToApp()?.count() && open());
  addEventListener('wardrobe-shared', look); // sent by MainActivity.java
  look();
  return () => removeEventListener('wardrobe-shared', look);
}
