// Asks the cut-out worker, which is only started when it is needed and ends when it is not: the model takes a lot of memory.
import type { Guess } from './kind';

const IDLE_MS = 30_000;
let worker: Worker | null = null;
let rest: ReturnType<typeof setTimeout> | undefined;
const stop = () => {
  worker?.terminate();
  worker = null;
};
let seq = 0;
const waiting = new Map<number, { resolve: (answer: Answer) => void; reject: (e: Error) => void }>();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../worker/cutout.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id: number; answer?: Answer; error?: string }>) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.error != null) w?.reject(new Error(e.data.error));
    else w?.resolve(e.data.answer ?? null);
    if (!waiting.size) rest = setTimeout(stop, IDLE_MS);
  };
  worker.onerror = () => {
    for (const w of waiting.values()) w.reject(new Error('Worker failed'));
    waiting.clear();
    stop();
  };
  return worker;
}

/** Whether this browser can do it. */
export const canCutOut = () => typeof OffscreenCanvas !== 'undefined' && typeof DecompressionStream !== 'undefined' && typeof WebAssembly !== 'undefined';

/** 'sure': only if it is sure. 'anyway': its best guess. 'drawn': of a picture that an image model drew on plain white. */
export type How = 'sure' | 'anyway' | 'drawn';
/** What the worker is asked: the cut-out, what is on the photo, or a photo of each piece on it. */
export type Ask = How | 'guess' | 'split' | 'outline' | Mask;
/** How much of each pixel of a photo belongs to the garment (0 to 255), for the photo made [w] by [h]. */
export interface Mask { alpha: Uint8ClampedArray; w: number; h: number }
export type Answer = Blob | Guess | Blob[] | Mask | null;
function ask<T extends Blob | Guess | Blob[] | Mask>(photo: Blob, what: Ask): Promise<T | null> {
  const id = ++seq;
  clearTimeout(rest);
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (answer: Answer) => void, reject });
    getWorker().postMessage({ id, photo, what });
  });
}
/** The garment without its background; null if none could be made out. Fails offline on first use. */
export const cutOut = (photo: Blob, how: How = 'sure') => ask<Blob>(photo, how);
/** What it takes for the garment, however unsure, to be put right by hand. Fails offline on first use. */
export const outline = async (photo: Blob) => (await ask<Mask>(photo, 'outline'))!;
/** The garment as [mask] says, finished like every cut-out; null if that is next to nothing. */
export const cutAlong = (photo: Blob, mask: Mask) => ask<Blob>(photo, mask);
/** What kind of garment is on the photo; null if none could be made out. Fails offline on first use. */
export const guess = (photo: Blob) => ask<Guess>(photo, 'guess');
/** A photo of each piece that lies on [photo] next to others; empty if there are not several. Fails offline on first use. */
export const splitPhoto = async (photo: Blob) => (await ask<Blob[]>(photo, 'split')) ?? [];
