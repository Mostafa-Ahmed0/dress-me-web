// How much of the wardrobe is really worn, in total, by kind and by colour.
import { nameOf } from '../engine/analyzer';
import { SLOTS, SLOT_NAME, dominantColor, itemSlot, type ClothingItem, type WearEntry } from '../engine/model';
import { daysBetween, localDay } from './wear';

/** Long enough to have worn most of a season's clothes. */
export const USED_DAYS = 90;
const MOST_COLOURS = 6;

export interface Share { name: string; worn: number; of: number; argb?: number }
export interface Usage extends Omit<Share, 'name'> { kinds: Share[]; colours: Share[] }

export function usage(items: ClothingItem[], wears: WearEntry[], today = localDay()): Usage {
  const lately = new Set(wears.filter((w) => w.date <= today && daysBetween(w.date, today) < USED_DAYS).flatMap((w) => w.itemIds));
  const count = (all: ClothingItem[]) => ({ worn: all.filter((i) => lately.has(i.id)).length, of: all.length });
  const colours = new Map<string, ClothingItem[]>();
  for (const i of items) {
    const c = dominantColor(i);
    if (c != null) colours.set(nameOf(c), [...(colours.get(nameOf(c)) ?? []), i]);
  }
  return {
    ...count(items),
    kinds: SLOTS.map((s) => ({ name: SLOT_NAME[s], ...count(items.filter((i) => itemSlot(i) === s)) })).filter((k) => k.of > 0),
    colours: [...colours].map(([name, all]) => ({ name, argb: dominantColor(all[0])!, ...count(all) })).sort((a, b) => b.of - a.of || b.worn - a.worn).slice(0, MOST_COLOURS),
  };
}
