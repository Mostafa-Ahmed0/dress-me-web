// Port of app/src/main/java/com/wardrobematch/app/model/*.kt
// Colours are packed 0xAARRGGBB numbers (unsigned). Only the RGB part is used by the maths.

export const fround = Math.fround;

export type Slot = 'TOP' | 'BOTTOM' | 'ONE_PIECE' | 'MID_LAYER' | 'OUTERWEAR' | 'SHOES' | 'ACCESSORY';
export const SLOTS: Slot[] = ['TOP', 'BOTTOM', 'ONE_PIECE', 'MID_LAYER', 'OUTERWEAR', 'SHOES', 'ACCESSORY'];
export const SLOT_NAME: Record<Slot, string> = {
  TOP: 'Top',
  BOTTOM: 'Bottom',
  ONE_PIECE: 'Dress / jumpsuit',
  MID_LAYER: 'Mid layer',
  OUTERWEAR: 'Outerwear',
  SHOES: 'Shoes',
  ACCESSORY: 'Accessory',
};
export const slotOrdinal = (s: Slot) => SLOTS.indexOf(s);

export type Formality = 'CASUAL' | 'SMART_CASUAL' | 'FORMAL';
export const FORMALITIES: Formality[] = ['CASUAL', 'SMART_CASUAL', 'FORMAL'];
export const FORMALITY_NAME: Record<Formality, string> = { CASUAL: 'Casual', SMART_CASUAL: 'Smart casual', FORMAL: 'Formal' };
export const formalityLevel = (f: Formality) => FORMALITIES.indexOf(f);

export type Pattern = 'SOLID' | 'STRIPED' | 'CHECKED' | 'PRINTED' | 'OTHER';
export const PATTERNS: Pattern[] = ['SOLID', 'STRIPED', 'CHECKED', 'PRINTED', 'OTHER'];
export const PATTERN_NAME: Record<Pattern, string> = {
  SOLID: 'Solid',
  STRIPED: 'Striped',
  CHECKED: 'Checked / plaid',
  PRINTED: 'Printed / floral',
  OTHER: 'Other',
};
export const isBusy = (p: Pattern) => p !== 'SOLID';

export type Season = 'SPRING' | 'SUMMER' | 'AUTUMN' | 'WINTER';
export const SEASONS: Season[] = ['SPRING', 'SUMMER', 'AUTUMN', 'WINTER'];
export const SEASON_NAME: Record<Season, string> = { SPRING: 'Spring', SUMMER: 'Summer', AUTUMN: 'Autumn', WINTER: 'Winter' };

export interface CategoryInfo {
  id: Category;
  displayName: string;
  slot: Slot;
  defaultWarmth: number;
  defaultFormality: Formality;
  defaultWaterResistant: boolean;
}

