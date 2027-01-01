/// <reference lib="webworker" />
// Runs the outfit engine and the pixel analysis off the main thread.
import { personalPalette } from '../engine/analyzer';
import { findGaps, gapsForOutfit, outfitsAround, outfitsForWeather, scoreOutfit } from '../engine/engine';
import type { ClothingItem } from '../engine/model';
import type { MatchContext } from '../engine/scorer';
import { planTrip } from '../engine/trip';
import { whatIf } from '../engine/whatif';
import { extractColors } from '../image/garment';
import { regionPixels, robustColor, sampleSkin } from '../image/skin';

const handlers: Record<string, (...a: never[]) => unknown> = {
  outfitsForWeather: (items: ClothingItem[], ctx: MatchContext, limit?: number) => outfitsForWeather(items, { ...ctx, jumperAlone: true }, limit),
  outfitsAround: (anchor: ClothingItem, items: ClothingItem[], ctx: MatchContext, limit?: number) => outfitsAround(anchor, items, { ...ctx, jumperAlone: true }, limit),
  findGaps: (items: ClothingItem[], ctx: MatchContext) => findGaps(items, { ...ctx, jumperAlone: true }),
  gapsForOutfit,
  scoreOutfit,
  personalPalette,
  planTrip,
  whatIf,
  extractColors: (px: Uint32Array, w: number, h: number) => extractColors(px, w, h, 5),
  sampleSkin: (px: Uint32Array, w: number, h: number, l: number, t: number, r: number, b: number) => {
    const reg = regionPixels(px, w, h, l, t, r, b);
    return reg ? sampleSkin(reg[0], reg[1], reg[2], true) : null;
  },
  samplePatch: (px: Uint32Array, w: number, h: number, nx: number, ny: number) => {
    const rf = 0.025;
    const rx = (rf * h) / w;
    const reg = regionPixels(px, w, h, nx - rx, ny - rf, nx + rx, ny + rf);
    return reg ? robustColor(reg[0], reg[1], reg[2]) : null;
  },
};

self.onmessage = (e: MessageEvent<{ id: number; type: string; args: unknown[] }>) => {
  const { id, type, args } = e.data;
  try {
    const fn = handlers[type];
    if (!fn) throw new Error('Unknown request ' + type);
    const result = (fn as (...a: unknown[]) => unknown)(...args);
    (self as unknown as Worker).postMessage({ id, ok: true, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String((err as Error)?.message ?? err) });
  }
};
