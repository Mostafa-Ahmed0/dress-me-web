// The planned trip, kept on this device until it is over: packing takes an evening, and the outfits are for the days there.
import { makeOutfit, UNSCORED, type ClothingItem, type Formality, type GeoLocation, type OutfitScore, type WeatherSnapshot } from '../engine/model';
import { packingOf, type PackingStyle, type TripPlan } from '../engine/trip';
import { readJsonValue, TRIP_KEY, writeJsonValue } from './db';

export interface StoredTrip {
  place: GeoLocation;
  style: PackingStyle;
  occasion: Formality | null;
  days: { date: string; weather: WeatherSnapshot; itemIds: number[]; score: OutfitScore }[];
  /** Ticked off on the packing list. */
  packed: number[];
  /** The day on which the user said not to be there (yet): everything is as at home. */
  home?: string;
  /** The user chose another place for the weather since. */
  elsewhere?: boolean;
}

export function loadTrip(today: string): StoredTrip | null {
  const t = readJsonValue<StoredTrip>(TRIP_KEY);
  return t && Array.isArray(t.days) && t.days.length && t.days[t.days.length - 1].date >= today ? t : null;
}
/** The trip the user is on. */
export function tripNow(today: string): StoredTrip | null {
  const t = loadTrip(today);
  return t && t.home !== today && t.days[0].date <= today ? t : null;
}
export const inBag = (t: StoredTrip, items: ClothingItem[]) => items.filter((i) => t.days.some((d) => d.itemIds.includes(i.id)));
/** Where the weather is wanted for: where the user is on a trip, or else the saved place. Without one the device says where it is. */
export const placeNow = (saved: GeoLocation | null | undefined, today: string): GeoLocation | null => {
  const t = saved ? tripNow(today) : null;
  return t && !t.elsewhere ? t.place : saved ?? null;
};
export const saveTrip = (t: StoredTrip) => writeJsonValue(TRIP_KEY, t);
export const dropTrip = () => writeJsonValue(TRIP_KEY, null);

export const storedDays = (plan: TripPlan): StoredTrip['days'] =>
  plan.days.map((d) => ({ date: d.date, weather: d.weather, itemIds: d.outfit?.items.map((i) => i.id) ?? [], score: d.outfit?.score ?? UNSCORED }));

/** With the clothes as they are now. Without one of its pieces an outfit has no score. */
export function restoreTrip(trip: StoredTrip, items: ClothingItem[]): TripPlan {
  const byId = new Map(items.map((i) => [i.id, i]));
  const days = trip.days.map(({ date, weather, itemIds, score }) => {
    const there = itemIds.map((id) => byId.get(id)).filter((i) => i != null);
    return { date, weather, outfit: there.length ? makeOutfit(there, there.length === itemIds.length ? score : UNSCORED) : null };
  });
  return { days, packing: packingOf(days.map((d) => d.outfit)) };
}
/** What is planned for [date] on the trip; undefined if one is at home then. */
export const outfitThere = (trip: StoredTrip | null, date: string, items: ClothingItem[]) => (trip && trip.home !== date ? restoreTrip(trip, items).days.find((d) => d.date === date) : undefined);
