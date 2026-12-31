// Takes the background out of photos while the app is used for something else, one after the other and on the device.
// The photo is always kept, and whoever wants to see it again is not asked a second time.
import { useSyncExternalStore } from 'react';
import type { ClothingItem } from '../engine/model';
import { getFlag, getImage, readJsonValue, setFlag, writeJsonValue } from '../data/db';
import { canCutOut, cutOut } from '../image/cutoutClient';
import { holdReload } from './reload';
import { changeCutout, hasCutout } from './store';

const KEPT_KEY = 'wm.photosAsTheyAre';
const OFF_KEY = 'wm.noAutoClear';

/** The items whose photo still has its background, without those in [kept]. */
export const toClear = (items: ClothingItem[], cleared: (imageId: string) => boolean, kept: string[]) => items.filter((i) => !cleared(i.imageId) && !kept.includes(i.imageId));
const kept = () => readJsonValue<string[]>(KEPT_KEY) ?? [];
export const openPhotos = (items: ClothingItem[]) => toClear(items, hasCutout, kept());
/** These photos stay as they are until asked otherwise. */
export const keepPhotos = (ids: string[]) => {
  writeJsonValue(KEPT_KEY, [...new Set([...kept(), ...ids])]);
  tell();
};

export interface Job { done: number; of: number; made: number; failed: boolean }
let job: Job | null = null;
let queue: string[] = [];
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
/** Starts, or adds to what is being done. Resolves when nothing is left to do. */
export function clearBackgrounds(items: ClothingItem[]): Promise<Job> {
  const more = items.map((i) => i.imageId).filter((id) => !queue.includes(id) && !hasCutout(id));
  queue.push(...more);
  job ??= { done: 0, of: 0, made: 0, failed: false };
  job.of += more.length;
  tell();
  running ??= work().finally(() => (running = null));
  return running;
}
export function stopClearing() {
  queue = [];
  tell();
}

async function work(): Promise<Job> {
  const release = holdReload();
  const now = job!;
  let result: Job = now;
  try {
    while (queue.length) {
      const id = queue[0];
      const photo = await getImage(id);
      const cut = photo ? await cutOut(photo) : null;
      if (queue[0] !== id) continue; // stopped meanwhile
      queue.shift();
      if (cut && (await getImage(id))) { // the item may be gone by now
        await changeCutout(id, cut);
        job!.made++;
      } else if (photo && !cut) keepPhotos([id]);
      job!.done++;
      tell();
    }
  } catch {
    job!.failed = true; // e.g. offline on first use: they stay open for another time
    queue = [];
  } finally {
    result = job!;
    job = null;
    release();
    tell();
  }
  return result;
}

/** For pieces just photographed, unless the user went back to photos everywhere. */
export const clearByItself = (item: ClothingItem) => { if (canCutOut() && !getFlag(OFF_KEY)) void clearBackgrounds([item]); };
export const setByItself = (on: boolean) => setFlag(OFF_KEY, !on);
