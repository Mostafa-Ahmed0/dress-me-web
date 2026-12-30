// Promise wrapper around the engine worker. Every request gets its own answer; callers that can be
// superseded (useAsync, the add-item flow) drop stale results themselves.
import type { Category, ClothingItem, GapSuggestion, ItemColor, NamedColor, Outfit, OutfitScore, UserProfile } from '../engine/model';
import type { MatchContext } from '../engine/scorer';
import type { TripDay, TripOptions, TripPlan } from '../engine/trip';
import type { WhatIf } from '../engine/whatif';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'Worker failed'));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

function call<T>(type: string, args: unknown[], transfer: Transferable[] = []): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    getWorker().postMessage({ id, type, args }, transfer);
  });
}

export const engine = {
  outfitsForWeather: (items: ClothingItem[], ctx: MatchContext, limit?: number) => call<Outfit[]>('outfitsForWeather', [items, ctx, limit]),
  outfitsAround: (anchor: ClothingItem, items: ClothingItem[], ctx: MatchContext, limit?: number) => call<Outfit[]>('outfitsAround', [anchor, items, ctx, limit]),
  findGaps: (items: ClothingItem[], ctx: MatchContext) => call<GapSuggestion[]>('findGaps', [items, ctx]),
  gapsForOutfit: (o: Outfit, items: ClothingItem[], ctx: MatchContext) => call<GapSuggestion[]>('gapsForOutfit', [o, items, ctx]),
  scoreOutfit: (o: Outfit, ctx: MatchContext) => call<OutfitScore>('scoreOutfit', [o, ctx]),
  personalPalette: (p: UserProfile) => call<NamedColor[]>('personalPalette', [p]),
  planTrip: (items: ClothingItem[], p: UserProfile, days: TripDay[], options?: TripOptions) => call<TripPlan>('planTrip', [items, p, days, options]),
  whatIf: (items: ClothingItem[], p: UserProfile, c: Category, argb: number) => call<WhatIf>('whatIf', [items, p, c, argb]),
  extractColors: (px: Uint32Array, w: number, h: number) => call<ItemColor[]>('extractColors', [px, w, h]),
  sampleSkin: (px: Uint32Array, w: number, h: number, r: { left: number; top: number; right: number; bottom: number }) =>
    call<number | null>('sampleSkin', [px, w, h, r.left, r.top, r.right, r.bottom]),
  samplePatch: (px: Uint32Array, w: number, h: number, x: number, y: number) => call<number | null>('samplePatch', [px, w, h, x, y]),
};
