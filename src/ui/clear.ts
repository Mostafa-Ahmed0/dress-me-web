// Takes the background out of photos while the app is used for something else, one after the other and on the device.
// The photo is always kept, and whoever wants to see it again is not asked a second time.
import { useSyncExternalStore } from 'react';
import type { ClothingItem } from '../engine/model';
import { cutoutId, getFlag, getImage, isFull, readJsonValue, setFlag, writeJsonValue } from '../data/db';
import { canCutOut, cutOut } from '../image/cutoutClient';
import { rightColours } from './colours';
import { holdReload } from './reload';
import { addedHere, askAbout, bringPictureBack, drawShopPictures, forgetRefusal, isFromHere, olderPieces, setShopOn } from './shop';
import { changeCutout, hasCutout } from './store';

const KEPT_KEY = 'wm.photosAsTheyAre';
const OFF_KEY = 'wm.noAutoClear';
const LEFT_KEY = 'wm.photosToClear';
/** How often work on the same photo may end with the app closing (perhaps out of memory) before it is left alone. */
const MOST_TRIES = 2;

/** The items whose photo still has its background, without those in [kept]. */
export const toClear = (items: ClothingItem[], cleared: (imageId: string) => boolean, kept: string[]) => items.filter((i) => !cleared(i.imageId) && !kept.includes(i.imageId));
const kept = () => readJsonValue<string[]>(KEPT_KEY) ?? [];
export const openPhotos = (items: ClothingItem[]) => toClear(items, hasCutout, kept());
/** These photos stay as they are until asked otherwise. */
export const keepPhotos = (ids: string[]) => {
  writeJsonValue(KEPT_KEY, [...new Set([...kept(), ...ids])]);
  tell();
};

/** From the picture of a piece back to its photo. */
export async function showPhoto(item: ClothingItem): Promise<void> {
  await changeCutout(item.imageId, null);
  keepPhotos([item.imageId]);
}
/** Makes a [change] to the picture of a piece, and returns how to undo it: what was touched up by hand could not be made again. */
export async function withWayBack(item: ClothingItem, change: () => Promise<void>): Promise<() => Promise<void>> {
  const id = item.imageId;
  const before = await getImage(cutoutId(id));
  await change();
  return async () => {
    if (!before || !(await getImage(id))) return; // the piece is gone, or has another photo
    writeJsonValue(KEPT_KEY, kept().filter((k) => k !== id));
    await bringPictureBack(item, before);
  };
}

/** What is left to do, for the next time the app opens. [tries]: how often work on the first photo has begun. */
interface Left { ids: string[]; tries: number }
/** What to go on with, of what was [left], given the photos that are still [open]. */
export function goOn(left: Left | null, open: string[]): Left {
  const ids = (left?.ids ?? []).filter((id, k) => open.includes(id) && !(k === 0 && left!.tries >= MOST_TRIES));
  return { ids, tries: ids.length && ids[0] === left!.ids[0] ? left!.tries : 0 };
}

export interface Job { done: number; of: number; made: number; failed: boolean }
let job: Job | null = null;
let queue: string[] = [];
/** What was given up when the model could not be had, e.g. without a connection: goes on with the next piece or the connection. */
let waiting: string[] = [];
let tries = 0;
/** The app was closed or put away by the user or the phone: if it ends now, that was no crash. */
let away = false;
const remember = () => writeJsonValue(LEFT_KEY, { ids: queue, tries: away ? Math.max(0, tries - 1) : tries } satisfies Left);
/** Closing the app during the work does not count as a try; before, a photo was left alone for good after the second time. */
export function notWhenLeft(win: Window = window, doc: Document = document) {
  const set = (left: boolean) => () => {
    away = left;
    if (running) remember();
  };
  win.addEventListener('pagehide', set(true));
  win.addEventListener('pageshow', set(false));
  doc.addEventListener('visibilitychange', () => set(doc.visibilityState === 'hidden')());
}
const listeners = new Set<() => void>();
function tell() {
  if (job) job = { ...job };
  version++;
  listeners.forEach((f) => f());
}
let version = 0;
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export function useClearing(): Job | null {
  useSyncExternalStore(subscribe, () => version);
  return job;
}