const CATS = [
  ['T_SHIRT', 'T-shirt', 'TOP', 1, 'CASUAL'],
  ['TANK_TOP', 'Tank top / camisole', 'TOP', 1, 'CASUAL'],
  ['POLO', 'Polo shirt', 'TOP', 1, 'SMART_CASUAL'],
  ['SHIRT', 'Shirt (button-up)', 'TOP', 2, 'SMART_CASUAL'],
  ['BLOUSE', 'Blouse', 'TOP', 2, 'SMART_CASUAL'],
  ['LONG_SLEEVE_TOP', 'Long-sleeve top', 'TOP', 2, 'CASUAL'],
  ['JEANS', 'Jeans', 'BOTTOM', 3, 'CASUAL'],
  ['TROUSERS', 'Trousers', 'BOTTOM', 3, 'FORMAL'],
  ['CHINOS', 'Chinos', 'BOTTOM', 2, 'SMART_CASUAL'],
  ['SHORTS', 'Shorts', 'BOTTOM', 1, 'CASUAL'],
  ['SKIRT', 'Skirt', 'BOTTOM', 2, 'SMART_CASUAL'],
  ['LEGGINGS', 'Leggings', 'BOTTOM', 2, 'CASUAL'],
  ['DRESS', 'Dress', 'ONE_PIECE', 2, 'SMART_CASUAL'],
  ['JUMPSUIT', 'Jumpsuit', 'ONE_PIECE', 2, 'SMART_CASUAL'],
  ['SWEATER', 'Jumper / pullover / sweater', 'MID_LAYER', 4, 'SMART_CASUAL'],
  ['CARDIGAN', 'Cardigan', 'MID_LAYER', 3, 'SMART_CASUAL'],
  ['HOODIE', 'Hoodie / sweatshirt', 'MID_LAYER', 3, 'CASUAL'],
  ['BLAZER', 'Blazer', 'MID_LAYER', 2, 'FORMAL'],
  ['COAT', 'Coat (wool, trench…)', 'OUTERWEAR', 5, 'SMART_CASUAL'],
  ['PUFFER', 'Puffer / down jacket', 'OUTERWEAR', 5, 'CASUAL', true],
  ['LIGHT_JACKET', 'Light jacket (denim, bomber…)', 'OUTERWEAR', 2, 'CASUAL'],
  ['LEATHER_JACKET', 'Leather jacket', 'OUTERWEAR', 3, 'SMART_CASUAL'],
  ['RAINCOAT', 'Raincoat / shell', 'OUTERWEAR', 2, 'CASUAL', true],
  ['SNEAKERS', 'Sneakers / trainers', 'SHOES', 2, 'CASUAL'],
  ['BOOTS', 'Boots', 'SHOES', 4, 'SMART_CASUAL', true],
  ['DRESS_SHOES', 'Dress shoes', 'SHOES', 2, 'FORMAL'],
  ['LOAFERS', 'Loafers / flats', 'SHOES', 2, 'SMART_CASUAL'],
  ['SANDALS', 'Sandals', 'SHOES', 1, 'CASUAL'],
  ['HEELS', 'Heels', 'SHOES', 1, 'FORMAL'],
  ['SCARF', 'Scarf', 'ACCESSORY', 3, 'SMART_CASUAL'],
  ['HAT', 'Hat / cap', 'ACCESSORY', 1, 'CASUAL'],
  ['BEANIE', 'Beanie', 'ACCESSORY', 3, 'CASUAL'],
  ['GLOVES', 'Gloves', 'ACCESSORY', 3, 'SMART_CASUAL'],
  ['BAG', 'Bag', 'ACCESSORY', 1, 'SMART_CASUAL'],
  ['BELT', 'Belt', 'ACCESSORY', 1, 'SMART_CASUAL'],
] as const;

export type Category = (typeof CATS)[number][0];
export const CATEGORIES: Category[] = CATS.map((c) => c[0]);
export const CATEGORY: Record<Category, CategoryInfo> = Object.fromEntries(
  CATS.map((c) => [
    c[0],
    {
      id: c[0],
      displayName: c[1],
      slot: c[2] as Slot,
      defaultWarmth: c[3],
      defaultFormality: c[4] as Formality,
      defaultWaterResistant: (c as readonly unknown[])[5] === true,
    },
  ]),
) as Record<Category, CategoryInfo>;

export const categoryOrdinal = (c: Category) => CATEGORIES.indexOf(c);
export const slotOf = (c: Category): Slot => CATEGORY[c].slot;
export const categoriesForSlot = (s: Slot): Category[] => CATEGORIES.filter((c) => CATEGORY[c].slot === s);

