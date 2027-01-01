// Asks the cut-out worker, which is only started when it is needed.
let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (b: Blob | null) => void; reject: (e: Error) => void }>();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../worker/cutout.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id: number; cut?: Blob | null; error?: string }>) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.error != null) w?.reject(new Error(e.data.error));
    else w?.resolve(e.data.cut ?? null);
  };
  worker.onerror = () => {
    for (const w of waiting.values()) w.reject(new Error('Worker failed'));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Whether this browser can do it. */
export const canCutOut = () => typeof OffscreenCanvas !== 'undefined' && typeof DecompressionStream !== 'undefined' && typeof WebAssembly !== 'undefined';

/** 'sure': only if it is sure. 'anyway': its best guess. 'drawn': of a picture that an image model drew on plain white. */
export type How = 'sure' | 'anyway' | 'drawn';
/** The garment without its background; null if none could be made out. Fails offline on first use. */
export function cutOut(photo: Blob, how: How = 'sure'): Promise<Blob | null> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ id, photo, how });
  });
}
