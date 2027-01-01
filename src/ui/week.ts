// The week plan: which outfit for which day. Unlike the trip planner, which packs as little as it can, this one
// varies: pieces rest between days. The plan and the weekday occasions are kept on this device only.
import { isComplete, itemSlot, makeOutfit, outfitKey, type ClothingItem, type Formality, type Outfit, type Rating, type Slot, type WearEntry, type WeatherSnapshot } from '../engine/model';
import { WEEK_KEY, readJsonValue, writeJsonValue } from '../data/db';
import { tasteRanker } from './taste';
import { daysBetween } from './wear';

export const WEEK_DAYS = 7;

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

/** What a day has: the outfit worn, or else what was planned and is still there. */
export function onDay(date: string, planned: Record<string, { itemIds: number[] }>, wears: WearEntry[], items: ClothingItem[]): ClothingItem[] {
  return wornOutfit(wears, items, date) ?? (planned[date]?.itemIds ?? []).map((id) => items.find((i) => i.id === id)).filter((i) => i != null);
}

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
      let cost = 0;
      for (const w of near) {
        const fade = (REST_DAYS + 1 - w.away) / REST_DAYS;
        for (const i of o.items) if (w.ids.includes(i.id)) cost += REST_POINTS[slots.get(i.id) ?? itemSlot(i)] * Math.min(1, fade);
        if (keyOf(w.ids) === outfitKey(o)) cost += SAME_OUTFIT_POINTS;
      }
      return taste(o) - cost;
    };
    const best = pool.map((o) => ({ o, v: value(o) })).reduce((a, b) => (b.v > a.v ? b : a)).o;
    worn.push({ date: d.date, ids: best.items.map((i) => i.id) });
    return best;
  });
}

// ---------------------------------------------------------------- what is remembered

export interface PlannedDay {
  itemIds: number[];
  skipped: string[];
  /** How well it fitted the forecast when it was planned. */
  fit?: number | null;
  /** Chosen by hand: planning again leaves it. */
  mine?: boolean;
}
export interface StoredWeek {
  days: Record<string, PlannedDay>;
  /** By weekday, 0 = Sunday. */
  occasions: Partial<Record<number, Formality>>;
  /** The last forecast and the place it is for, for when there is no connection. */
  forecast?: { place: string; days: { date: string; weather: WeatherSnapshot }[] };
}

/** The plan without what the app chose. */
export const onlyMine = (days: StoredWeek['days']): StoredWeek['days'] => Object.fromEntries(Object.entries(days).filter(([, d]) => d.mine));

export const loadWeek = (): StoredWeek => ({ days: {}, occasions: {}, ...(readJsonValue<StoredWeek>(WEEK_KEY) ?? {}) });

/** Stores the plan; days before [today] are dropped. */
export function saveWeek(w: StoredWeek, today: string) {
  writeJsonValue(WEEK_KEY, { ...w, days: Object.fromEntries(Object.entries(w.days).filter(([d]) => d >= today)) });
}
