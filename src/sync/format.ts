// The JSON stored in the account's `data` column, shared by the web and Android apps (see
// supabase/SYNC_FORMAT.md). Colours travel as "#RRGGBB" so that signed (Kotlin Int) and unsigned (JS)
// ARGB values agree; items are referred to by sync id (uid), never by a device's local numeric id.
import {
  MAX_NOTE, MAX_PRICE, CATEGORIES,
  CATEGORY,
  FORMALITIES,
  PATTERNS,
  SEASONS,
  UNDERTONES,
  type Category,
  type ClothingItem,
  type Formality,
  type GeoLocation,
  type Pattern,
  type Rating,
  type SavedOutfit,
  type Season,
  type TemperatureUnit,
  type Undertone,
  type UserProfile,
  type WearEntry,
  isSpecial, type Special,
} from '../engine/model';
import type { TripData } from '../data/trip';
import type { WeekData } from '../data/week';

export const FORMAT_VERSION = 1;

export interface ItemData {
  v: number;
  name: string | null;
  category: Category;
  colors: { color: string; proportion: number }[];
  warmth: number;
  formality: Formality;
  pattern: Pattern;
  waterResistant: boolean;
  seasons: Season[];
  favorite: boolean;
  createdAt: number;
  /** Only if the photo was changed later: tells devices that have the old one to fetch it again. */
  photoAt?: number;
  /** When the shop-style picture (<user_id>/<uid>.shop) was made; 0 or -1 if there is none any more. Missing as with [away]. */
  shopAt?: number;
  /** In the wash. Missing if it never was, or if Android saved the item: then devices keep what they have. */
  away?: boolean;
  /** Put away for long. Missing as with [away]. */
  stored?: boolean;
  /** Missing if there never was one, or if a device saved the item that does not know prices: then devices keep theirs. */
  price?: number;
  /** What the user wrote down about it. Missing as with [price]; '' if it was taken out. */
  note?: string;
  /** More exact than the category, such as JOGGERS. Missing as with [price]; '' if there is none any more. */
  kind?: string;
  /** On the wish list. Missing as with [away]. */
  wanted?: boolean;
}

export interface OutfitData {
  v: number;
  name: string | null;
  items: string[];
  createdAt: number;
}

export interface WearData {
  v: number;
  date: string;
  items: string[];
  createdAt: number;
}

export interface RatingData {
  v: number;
  items: string[];
  liked: boolean;
  occasion: Formality | null;
  createdAt: number;
}

export interface ProfileData {
  v: number;
  skinTone: string | null;
  undertone: Undertone | null;
  favoriteColors: string[];
  avoidColors: string[];
  temperatureUnit: TemperatureUnit;
  location: GeoLocation | null;
  onboardingComplete: boolean;
  /** What the user chose for the coming days (src/data/week.ts). Missing from devices that do not know it: then it stays as it is. */
  week?: WeekData;
  /** The planned trip (src/data/trip.ts). Has a time of its own, so that the newest one wins. */
  trip?: TripData;
}

export const toHex = (argb: number) => '#' + ((argb >>> 0) & 0xffffff).toString(16).padStart(6, '0').toUpperCase();
export function fromHex(hex: string): number {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) throw new Error(`Bad colour ${hex}`);
  return (0xff000000 | parseInt(m[1], 16)) >>> 0;
}

export const isPrice = (p: unknown): p is number => typeof p === 'number' && p >= 0 && p <= MAX_PRICE;

export function encodeItem(it: ClothingItem): ItemData {
  return {
    v: FORMAT_VERSION,
    name: it.name,
    category: it.category,
    colors: it.colors.map((c) => ({ color: toHex(c.argb), proportion: c.proportion })),
    warmth: it.warmth,
    formality: it.formality,
    pattern: it.pattern,
    waterResistant: it.waterResistant,
    seasons: it.seasons,
    favorite: it.favorite,
    createdAt: it.createdAt,
    ...(it.photoAt ? { photoAt: it.photoAt } : {}),
    ...(it.shopAt != null ? { shopAt: it.shopAt } : {}),
    ...(it.away != null ? { away: it.away } : {}),
    ...(it.stored != null ? { stored: it.stored } : {}),
    ...(it.wanted != null ? { wanted: it.wanted } : {}),
    ...(it.price != null ? { price: it.price } : {}),
    ...(it.note != null ? { note: it.note } : {}),
    ...(it.kind != null ? { kind: it.kind } : {}),
  };
}

/**
 * The item described by [d], or null if it cannot be used here (e.g. a category from a newer app). Other
 * unknown values fall back to a default, as on Android.
 */