let running: Promise<Job> | null = null;
/** Starts, or adds to what is being done. Resolves when nothing is left to do. [first]: before all that waits. */
export function clearBackgrounds(items: ClothingItem[], first = false): Promise<Job> {
  return start(items.map((i) => i.imageId), first);
}
function start(ids: string[], first: boolean): Promise<Job> {
  const more = ids.filter((id) => !queue.includes(id) && !hasCutout(id));
  queue.splice(first ? (running ? 1 : 0) : queue.length, 0, ...more);
  const before = waiting.filter((id) => !queue.includes(id) && !hasCutout(id));
  waiting = [];
  queue.push(...before);
  remember();
  writeJsonValue(KEPT_KEY, kept().filter((id) => !more.includes(id))); // asked for now
  job ??= { done: 0, of: 0, made: 0, failed: false };
  job.of += more.length + before.length;
  tell();
  running ??= work().finally(() => (running = null));
  return running;
}
export function stopClearing() {
  queue = [];
  waiting = [];
  tries = 0;
  remember();
  tell();
}
/** Its background is taken away later: the model could not be had. */
export const clearsLater = (imageId: string) => waiting.includes(imageId);
/** The last one could not be kept: the device is full. */
export const noRoom = () => full;
let full = false;
/** Goes on with what was given up, when the connection is back. */
export function clearOnReturn(win: Window = window) {
  win.addEventListener('online', () => { if (waiting.length) void start([], false); });
}

/** When the app opens: goes on with what it was closed in the middle of. */
export function resumeClearing(items: ClothingItem[]) {
  if (running || !canCutOut()) return;
  const left = goOn(readJsonValue<Left>(LEFT_KEY), openPhotos(items).map((i) => i.imageId));
  tries = left.tries;
  if (left.ids.length) void clearBackgrounds(items.filter((i) => left.ids.includes(i.imageId)).sort((a, b) => left.ids.indexOf(a.imageId) - left.ids.indexOf(b.imageId)));
}

async function work(): Promise<Job> {
  const release = holdReload();
  const now = job!;
  let result: Job = now;
  try {
    while (queue.length) {
      const id = queue[0];
      const photo = await getImage(id);
      tries++;
      remember();
      const cut = photo ? await cutOut(photo) : null;
      if (queue[0] !== id) continue; // stopped meanwhile
      queue.shift();
      tries = 0;
      remember();
      if (cut && (await getImage(id))) { // the item may be gone by now
        await changeCutout(id, cut);
        if (isFromHere(id)) await rightColours(id, photo!, cut).catch(() => undefined); // before it is drawn: the picture goes by them
        full = false;
        forgetRefusal(id);
        job!.made++;
      } else if (photo && !cut) {
        keepPhotos([id]);
        if (isFromHere(id)) askAbout(id); // the other devices of the account would ask the same
      }
      job!.done++;
      tell();
      void drawShopPictures(); // it need not wait for the others
    }
  } catch (e) {
    full = isFull(e);
    job!.failed = true; // e.g. offline on first use: tried again the next time the app opens
    tries = 0;
    remember();
    waiting = queue;
    queue = [];
  } finally {
    result = job!;
    job = null;
    release();
    tell();
  }
  return result;
}

/** For pieces that are new here, unless the user went back to photos everywhere. [first]: its photo was just added here, and someone is waiting to see it. */
export const clearByItself = (items: ClothingItem[], first = false) => {
  if (first) addedHere(items.map((i) => i.imageId));
  if (canCutOut() && !getFlag(OFF_KEY)) void clearBackgrounds(items, first);
};
/** Clothes from before there were shop pictures. Those still on their photo count, unless the user wants them so. */
export function olderOnes(items: ClothingItem[]): ClothingItem[] {
  const photos = kept();
  return olderPieces(items, (id) => hasCutout(id) || !photos.includes(id));
}
/** They get their shop pictures after all, and their backgrounds taken away first where that is still to be done. */
export async function drawOlder(items: ClothingItem[]): Promise<void> {
  setShopOn(true);
  const open = items.filter((i) => !hasCutout(i.imageId));
  addedHere(open.map((i) => i.imageId)); // as good as: it was wanted here
  if (open.length) await clearBackgrounds(open);
}
export const setByItself = (on: boolean) => setFlag(OFF_KEY, !on);
