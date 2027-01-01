// "What if I had a navy blazer?": how many good outfits one more piece would make with the clothes already owned.
// Uses the engine's own scores over four kinds of day; web only, not part of the Android port.
import { clash } from './clash';
import { isSpecial, itemSlot, newItem, SPECIAL, usualFormality, wornAlone, type ClothingItem, type Kind, type Slot, type UserProfile, type WeatherSnapshot } from './model';
import { OutfitScorer } from './scorer';

/** "Good match" and better. */
export const GOOD_FROM = 80;
/** Pieces considered per slot; with more than that, the count is a lower limit. */
export const MOST_PER_SLOT = 14;
const MOST_LAYERS = 8;
const DAYS_C = [2, 10, 18, 27];
const PARTNERS = 4;

export interface WhatIf {
  /** Good outfits that include the new piece, each counted once however many days it suits. */
  added: number;
  /** Too many clothes to try everything: there are at least [added]. */
  atLeast: boolean;
  /** Their average score, each on the day it suits best; 0 without any. */
  average: number;
  /** Own pieces that appear in most of them. */
  goesWith: number[];
}

/** More outfits first; between equals, the better looking ones. */
export const compareWhatIf = (a: WhatIf, b: WhatIf) => b.added - a.added || b.average - a.average;

const day = (t: number): WeatherSnapshot => ({
  temperatureC: t, feelsLikeC: t, precipitationProbability: 0, isRaining: false, windKph: 8, condition: 'CLOUDY',
  locationName: null, fetchedAt: 0, isManualOverride: true, dailyMinC: null, dailyMaxC: null,
});

export function whatIf(wardrobe: ClothingItem[], profile: UserProfile, kind: Kind, argb: number): WhatIf {
  const usual = isSpecial(kind) ? { kind, category: SPECIAL[kind].category, warmth: SPECIAL[kind].warmth, formality: SPECIAL[kind].formality } : { category: kind, formality: usualFormality(kind) };
  const piece: ClothingItem = { ...newItem({ ...usual, id: -1, colors: [{ argb, proportion: 1 }] }), ...usual };
  const slot = itemSlot(piece);
  let atLeast = false;
  const own = (s: Slot, most = MOST_PER_SLOT): ClothingItem[] => {
    if (s === slot) return [piece];
    const all = wardrobe.filter((i) => itemSlot(i) === s && i.colors.length > 0);
    if (all.length > most) atLeast = true;
    // Favourites first, then the newest: what one is most likely to wear with it.
    return [...all].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.createdAt - a.createdAt || b.id - a.id).slice(0, most);
  };
  const bodies: ClothingItem[][] = [];
  if (slot !== 'ONE_PIECE') for (const t of own('TOP')) for (const b of own('BOTTOM')) bodies.push([t, b]);
  if (slot !== 'ONE_PIECE' && slot !== 'TOP') for (const k of own('MID_LAYER', MOST_LAYERS).filter(wornAlone)) for (const b of own('BOTTOM')) bodies.push([k, b]);
  if (slot !== 'TOP' && slot !== 'BOTTOM') for (const o of own('ONE_PIECE')) bodies.push([o]);
  const over: ClothingItem[][] = slot === 'MID_LAYER' || slot === 'OUTERWEAR' ? [[piece]] : [[], ...[...own('MID_LAYER', MOST_LAYERS), ...own('OUTERWEAR', MOST_LAYERS)].map((i) => [i])];
  const scorers = DAYS_C.map((t) => new OutfitScorer({ profile, weather: day(t), targetFormality: null }));
  const uses = new Map<number, number>();
  let added = 0;
  let sum = 0;
  for (const body of bodies) {
    // A jumper that is the top takes no other, only a coat.
    const jumper = body.find(wornAlone);
    const layers = !jumper ? over : jumper === piece ? [[]] : over.filter(([l]) => !l || itemSlot(l) === 'OUTERWEAR');
    for (const shoes of own('SHOES')) {
      for (const layer of layers) {
        const items = [...body, ...layer, shoes];
        const best = Math.max(...scorers.map((s) => s.evaluate(items).total - clash(items, s.context.weather)));
        if (best < GOOD_FROM) continue;
        added++;
        sum += best;
        for (const i of items) if (i !== piece) uses.set(i.id, (uses.get(i.id) ?? 0) + 1);
      }
    }
  }
  const goesWith = [...uses].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, PARTNERS).map(([id]) => id);
  return { added, atLeast, average: added ? sum / added : 0, goesWith };
}
