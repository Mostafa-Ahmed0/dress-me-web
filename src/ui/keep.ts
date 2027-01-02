// Keeping the wardrobe safe: when to remind of a backup, saving one, and installing the app.
import { useSyncExternalStore } from 'react';
import { backupFileName, exportBackup } from '../data/backup';
import { inApp, saveFile } from './phone';
import { KEPT_KEY, readJsonValue, writeJsonValue } from '../data/db';

const LATER_KEY = 'wm.backupLater';
const WORTH_KEEPING = 10;
const QUIET_MS = 30 * 86_400_000;

/** How many pieces would be lost with this device; 0 while a reminder would only be a nuisance. */
export function notKept(items: { createdAt: number }[], keptAt: number | null, laterAt: number | null, now: number): number {
  const n = items.filter((i) => i.createdAt > (keptAt ?? 0)).length;
  return n < WORTH_KEEPING || (laterAt != null && now - laterAt < QUIET_MS) ? 0 : n;
}
export const notKeptNow = (items: { createdAt: number }[]) => notKept(items, readJsonValue<number>(KEPT_KEY), readJsonValue<number>(LATER_KEY), Date.now());
/** Everything there is now is in a backup file. (The sync notes by itself what is in the account.) */
export const markKept = (at = Date.now()) => writeJsonValue(KEPT_KEY, at);
export const remindLater = () => writeJsonValue(LATER_KEY, Date.now());

/** Puts the backup into the downloads. Returns what to tell the user. [synced]: photos that are not
 *  here may still come from the account; without one they never will, and the backup is as whole as it can be. */
export async function saveBackupFile(synced = false): Promise<string> {
  const begun = Date.now();
  const missing: string[] = [];
  await saveFile(new File([await exportBackup(missing)], backupFileName(), { type: 'application/json' }));
  const n = synced ? missing.length : 0;
  if (n) return `Backup exported, but without ${n === 1 ? "1 photo that isn't" : `${n} photos that aren't`} on this device yet. Export again once all your clothes show.`;
  markKept(begun);
  return 'Backup exported.';
}

// ---------------------------------------------------------------- installing

interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
}
let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const setOffer = (e: InstallEvent | null) => {
  offer = e;
  listeners.forEach((f) => f());
};
// Chrome says once, early, that the app can be installed; it is kept for the button.
globalThis.addEventListener?.('beforeinstallprompt', (e) => {
  e.preventDefault();
  setOffer(e as InstallEvent);
});
globalThis.addEventListener?.('appinstalled', () => setOffer(null));

const installed = () => inApp() || matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
/** iPhones and iPads have no install button for pages; there it is done by hand. */
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function useInstall(): 'button' | 'by-hand' | null {
  const e = useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => offer);
  if (installed()) return null;
  return e ? 'button' : isApple() ? 'by-hand' : null;
}
export async function install() {
  const e = offer;
  setOffer(null); // it can be used once
  await e?.prompt();
}
