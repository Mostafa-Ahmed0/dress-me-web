// Trip packing planner (same as Android domain/trip/TripPlanner.kt). Pure and synchronous; runs in the
// engine worker. For each day it asks the engine for weather outfits, then picks one outfit per day so
// that the suitcase stays small: a new item costs points, re-wearing a top on several days costs a few,
// and no day may drop far below its best possible outfit.
import { outfitsForWeather } from './engine';
import { isComplete, itemSlot, type ClothingItem, type Outfit, type UserProfile, type WeatherSnapshot } from './model';

export interface TripDay {
  date: string; // YYYY-MM-DD
  weather: WeatherSnapshot;
}

export interface PlannedDay {
  date: string;
  weather: WeatherSnapshot;
  /** null when the wardrobe has no complete outfit for this day. */
  outfit: Outfit | null;
}

export interface PackItem {
  item: ClothingItem;
  /** Days (indexes into `days`) the item is worn. */
  days: number[];
}

export interface TripPlan {
  days: PlannedDay[];
  packing: PackItem[];
}

/** Candidate outfits per day. */
export const CANDIDATES = 12;
/** A day's pick may be at most this many points below that day's best outfit. */
export const MAX_DROP = 8;
/** Cost of putting one more item in the suitcase, in score points. */
export const NEW_ITEM_COST = 6;
/** Cost of wearing the same top or one-piece again on another day of the trip. */
export const REWEAR_COST = 4;
const REWEAR_SLOTS = new Set(['TOP', 'ONE_PIECE']);
const PACK_ORDER = ['OUTERWEAR', 'MID_LAYER', 'ONE_PIECE', 'TOP', 'BOTTOM', 'SHOES', 'ACCESSORY'];

function cost(o: Outfit, packed: Map<number, number>, best: number): number {
  let c = best - o.score.total;
  for (const it of o.items) {
    const uses = packed.get(it.id) ?? 0;
    if (uses === 0) c += NEW_ITEM_COST;
    else if (REWEAR_SLOTS.has(itemSlot(it))) c += REWEAR_COST * uses;
  }
  return c;
}

/** Picks one outfit per day from [candidates] (best first); deterministic. Exported for tests. */
export function choose(candidates: Outfit[][]): (Outfit | null)[] {
  const n = candidates.length;
  const pools = candidates.map((list) => {
    const best = list[0]?.score.total ?? 0;
    return { best, list: list.filter((o) => o.score.total >= best - MAX_DROP) };
  });
  const picks: (Outfit | null)[] = Array(n).fill(null);
  const usage = new Map<number, number>();
  const add = (o: Outfit | null, d: number) => o?.items.forEach((i) => usage.set(i.id, (usage.get(i.id) ?? 0) + d));
  const pick = (day: number) => {
    let bestO: Outfit | null = null;
    let bestC = Infinity;
    for (const o of pools[day].list) {
      const c = cost(o, usage, pools[day].best);
      if (c < bestC) {
        bestC = c;
        bestO = o;
      }
    }
    return bestO;
  };
  // Hardest days first (fewest acceptable outfits), so they set the core of the suitcase.
  const order = [...Array(n).keys()].sort((a, b) => pools[a].list.length - pools[b].list.length || a - b);
  for (const d of order) {
    picks[d] = pick(d);
    add(picks[d], 1);
  }
  // Two rounds of local improvement: re-pick each day given all the others.
  for (let round = 0; round < 2; round++) {
    for (const d of order) {
      add(picks[d], -1);
      picks[d] = pick(d);
      add(picks[d], 1);
    }
  }
  return picks;
}

export function planTrip(wardrobe: ClothingItem[], profile: UserProfile, days: TripDay[]): TripPlan {
  const candidates = days.map((d) =>
    outfitsForWeather(wardrobe, { profile, weather: d.weather, targetFormality: null }, CANDIDATES).filter(isComplete),
  );
  const picks = choose(candidates);
  const packed = new Map<number, PackItem>();
  picks.forEach((o, d) => o?.items.forEach((it) => {
    const p = packed.get(it.id) ?? { item: it, days: [] };
    p.days.push(d);
    packed.set(it.id, p);
  }));
  const packing = [...packed.values()].sort(
    (a, b) => PACK_ORDER.indexOf(itemSlot(a.item)) - PACK_ORDER.indexOf(itemSlot(b.item)) || b.days.length - a.days.length || a.item.id - b.item.id,
  );
  return { days: days.map((d, i) => ({ ...d, outfit: picks[i] })), packing };
}
