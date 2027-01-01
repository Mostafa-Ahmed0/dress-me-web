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
const waiting = new Map<number, { resolve: (answer: Blob | Guess | null) => void; reject: (e: Error) => void }>();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../worker/cutout.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id: number; answer?: Blob | Guess | null; error?: string }>) => {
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
/** What the worker is asked: the cut-out, or what is on the photo. */
export type Ask = How | 'guess';
function ask<T extends Blob | Guess>(photo: Blob, what: Ask): Promise<T | null> {
  const id = ++seq;
  clearTimeout(rest);
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (answer: Blob | Guess | null) => void, reject });
    getWorker().postMessage({ id, photo, what });
  });
}
/** The garment without its background; null if none could be made out. Fails offline on first use. */
export const cutOut = (photo: Blob, how: How = 'sure') => ask<Blob>(photo, how);
/** What kind of garment is on the photo; null if none could be made out. Fails offline on first use. */
export const guess = (photo: Blob) => ask<Guess>(photo, 'guess');
