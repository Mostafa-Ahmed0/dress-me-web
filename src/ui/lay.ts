// The look of an outfit: its pieces laid out as one would on a bed, and what one would call it.
import { itemSlot, type ClothingItem, type Slot } from '../engine/model';
import { caption } from './collage';

/** In percent of the picture; [r] is the angle in degrees. Later pieces lie on top. */
export interface Place { x: number; y: number; w: number; h: number; r: number }
type P = [x: number, y: number, w: number, h: number, r: number];

/** Small things fill the corners. */
const EXTRAS: P[] = [[0, 76, 20, 23, -5], [48, 80, 18, 19, 6], [38, 57, 17, 18, 4]];

export function layOut(slots: Slot[]): Place[] {
  const has = (s: Slot) => slots.includes(s);
  const uppers = (['MID_LAYER', 'TOP'] as Slot[]).filter(has);
  const at: Partial<Record<Slot, P>> = {};
  const put = (s: Slot, ...p: P) => { if (has(s)) at[s] = p; };
  const big = slots.filter((s) => s !== 'ACCESSORY');
  if (big.length === 1) at[big[0]] = [10, 6, 80, 86, 0];
  else if (has('OUTERWEAR')) {
    put('OUTERWEAR', 1, 2, 66, 75, -3);
    if (uppers.length === 2) {
      put('MID_LAYER', 52, 0, 46, 35, 4);
      put('TOP', 50, 28, 44, 34, -2);
    } else if (uppers.length) put(uppers[0], 50, 2, 48, 39, 5);
    if (has('BOTTOM')) put('BOTTOM', uppers.length === 2 ? 60 : 57, uppers.length === 2 ? 46 : 38, 40, uppers.length === 2 ? 52 : 58, 3);
    put('ONE_PIECE', 55, uppers.length ? 33 : 14, 44, uppers.length ? 64 : 72, 3);
    put('SHOES', 17, 73, 38, 26, -6);
  } else {
    const dress = has('ONE_PIECE');
    put('ONE_PIECE', 2, 1, 60, 78, -2);
    if (dress) uppers.forEach((s, i) => put(s, 54, 2 + i * 30, 44, 34, 4));
    else if (uppers.length === 2) {
      put('MID_LAYER', 1, 2, 54, 46, -3);
      put('TOP', 48, 0, 50, 42, 4);
    } else if (uppers.length) put(uppers[0], 2, 3, 60, 52, -3);
    put('BOTTOM', dress ? 60 : 52, dress ? 40 : uppers.length === 2 ? 40 : 34, dress ? 38 : 46, dress ? 56 : uppers.length === 2 ? 58 : 62, 3);
    put('SHOES', dress ? 57 : 8, dress ? 68 : 63, 40, 30, dress ? 5 : -6);
  }
  let extra = 0;
  return slots.map((s) => {
    const own = at[s];
    delete at[s]; // a second piece of the same kind is an extra
    const k = extra;
    const [x, y, w, h, r] = own ?? (extra++, !big.length ? extraAlone(k, slots.length) : EXTRAS[k] ?? [Math.min(84, (k - 3) * 15), 0, 14, 16, 0]);
    return { x, y, w, h, r };
  });
}

const extraAlone = (k: number, n: number): P => [2 + (k * 96) / n, 20, 96 / n - 2, 60, 0];

/** Its two main pieces: "Camel coat, navy jumper". [items] from the outside in, as they are shown. */
export function outfitName(items: ClothingItem[]): string {
  const main = items.filter((i) => itemSlot(i) !== 'ACCESSORY' && itemSlot(i) !== 'SHOES');
  return caption((main.length ? main : items).slice(0, 2));
}
