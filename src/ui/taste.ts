// Learning the user's taste from thumbs up and down. As with the wear log, the engine's scores stay untouched
// (they match the Android app); only the order of the suggestions changes.
import { clash } from '../engine/clash';
import { nameOf } from '../engine/analyzer';
import { displayName, dominantColor, idsKey, itemSlot, kindOf, outfitKey, shortName, type ClothingItem, type Formality, type Outfit, type Rating, type Slot } from '../engine/model';

/** The most points that thumbs on one piece can add or take, by how much of the look it makes. */
const PIECE_POINTS: Record<Slot, number> = { TOP: 9, ONE_PIECE: 12, MID_LAYER: 8, BOTTOM: 8, OUTERWEAR: 6, SHOES: 5, ACCESSORY: 2 };
/** The same for the colours of the upper and lower half together. */
const PAIR_POINTS = 9;
const MOST_POINTS = 16;
const SAME_OUTFIT_POINTS = 4;
/** A thumb given for another occasion says less about this one. */
const OTHER_OCCASION = 0.5;
/** Outfits this much worse for the weather than the best one get no help from thumbs. */
const WEATHER_MARGIN = 0.2;

interface Votes {
  up: number;
  down: number;
}

/** -1 (always down) to 1 (always up). Careful at first: one thumb alone moves it by a third. */
const lean = (v: Votes | undefined) => (v ? (v.up - v.down) / (v.up + v.down + 2) : 0);
const keyOf = (ids: number[]) => [...ids].sort((a, b) => a - b).join('-');

export const ratingOf = (ratings: Rating[], itemIds: number[]): Rating | undefined => {
  const key = keyOf(itemIds);
  return ratings.find((r) => keyOf(r.itemIds) === key);
};

/** "navy with camel": the colour one sees on top, with the colour below. */
function colourPair(items: ClothingItem[]): string | null {
  const of = (...slots: Slot[]) => {
    const it = slots.map((s) => items.find((i) => itemSlot(i) === s)).find(Boolean);
    const c = it && dominantColor(it);
    return c == null ? null : nameOf(c);
  };
  const upper = of('MID_LAYER', 'TOP');
  const lower = of('BOTTOM');
  return upper && lower ? `${upper} with ${lower}` : null;
}

function votes(items: ClothingItem[], ratings: Rating[], occasion: Formality | null) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const pieces = new Map<number, Votes>();
  const pairs = new Map<string, Votes>();
  const add = <K>(m: Map<K, Votes>, key: K, liked: boolean, weight: number) => {
    const v = m.get(key) ?? { up: 0, down: 0 };
    v[liked ? 'up' : 'down'] += weight;
    m.set(key, v);
  };
  for (const r of ratings) {
    const weight = occasion && r.occasion && r.occasion !== occasion ? OTHER_OCCASION : 1;
    for (const id of r.itemIds) add(pieces, id, r.liked, weight);
    const pair = colourPair(r.itemIds.map((id) => byId.get(id)).filter((i): i is ClothingItem => !!i));
    if (pair) add(pairs, pair, r.liked, weight);
  }
  return { pieces, pairs };
}

/** What each of [outfits] is worth: its score plus taste. Those turned down come out far below all others. */
export function tasteRanker(outfits: Outfit[], items: ClothingItem[], ratings: Rating[], occasion: Formality | null): (o: Outfit) => number {
  const { pieces, pairs } = votes(items, ratings, occasion);
  const exact = new Map(ratings.map((r) => [keyOf(r.itemIds), r.liked]));
  const bestWeather = Math.max(...outfits.map((o) => o.score.weatherFit ?? 0));
  return (o) => {
    const liked = exact.get(outfitKey(o));
    if (liked === false) return o.score.total - 1000;
    const pair = colourPair(o.items);
    let points = o.items.reduce((sum, i) => sum + PIECE_POINTS[itemSlot(i)] * lean(pieces.get(i.id)), 0) + (pair ? PAIR_POINTS * lean(pairs.get(pair)) : 0);
    points = Math.min(MOST_POINTS, Math.max(-MOST_POINTS, points)) + (liked ? SAME_OUTFIT_POINTS : 0);
    if (points > 0 && o.score.weatherFit != null && o.score.weatherFit < bestWeather - WEATHER_MARGIN) points = 0;
    return o.score.total + points;
  };
}

/** The outfits in the order of score plus taste; those turned down come last. Scores stay as they are. */
export function byTaste(outfits: Outfit[], items: ClothingItem[], ratings: Rating[], occasion: Formality | null, penalty: (o: Outfit) => number = () => 0): Outfit[] {
  const rank = tasteRanker(outfits, items, ratings, occasion);
  return outfits.map((o, i) => ({ o, i, k: rank(o) - penalty(o) })).sort((a, b) => b.k - a.k || a.i - b.i).map((x) => x.o);
}

const CLEAR_LEAN = 0.4;
const MOST_NAMED = 4;

/** What the thumbs say in words: colour pairs and pieces that clearly do well or badly. */
export function learned(items: ClothingItem[], ratings: Rating[]): { more: string[]; less: string[] } {
  const { pieces, pairs } = votes(items, ratings, null);
  const all: [string, number][] = [...pairs].map(([name, v]) => [name, lean(v)]);
  for (const i of items) {
    const v = pieces.get(i.id);
    const c = dominantColor(i);
    if (v) all.push([i.name?.trim() ? displayName(i) : `${c == null ? '' : nameOf(c) + ' '}${shortName(kindOf(i))}`, lean(v)]);
  }
  const pick = (sign: 1 | -1) => [...new Set(all.filter(([, l]) => l * sign >= CLEAR_LEAN).sort((a, b) => (b[1] - a[1]) * sign).map(([name]) => name))].slice(0, MOST_NAMED);
  return { more: pick(1), less: pick(-1) };
}

/** Up to [count] outfits to rate, none of winter and summer clothes together: the best one, then always the one that shares least with those already chosen. */
export function tasteRound(pool: Outfit[], ratings: Rating[], count: number): Outfit[] {
  const done = new Set(ratings.map((r) => keyOf(r.itemIds)));
  const seen = new Map<number, number>();
  let left = [...new Map(pool.map((o) => [idsKey(o.items), o])).values()].filter((o) => !done.has(outfitKey(o)) && !clash(o.items));
  const out: Outfit[] = [];
  while (out.length < count && left.length) {
    const cost = (o: Outfit) => o.items.reduce((sum, i) => sum + PIECE_POINTS[itemSlot(i)] * (seen.get(i.id) ?? 0), 0);
    const next = left.reduce((best, o) => (cost(o) < cost(best) || (cost(o) === cost(best) && o.score.total > best.score.total) ? o : best));
    for (const i of next.items) seen.set(i.id, (seen.get(i.id) ?? 0) + 1);
    out.push(next);
    left = left.filter((o) => o !== next);
  }
  return out;
}
