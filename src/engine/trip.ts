// Trip packing planner (same as Android domain/trip/TripPlanner.kt). Pure and synchronous; runs in the
// engine worker. For each day it asks the engine for weather outfits, then picks one outfit per day so
// that the suitcase stays small: a new item costs points, re-wearing a top on several days costs a few,
// and no day may drop far below its best possible outfit.
import { clash, outOfPlace } from './clash';
import { outfitsForWeather } from './engine';
import { isComplete, isTopOf, itemSlot, outfitKey, type ClothingItem, type Formality, type Outfit, type UserProfile, type WeatherSnapshot } from './model';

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

/** How to weigh a small suitcase against wearing something twice. */
export interface PackingRules {
  candidates: number;
  maxDrop: number;
  rewearCost: number;
  /** From the third day on that the same top or dress is worn. */
  thirdCost?: number;
  /** For an outfit more than MAX_DROP points below that day's best. */
  poorCost?: number;
}
/** As on Android. */
export const LIGHT: PackingRules = { candidates: CANDIDATES, maxDrop: MAX_DROP, rewearCost: REWEAR_COST };
/** Web only: as light, but no top or dress for a third day if anything else will do, even something that suits less. */
export const PACK: PackingRules = { candidates: 40, maxDrop: 18, rewearCost: REWEAR_COST, thirdCost: 60, poorCost: 25 };
/** Web only: a fresh top every day as long as there are enough good ones. */
export const FRESH: PackingRules = { candidates: 40, maxDrop: 18, rewearCost: 40 };

export type PackingStyle = 'LIGHT' | 'FRESH';
export interface TripOptions {
  style: PackingStyle;
  occasion: Formality | null;
}

const PACK_ORDER = ['OUTERWEAR', 'MID_LAYER', 'ONE_PIECE', 'TOP', 'BOTTOM', 'SHOES', 'ACCESSORY'];

function cost(o: Outfit, worth: number, packed: Map<number, number>, best: number, rules: PackingRules): number {
  let c = best - worth;
  if (c > MAX_DROP) c += rules.poorCost ?? 0;
  for (const it of o.items) {
    const uses = packed.get(it.id) ?? 0;
    if (uses === 0) c += NEW_ITEM_COST;
    else if (isTopOf(it, o.items)) c += rules.rewearCost * uses + (uses > 1 ? rules.thirdCost ?? 0 : 0);
  }
  return c;
}

/** Picks one outfit per day from [candidates] (best first), with [off] points less than their score; deterministic. Exported for tests. */
export function choose(candidates: Outfit[][], rules: PackingRules = LIGHT, off: (o: Outfit, day: number) => number = (o) => clash(o.items)): (Outfit | null)[] {
  const n = candidates.length;
  const pools = candidates.map((all, day) => {
    const list = all.map((o) => ({ o, worth: o.score.total - off(o, day) }));
    const best = list.length ? Math.max(...list.map((x) => x.worth)) : 0;
    return { best, list: list.filter((x) => x.worth >= best - rules.maxDrop) };
  });
  const picks: (Outfit | null)[] = Array(n).fill(null);
  const usage = new Map<number, number>();
  const add = (o: Outfit | null, d: number) => o?.items.forEach((i) => usage.set(i.id, (usage.get(i.id) ?? 0) + d));
  const pick = (day: number) => {
    let bestO: Outfit | null = null;
    let bestC = Infinity;
    for (const { o, worth } of pools[day].list) {
      const c = cost(o, worth, usage, pools[day].best, rules);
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

const tops = (picks: (Outfit | null)[]) => picks.flatMap((o) => o?.items.filter((i) => isTopOf(i, o.items)) ?? []);
/** The most days on which one top or one-piece is worn. */
function mostWorn(picks: (Outfit | null)[]): number {
  const days = new Map<number, number>();
  for (const i of tops(picks)) days.set(i.id, (days.get(i.id) ?? 0) + 1);
  return Math.max(0, ...days.values());
}

/** On how many days a top or one-piece is worn that was already worn on another day of the trip. */
export function rewornTops(picks: (Outfit | null)[]): number {
  const worn = tops(picks).map((i) => i.id);
  return worn.length - new Set(worn).size;
}

/** A different outfit for one day, given what is packed for the [others]; null if all have been [seen]. */
export function another(candidates: Outfit[], others: (Outfit | null)[], seen: string[], off: (o: Outfit) => number = (o) => clash(o.items)): Outfit | null {
  const uses = new Map<number, number>();
  others.forEach((o) => o?.items.forEach((i) => uses.set(i.id, (uses.get(i.id) ?? 0) + 1)));
  const left = candidates.filter((o) => !seen.includes(outfitKey(o))).map((o) => ({ o, c: cost(o, o.score.total - off(o), uses, o.score.total, LIGHT) - o.score.total }));
  return left.length ? left.reduce((a, b) => (b.c < a.c ? b : a)).o : null;
}

/** What goes in the suitcase for these outfits, and on which days it is worn. */
export function packingOf(picks: (Outfit | null)[]): PackItem[] {
  const packed = new Map<number, PackItem>();
  picks.forEach((o, d) => o?.items.forEach((it) => {
    const p = packed.get(it.id) ?? { item: it, days: [] };
    p.days.push(d);
    packed.set(it.id, p);
  }));
  return [...packed.values()].sort(
    (a, b) => PACK_ORDER.indexOf(itemSlot(a.item)) - PACK_ORDER.indexOf(itemSlot(b.item)) || b.days.length - a.days.length || a.item.id - b.item.id,
  );
}

export function planTrip(wardrobe: ClothingItem[], profile: UserProfile, days: TripDay[], options: TripOptions = { style: 'LIGHT', occasion: null }): TripPlan {
  const plan = (rules: PackingRules) => choose(days.map((d) =>
    // Where shorts or sandals cost points, there have to be others to choose from.
    outfitsForWeather(wardrobe, { profile, weather: d.weather, targetFormality: options.occasion, jumperAlone: true }, clash(wardrobe, d.weather) ? Math.max(rules.candidates, PACK.candidates) : rules.candidates)
      .filter(isComplete)), rules, (o, day) => clash(o.items, days[day].weather) + outOfPlace(o.items, options.occasion));
  let picks = plan(options.style === 'FRESH' ? FRESH : LIGHT);
  // Looking at more outfits takes longer, so only where the same top or dress would be worn day after day.
  if (options.style === 'LIGHT' && mostWorn(picks) > 2) picks = plan(PACK);
  return { days: days.map((d, i) => ({ ...d, outfit: picks[i] })), packing: packingOf(picks) };
}