export function decodeItem(d: ItemData, base: Pick<ClothingItem, 'id' | 'imageId' | 'uid' | 'modifiedAt'>): ClothingItem | null {
  if (!d || !CATEGORIES.includes(d.category)) return null;
  try {
    return {
      ...base,
      name: d.name ?? null,
      category: d.category,
      colors: (d.colors ?? []).map((c) => ({ argb: fromHex(c.color), proportion: Math.fround(Math.min(1, Math.max(0, c.proportion))) })),
      warmth: Math.min(5, Math.max(1, Math.round(d.warmth ?? 2))),
      formality: FORMALITIES.includes(d.formality) ? d.formality : CATEGORY[d.category].defaultFormality,
      pattern: PATTERNS.includes(d.pattern) ? d.pattern : 'SOLID',
      waterResistant: !!d.waterResistant,
      seasons: (d.seasons ?? []).filter((s) => SEASONS.includes(s)),
      favorite: !!d.favorite,
      createdAt: d.createdAt ?? Date.now(),
      ...(typeof d.photoAt === 'number' ? { photoAt: d.photoAt } : {}),
      ...(typeof d.shopAt === 'number' ? { shopAt: d.shopAt } : {}),
      ...(typeof d.away === 'boolean' ? { away: d.away } : {}),
      ...(typeof d.stored === 'boolean' ? { stored: d.stored } : {}),
      ...(typeof d.wanted === 'boolean' ? { wanted: d.wanted } : {}),
      ...(isPrice(d.price) ? { price: d.price } : {}),
      ...(typeof d.note === 'string' ? { note: d.note.slice(0, MAX_NOTE) } : {}),
      ...(d.kind === '' || isSpecial(d.kind) ? { kind: d.kind as Special | '' } : {}),
    };
  } catch {
    return null;
  }
}

export function encodeOutfit(o: SavedOutfit, uidOf: (id: number) => string | undefined): OutfitData {
  return { v: FORMAT_VERSION, name: o.name, items: o.itemIds.map(uidOf).filter((u): u is string => !!u), createdAt: o.createdAt };
}

export function decodeOutfit(d: OutfitData, idOf: (uid: string) => number | undefined, base: Pick<SavedOutfit, 'id' | 'uid' | 'modifiedAt'>): SavedOutfit | null {
  const itemIds = (d?.items ?? []).map(idOf).filter((x): x is number => x != null);
  if (!itemIds.length) return null;
  return { ...base, name: d.name ?? null, itemIds, createdAt: d.createdAt ?? Date.now() };
}

export function encodeWear(w: WearEntry, uidOf: (id: number) => string | undefined): WearData {
  return { v: FORMAT_VERSION, date: w.date, items: w.itemIds.map(uidOf).filter((u): u is string => !!u), createdAt: w.createdAt };
}

export function decodeWear(d: WearData, idOf: (uid: string) => number | undefined, base: Pick<WearEntry, 'id' | 'uid' | 'modifiedAt'>): WearEntry | null {
  const itemIds = (d?.items ?? []).map(idOf).filter((x): x is number => x != null);
  if (!itemIds.length || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return null;
  return { ...base, date: d.date, itemIds, createdAt: d.createdAt ?? Date.now() };
}

export function encodeRating(r: Rating, uidOf: (id: number) => string | undefined): RatingData {
  return { v: FORMAT_VERSION, items: r.itemIds.map(uidOf).filter((u): u is string => !!u), liked: r.liked, occasion: r.occasion, createdAt: r.createdAt };
}

/** Null unless every piece is known: a thumb is for the whole outfit. */
export function decodeRating(d: RatingData, idOf: (uid: string) => number | undefined, base: Pick<Rating, 'id' | 'uid' | 'modifiedAt'>): Rating | null {
  const itemIds = (d?.items ?? []).map(idOf);
  if (!itemIds.length || !itemIds.every((x): x is number => x != null) || typeof d.liked !== 'boolean') return null;
  return { ...base, itemIds, liked: d.liked, occasion: d.occasion && FORMALITIES.includes(d.occasion) ? d.occasion : null, createdAt: d.createdAt ?? Date.now() };
}

export function encodeProfile(p: UserProfile): ProfileData {
  return {
    v: FORMAT_VERSION,
    skinTone: p.skinTone == null ? null : toHex(p.skinTone),
    undertone: p.undertone,
    favoriteColors: p.favoriteColors.map(toHex),
    avoidColors: p.avoidColors.map(toHex),
    temperatureUnit: p.temperatureUnit,
    location: p.location,
    onboardingComplete: p.onboardingComplete,
  };
}

export function decodeProfile(d: ProfileData, current: UserProfile): UserProfile {
  try {
    return {
      ...current,
      skinTone: d.skinTone == null ? null : fromHex(d.skinTone),
      undertone: d.undertone && UNDERTONES.includes(d.undertone) ? d.undertone : null,
      favoriteColors: (d.favoriteColors ?? []).map(fromHex),
      avoidColors: (d.avoidColors ?? []).map(fromHex),
      temperatureUnit: d.temperatureUnit === 'CELSIUS' || d.temperatureUnit === 'FAHRENHEIT' ? d.temperatureUnit : current.temperatureUnit,
      location: d.location ?? null,
      onboardingComplete: !!d.onboardingComplete,
    };
  } catch {
    return current;
  }
}