/** Kinds that the engine (and Android) does not tell apart from a category, each with a warmth and dressiness of its own. Web only. */
const SPECIALS = [
  ['JOGGERS', 'Joggers / tracksuit bottoms', 'TROUSERS', 3, 'CASUAL'],
  ['CROPPED_TROUSERS', 'Cropped trousers / capris', 'TROUSERS', 1, 'SMART_CASUAL'],
  ['DUNGAREES', 'Dungarees / overalls', 'JEANS', 2, 'CASUAL'],
  ['WAISTCOAT', 'Waistcoat / vest', 'CARDIGAN', 1, 'FORMAL'],
  ['FLEECE', 'Fleece', 'CARDIGAN', 4, 'CASUAL'],
  ['GILET', 'Gilet / body warmer', 'LIGHT_JACKET', 2, 'CASUAL'],
  ['TIE', 'Tie / bow tie', 'BELT', 1, 'FORMAL'],
  ['SUNGLASSES', 'Sunglasses', 'BELT', 1, 'CASUAL'],
  ['JEWELLERY', 'Jewellery', 'BELT', 1, 'SMART_CASUAL'],
  ['WATCH', 'Watch', 'BELT', 1, 'SMART_CASUAL'],
] as const;
export type Special = (typeof SPECIALS)[number][0];
/** What the user chooses from: a category, or something more exact within one. */
export type Kind = Category | Special;
export const SPECIAL = Object.fromEntries(SPECIALS.map(([id, displayName, category, warmth, formality]) => [id, { id, displayName, category, warmth, formality }])) as Record<Special, { id: Special; displayName: string; category: Category; warmth: number; formality: Formality }>;
export const isSpecial = (k: unknown): k is Special => typeof k === 'string' && Object.hasOwn(SPECIAL, k);
export const categoryOf = (k: Kind): Category => (isSpecial(k) ? SPECIAL[k].category : k);
/** The special kind of a piece, or '' if it is plainly of its category. (An older device may have changed the category alone.) */
export const specialOf = (i: { category: Category | null; kind?: unknown }): Special | '' => (isSpecial(i.kind) && SPECIAL[i.kind].category === i.category ? i.kind : '');
export const kindOf = (i: { category: Category; kind?: unknown }): Kind => specialOf(i) || i.category;
export const kindName = (k: Kind): string => (isSpecial(k) ? SPECIAL[k] : CATEGORY[k]).displayName;
/** The kinds of a part of the body, the special ones behind their category. */
export const kindsForSlot = (s: Slot): Kind[] => categoriesForSlot(s).flatMap((c): Kind[] => [c, ...SPECIALS.filter((k) => k[2] === c).map((k) => k[0])]);

/** "coat", "jumper", "puffer", "t-shirt". */
export function shortName(c: Kind): string {
  let n = kindName(c);
  const i = n.indexOf(' (');
  if (i >= 0) n = n.substring(0, i);
  const j = n.indexOf(' /');
  if (j >= 0) n = n.substring(0, j);
  return n.toLowerCase();
}

/** How dressy a piece is until one says otherwise. On Android trousers are those of a suit; here any that are not jeans or chinos. */
export const usualFormality = (c: Category): Formality => (c === 'TROUSERS' ? 'SMART_CASUAL' : CATEGORY[c].defaultFormality);

export interface ItemColor {
  argb: number;
  /** Stored as a 32-bit float value (Kotlin Float). */
  proportion: number;
}

export function itemColor(argb: number, proportion: number): ItemColor {
  const p = Number.isNaN(proportion) ? 0 : Math.min(1, Math.max(0, proportion));
  return { argb: argb >>> 0, proportion: fround(p) };
}

export const MAX_PRICE = 1_000_000;
export const MAX_NOTE = 500;

export interface ClothingItem {
  id: number;
  /** Key of the photo Blob in IndexedDB (web); "" for hypothetical items. */
  imageId: string;
  name: string | null;
  category: Category;
  /** A more exact kind than the category. '': none (any more). Missing: as with [stored]. */
  kind?: Special | '';
  colors: ItemColor[];
  warmth: number;
  formality: Formality;
  pattern: Pattern;
  waterResistant: boolean;
  seasons: Season[];
  favorite: boolean;
  createdAt: number;
  /** When the photo was changed after the item was added (epoch ms). */
  photoAt?: number;
  /** When its shop-style picture was made, or the user touched its picture up. 0: has none. -1: the user went back to the own photo, so none is made by itself. */
  shopAt?: number;
  /** In the wash (or lent out): not suggested until it is back. */
  away?: boolean;
  /** Put away: in storage, lent for long, outgrown. Kept with its history, but counts for nothing. Missing: never was. */
  stored?: boolean;
  /** What it cost, in whatever currency the user thinks in; 0 once it was taken out again. */
  price?: number;
  /** Whatever the user wants to remember: brand, size, where it is from. Empty once it was taken out again. */
  note?: string;
  /** On the wish list: not owned (yet), so it counts for nothing. False once it was bought. */
  wanted?: boolean;
  /** Sync id (UUID), the same on every device; set by the storage layer. */
  uid?: string;
  /** When the user last changed this record (epoch ms); set by the storage layer. */
  modifiedAt?: number;
}

