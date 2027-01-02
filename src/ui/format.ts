// Port of ui/outfit/OutfitFormat.kt and small wording helpers.
import { nameOf } from '../engine/analyzer';
import {
  CATEGORY, SLOT_NAME, capFirst, fromCelsius, itemSlot, itemColor, missingSlots, categoryOf, newItem, kindName, kindOf, kindsForSlot, shortName, specialOf, UNIT_SYMBOL, wornAlone,
  type Kind, type ClothingItem, type GapPriority, type ItemColor, type Outfit, type OutfitScore, type ScoreReason, type Slot, type TemperatureUnit,
} from '../engine/model';

export const SLOT_ORDER: Slot[] = ['OUTERWEAR', 'MID_LAYER', 'TOP', 'ONE_PIECE', 'BOTTOM', 'SHOES', 'ACCESSORY'];

export const orderedItems = (o: Outfit): ClothingItem[] =>
  [...o.items].sort((a, b) => SLOT_ORDER.indexOf(itemSlot(a)) - SLOT_ORDER.indexOf(itemSlot(b)));

export const temperature = (c: number, unit: TemperatureUnit) => `${Math.round(fromCelsius(unit, c))}${UNIT_SYMBOL[unit]}`;

export function freshness(fetchedAt: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - fetchedAt) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / (24 * 60))} days ago`;
}

export type ScoreTier = 'GREAT' | 'GOOD' | 'FAIR' | 'WEAK';
export function scoreTier(total: number): ScoreTier {
  if (total >= 90) return 'GREAT';
  if (total >= 80) return 'GOOD';
  if (total >= 65) return 'FAIR';
  return 'WEAK';
}
const TIER_LABEL: Record<ScoreTier, string> = { GREAT: 'Great match', GOOD: 'Good match', FAIR: 'Fair match', WEAK: 'Weak match' };
export const scoreLabel = (total: number) => TIER_LABEL[scoreTier(total)];

export function components(s: OutfitScore): [string, number][] {
  const out: [string, number][] = [];
  if (s.colorHarmony != null) out.push(['Colour harmony', s.colorHarmony]);
  if (s.skinToneFit != null) out.push(['Skin tone', s.skinToneFit]);
  if (s.favoriteColorFit != null) out.push(['Favourite colours', s.favoriteColorFit]);
  if (s.weatherFit != null) out.push(['Weather', s.weatherFit]);
  if (s.formalityCoherence != null) out.push(['Formality', s.formalityCoherence]);
  return out;
}

export const isUnscored = (s: OutfitScore) => s.total === 0 && s.reasons.length === 0 && components(s).length === 0;

export function palette(o: Outfit): ItemColor[] {
  const withColors = o.items.filter((i) => i.colors.length > 0);
  if (withColors.length === 0) return [];
  const share = 1 / withColors.length;
  return withColors
    .flatMap((i) => {
      const sum = i.colors.reduce((a, c) => a + c.proportion, 0) || 1;
      return i.colors.map((c) => itemColor(c.argb, (c.proportion / sum) * share));
    })
    .filter((c) => c.proportion > 0);
}

export function missingText(o: Outfit): string | null {
  const missing = missingSlots(o);
  if (missing.length === 0) return null;
  const names = SLOT_ORDER.filter((s) => missing.includes(s)).map((s) => SLOT_NAME[s].toLowerCase());
  return 'Missing ' + (names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]);
}

/** What to add for a first full outfit, given what there is; null if nothing is missing. */
export function stillNeeded(items: ClothingItem[]): string | null {
  const has = (s: Slot) => items.some((i) => itemSlot(i) === s);
  const [top, bottom, shoes, dress] = [has('TOP') || items.some(wornAlone), has('BOTTOM'), has('SHOES'), has('ONE_PIECE')];
  const body = dress || (top && bottom);
  if (body) return shoes ? null : 'Add shoes.';
  if (!top && !bottom) return shoes ? 'Add a top and a bottom, or a dress.' : 'Add a top and a bottom (or a dress) plus shoes.';
  const part = top ? 'a bottom' : 'a top';
  if (!shoes) return `Add ${part} and shoes.`;
  return `Add ${part}, for example ${top ? 'jeans or a skirt' : 'a T-shirt or a jumper'}.`;
}

/** Why a piece of this [kind] would make no good outfit with [items]. */
export function whyNone(items: ClothingItem[], kind: Kind): string {
  const piece = newItem({ category: categoryOf(kind) });
  const part = itemSlot(piece) === 'TOP' || itemSlot(piece) === 'BOTTOM'; // not worn with a dress
  const needed = stillNeeded([piece, ...items.filter((i) => !part || itemSlot(i) !== 'ONE_PIECE')]);
  return needed ? `It makes no full outfit yet. ${needed}` : 'Nothing you own goes well enough with it. Another colour or kind may do better.';
}

export const priorityLabel = (p: GapPriority) => (p === 'HIGH' ? 'High priority' : p === 'MEDIUM' ? 'Medium priority' : 'Nice to have');
export const pieceCount = (o: Outfit) => (o.items.length === 1 ? '1 piece' : `${o.items.length} pieces`);

export function warmthLabel(w: number): string {
  return w === 1 ? 'very light' : w === 2 ? 'light' : w === 3 ? 'medium' : w === 4 ? 'warm' : 'very warm';
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Whether every word of [query] appears in the item's name, note, category, slot or colour names. */
export function matchesSearch(i: ClothingItem, query: string): boolean {
  const text = plain([i.name ?? '', i.note ?? '', kindName(kindOf(i)), specialOf(i) && itemSlot(i) !== 'ACCESSORY' ? CATEGORY[i.category].displayName : '', SLOT_NAME[itemSlot(i)], ...i.colors.map((c) => nameOf(c.argb))].join(' '));
  return plain(query).split(/\s+/).every((w) => text.includes(w));
}

/** Black or white text, whichever stands out more on [argb] (WCAG contrast). */
export function onColor(argb: number): string {
  const [r, g, b] = [16, 8, 0].map((s) => {
    const c = ((argb >>> s) & 0xff) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff';
}

export const cssColor = (argb: number) => '#' + (argb & 0xffffff).toString(16).padStart(6, '0');

/** Rainbow order for chromatic colours, then neutrals light to dark, then no colour (WardrobeViewModel.colorSortKey). */
export function colorSortKey(argb: number | null): number {
  if (argb == null) return 10000;
  const r = ((argb >>> 16) & 0xff) / 255;
  const g = ((argb >>> 8) & 0xff) / 255;
  const b = (argb & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const lightness = (max + min) / 2;
  if (chroma < 0.12) return 1000 + (1 - lightness) * 100;
  const alpha = r - 0.5 * g - 0.5 * b;
  const beta = (Math.sqrt(3) / 2) * (g - b);
  let hue = Math.atan2(beta, alpha) * 57.29577951308232;
  if (hue < 0) hue += 360;
  if (hue >= 345) hue -= 360;
  return hue;
}

/** The kinds to choose from. What is worn as a top just as often is offered there too, though it can go over one. */
export const kindsIn = (slot: Slot): Kind[] => [...kindsForSlot(slot), ...(slot === 'TOP' ? (['SWEATER', 'HOODIE'] as const) : [])];

/** What a piece is called on the screen: its name, or "Navy jumper" rather than "Jumper / pullover / sweater". */
export const titleOf = (i: ClothingItem): string => i.name?.trim() || capFirst([i.colors.length ? nameOf(i.colors[0].argb) : '', shortName(kindOf(i))].join(' ').trim());

/** The kind alone, for small labels: "Shirt" rather than "Shirt (button-up)". */
export const kindLabel = (c: Kind): string => capFirst(shortName(c));

/** The reasons without those that only repeat something: the colours the "all-neutral palette" has just named, and what is missing. */
export function plainReasons(all: ScoreReason[]): ScoreReason[] {
  const reasons = all.filter((r) => !/^Needs .* to be wearable$/.test(r.text)); // the screens say what is missing above them
  return reasons.some((r) => r.text.startsWith('An all-neutral palette of ')) ? reasons.filter((r) => !r.text.startsWith('Keeps to a simple palette of ')) : reasons;
}
