// The week plan: which outfit for which day. Unlike the trip planner, which packs as little as it can, this one
// varies: pieces rest between days. What is kept of it: src/data/week.ts.
import { isComplete, isTopOf, itemSlot, wornAlone, makeOutfit, outfitKey, wearable, type ClothingItem, type Formality, type Outfit, type Rating, type Slot, type WearEntry, type WeatherSnapshot } from '../engine/model';
import { clash, outOfPlace } from '../engine/clash';
import { tasteRanker } from './taste';
import { addDays, daysBetween } from './wear';
import type { PlannedDay } from '../data/week';

export { WEEK_DAYS } from '../data/week';

/** Points a piece costs when it is also worn the day before or after; fades to nothing after a week. */
const REST_POINTS: Record<Slot, number> = { TOP: 14, ONE_PIECE: 16, BOTTOM: 7, MID_LAYER: 7, OUTERWEAR: 1.5, SHOES: 1.5, ACCESSORY: 1 };
const REST_DAYS = 6;
const SAME_OUTFIT_POINTS = 12;
/** Variety may cost points, but not this much of the weather fit (0 to 1). */
const WEATHER_MARGIN = 0.2;

/** Whether an outfit that fitted the forecast when it was planned does so no longer. */
export const weatherTurned = (planned: number | null | undefined, now: number | null) => planned != null && now != null && now < planned - WEATHER_MARGIN;

/** The full outfit worn on [date], the last if there were several: it stands in the plan instead of what was planned. */
export function wornOutfit(wears: WearEntry[], items: ClothingItem[], date: string): ClothingItem[] | null {
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const w of wears.filter((e) => e.date === date).sort((a, b) => b.createdAt - a.createdAt)) {
    const found = w.itemIds.map((id) => byId.get(id)).filter((i) => i != null);
    if (found.length === w.itemIds.length && isComplete(makeOutfit(found))) return found;
  }
  return null;
}

/** What a day has: the outfit worn, or else what was planned if all of it can still be had. [owned]: also what is put away. */
export function onDay(date: string, planned: Record<string, { itemIds: number[] }>, wears: WearEntry[], items: ClothingItem[], owned = items): ClothingItem[] {
  const worn = wornOutfit(wears, owned, date);
  if (worn) return worn;
  const there = (planned[date]?.itemIds ?? []).map((id) => items.find((i) => i.id === id));
  return there.every((i) => i != null) ? there : [];
}

/** Clothes in the wash are not there today or tomorrow; after that they are expected back. */
export const availableOn = (date: string, today: string, items: ClothingItem[]) => (date <= addDays(today, 1) ? wearable(items) : items);

const all = (ids: number[], items: ClothingItem[]) => {
  const found = ids.map((id) => items.find((i) => i.id === id)).filter((i) => i != null);
  return ids.length && found.length === ids.length ? found : null;
};
/** The clothes planned for a day if they can still be worn, or null. What the app planned needs all [clean] that day; what
 *  the user chose stays with a piece in the wash: it may be back in time, and it is not for the app to choose again. */
export const keptFor = (plan: PlannedDay | undefined, clean: ClothingItem[], items: ClothingItem[]): ClothingItem[] | null =>
  all(plan?.itemIds ?? [], plan?.mine ? items : clean);

/** The two pieces that tell an outfit from the next day's; the coat and the shoes are often the same. */
export function atAGlance(outfit: ClothingItem[]): ClothingItem[] {
  const of = (...slots: Slot[]) => slots.map((s) => outfit.find((i) => itemSlot(i) === s)).find((i) => i != null);
  const main = of('ONE_PIECE', 'MID_LAYER', 'TOP');
  const second = main && itemSlot(main) === 'ONE_PIECE' ? of('MID_LAYER', 'OUTERWEAR', 'SHOES') : of('BOTTOM', 'OUTERWEAR', 'SHOES');
  const two = [main, second].filter((i) => i != null);
  return two.length ? two : outfit.slice(0, 2);
}

export interface WeekDay {
  date: string;
  occasion: Formality | null;
  candidates: Outfit[];
  /** Chosen before; stays. */
  fixed: Outfit | null;
  /** Keys of outfits turned down for this day. */
  skipped: string[];
  weather?: WeatherSnapshot;
}

export function chooseWeek(days: WeekDay[], own: { items: ClothingItem[]; ratings: Rating[]; wears: WearEntry[] }): (Outfit | null)[] {
  const slots = new Map(own.items.map((i) => [i.id, itemSlot(i)]));
  const worn: { date: string; ids: number[] }[] = own.wears.map((w) => ({ date: w.date, ids: w.itemIds }));
  days.forEach((d) => d.fixed && worn.push({ date: d.date, ids: d.fixed.items.map((i) => i.id) }));
  const keyOf = (ids: number[]) => [...ids].sort((a, b) => a - b).join('-');
  return days.map((d) => {
    if (d.fixed) return d.fixed;
    const fresh = d.candidates.filter((o) => !d.skipped.includes(outfitKey(o)));
    const left = fresh.length ? fresh : d.candidates;
    const bestFit = Math.max(...left.map((o) => o.score.weatherFit ?? 0));
    const pool = left.filter((o) => o.score.weatherFit == null || o.score.weatherFit >= bestFit - WEATHER_MARGIN);
    if (!pool.length) return null;
    const near = worn.map((w) => ({ ...w, away: Math.abs(daysBetween(w.date, d.date)) })).filter((w) => w.away <= REST_DAYS);
    const taste = tasteRanker(pool, own.items, own.ratings, d.occasion);
    const value = (o: Outfit) => {
      let cost = clash(o.items, d.weather) + outOfPlace(o.items, d.occasion);
      for (const w of near) {
        const fade = (REST_DAYS + 1 - w.away) / REST_DAYS;
        for (const i of o.items) if (w.ids.includes(i.id)) cost += REST_POINTS[isTopOf(i, o.items) && wornAlone(i) ? 'TOP' : slots.get(i.id) ?? itemSlot(i)] * Math.min(1, fade);
        if (keyOf(w.ids) === outfitKey(o)) cost += SAME_OUTFIT_POINTS;
      }
      return taste(o) - cost;
    };
    const best = pool.map((o) => ({ o, v: value(o) })).reduce((a, b) => (b.v > a.v ? b : a)).o;
    worn.push({ date: d.date, ids: best.items.map((i) => i.id) });
    return best;
  });
}