export function newItem(p: Partial<ClothingItem> & { category: Category }): ClothingItem {
  const info = CATEGORY[p.category];
  return {
    id: p.id ?? 0,
    imageId: p.imageId ?? '',
    name: p.name ?? null,
    category: p.category,
    colors: p.colors ?? [],
    warmth: p.warmth ?? info.defaultWarmth,
    formality: p.formality ?? info.defaultFormality,
    pattern: p.pattern ?? 'SOLID',
    waterResistant: p.waterResistant ?? info.defaultWaterResistant,
    seasons: p.seasons ?? [],
    favorite: p.favorite ?? false,
    createdAt: p.createdAt ?? 0,
  };
}

/** What can be worn right now. */
export const wearable = (items: ClothingItem[]): ClothingItem[] => items.filter((i) => !i.away);

export const itemSlot = (i: ClothingItem): Slot => CATEGORY[i.category].slot;
export const dominantColor = (i: ClothingItem): number | null => (i.colors.length ? i.colors[0].argb : null);
export const displayName = (i: ClothingItem): string =>
  i.name && i.name.trim() !== '' ? i.name : kindName(kindOf(i));

export type Undertone = 'WARM' | 'COOL' | 'NEUTRAL';
export const UNDERTONES: Undertone[] = ['WARM', 'COOL', 'NEUTRAL'];
export const UNDERTONE_NAME: Record<Undertone, string> = { WARM: 'Warm', COOL: 'Cool', NEUTRAL: 'Neutral' };

export type TemperatureUnit = 'CELSIUS' | 'FAHRENHEIT';
export const UNIT_SYMBOL: Record<TemperatureUnit, string> = { CELSIUS: '°C', FAHRENHEIT: '°F' };
export const fromCelsius = (u: TemperatureUnit, c: number) => (u === 'CELSIUS' ? c : (c * 9.0) / 5.0 + 32.0);
export const toCelsius = (u: TemperatureUnit, v: number) => (u === 'CELSIUS' ? v : ((v - 32.0) * 5.0) / 9.0);

export interface GeoLocation {
  name: string;
  latitude: number;
  longitude: number;
  region?: string | null;
  country?: string | null;
}
export const geoLabel = (g: GeoLocation) => [g.name, g.region, g.country].filter((x) => x != null && x !== '').join(', ');

export interface UserProfile {
  skinTone: number | null;
  undertone: Undertone | null;
  favoriteColors: number[];
  avoidColors: number[];
  temperatureUnit: TemperatureUnit;
  location: GeoLocation | null;
  onboardingComplete: boolean;
}

export const emptyProfile = (): UserProfile => ({
  skinTone: null,
  undertone: null,
  favoriteColors: [],
  avoidColors: [],
  temperatureUnit: 'CELSIUS',
  location: null,
  onboardingComplete: false,
});

export type WeatherCondition = 'CLEAR' | 'PARTLY_CLOUDY' | 'CLOUDY' | 'FOG' | 'DRIZZLE' | 'RAIN' | 'SNOW' | 'THUNDERSTORM';
export const CONDITIONS: WeatherCondition[] = ['CLEAR', 'PARTLY_CLOUDY', 'CLOUDY', 'FOG', 'DRIZZLE', 'RAIN', 'SNOW', 'THUNDERSTORM'];
export const CONDITION_NAME: Record<WeatherCondition, string> = {
  CLEAR: 'Clear',
  PARTLY_CLOUDY: 'Partly cloudy',
  CLOUDY: 'Cloudy',
  FOG: 'Fog',
  DRIZZLE: 'Drizzle',
  RAIN: 'Rain',
  SNOW: 'Snow',
  THUNDERSTORM: 'Thunderstorm',
};
export const isWet = (c: WeatherCondition) => c === 'DRIZZLE' || c === 'RAIN' || c === 'SNOW' || c === 'THUNDERSTORM';

export interface WeatherSnapshot {
  temperatureC: number;
  feelsLikeC: number;
  precipitationProbability: number;
  isRaining: boolean;
  windKph: number;
  condition: WeatherCondition;
  locationName: string | null;
  fetchedAt: number;
  isManualOverride: boolean;
  dailyMinC: number | null;
  dailyMaxC: number | null;
}
export const expectWet = (w: WeatherSnapshot) => w.isRaining || isWet(w.condition) || w.precipitationProbability >= 50;

export type ReasonImpact = 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
export interface ScoreReason {
  text: string;
  impact: ReasonImpact;
}

export interface OutfitScore {
  total: number;
  colorHarmony: number | null;
  skinToneFit: number | null;
  favoriteColorFit: number | null;
  weatherFit: number | null;
  formalityCoherence: number | null;
  reasons: ScoreReason[];
}
export const UNSCORED: OutfitScore = {
  total: 0,
  colorHarmony: null,
  skinToneFit: null,
  favoriteColorFit: null,
  weatherFit: null,
  formalityCoherence: null,
  reasons: [],
};

export interface Outfit {
  items: ClothingItem[];
  score: OutfitScore;
  anchorItemId: number | null;
}

/** What the app suggests has one piece of each kind; what the user wore or saved may have two, such as jeans and then shorts. */
export function makeOutfit(items: ClothingItem[], score: OutfitScore = UNSCORED, anchorItemId: number | null = null): Outfit {
  return { items, score, anchorItemId };
}

export const idsKey = (items: ClothingItem[]) =>
  items
    .map((i) => i.id)
    .sort((a, b) => a - b)
    .join('-');
export const outfitKey = (o: Outfit) => idsKey(o.items);

/** Worn with nothing of note beneath it, by most people. (Web only; on Android it needs a top under it.) */
const WORN_ALONE: Category[] = ['SWEATER', 'HOODIE'];
export const wornAlone = (i: ClothingItem) => WORN_ALONE.includes(i.category);
/** What is worn next to the skin on the upper body: a top, a dress, or a jumper without one. */
export const isTopOf = (i: ClothingItem, outfit: ClothingItem[]) =>
  itemSlot(i) === 'TOP' || itemSlot(i) === 'ONE_PIECE' || (wornAlone(i) && !outfit.some((o) => itemSlot(o) === 'TOP' || itemSlot(o) === 'ONE_PIECE'));

export function missingSlots(o: Outfit): Slot[] {
  const present = new Set(o.items.map(itemSlot));
  const missing: Slot[] = [];
  if (!present.has('ONE_PIECE')) {
    if (!present.has('TOP') && !o.items.some(wornAlone)) missing.push('TOP');
    if (!present.has('BOTTOM')) missing.push('BOTTOM');
  }
  if (!present.has('SHOES')) missing.push('SHOES');
  return missing;
}
export const isComplete = (o: Outfit) => missingSlots(o).length === 0;

export interface SavedOutfit {
  id: number;
  name: string | null;
  itemIds: number[];
  createdAt: number;
  /** Sync id (UUID), the same on every device; set by the storage layer. */
  uid?: string;
  /** When the user last changed this record (epoch ms); set by the storage layer. */
  modifiedAt?: number;
}

/** One "I wore this" entry: the items worn on a local calendar day (YYYY-MM-DD). */
export interface WearEntry {
  id: number;
  date: string;
  itemIds: number[];
  createdAt: number;
  /** Sync id (UUID), the same on every device; set by the storage layer. */
  uid?: string;
  /** When the user last changed this record (epoch ms); set by the storage layer. */
  modifiedAt?: number;
}

/** A thumb up or down on an outfit, given while looking for an outfit for [occasion] (null: any). */
export interface Rating {
  id: number;
  itemIds: number[];
  liked: boolean;
  occasion: Formality | null;
  createdAt: number;
  /** Sync id (UUID), the same on every device; set by the storage layer. */
  uid?: string;
  /** When the user last changed this record (epoch ms); set by the storage layer. */
  modifiedAt?: number;
}

export interface NamedColor {
  argb: number;
  name: string;
}

export type GapPriority = 'HIGH' | 'MEDIUM' | 'LOW';
export const PRIORITIES: GapPriority[] = ['HIGH', 'MEDIUM', 'LOW'];

export interface GapSuggestion {
  category: Category;
  color: NamedColor;
  reason: string;
  priority: GapPriority;
  completesOutfit: Outfit | null;
}

export const capFirst = (s: string) => (s.length ? s[0].toUpperCase() + s.substring(1) : s);
export const gapTitle = (g: GapSuggestion) => `${capFirst(g.color.name)} ${shortName(g.category)}`;
export const gapKey = (g: GapSuggestion) => `${g.category}-${g.color.argb | 0}-${g.completesOutfit ? outfitKey(g.completesOutfit) : ''}`;
