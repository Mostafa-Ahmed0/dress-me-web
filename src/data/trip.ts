// The planned trip, kept until it is over: packing takes an evening, and the outfits are for the days there. It goes to the
// account with the profile; the newest change of the trip wins, whatever else was changed in the profile.
import { CONDITIONS, FORMALITIES, makeOutfit, UNSCORED, type ClothingItem, type Formality, type GeoLocation, type Outfit, type OutfitScore, type WeatherSnapshot } from '../engine/model';
import { packingOf, type PackingStyle, type TripPlan } from '../engine/trip';
import { weatherTurned } from '../ui/week';
import { loadProfile, readJsonValue, saveProfile, TRIP_KEY, writeJsonValue } from './db';

export interface StoredTrip {
  place: GeoLocation;
  style: PackingStyle;
  occasion: Formality | null;
  days: { date: string; weather: WeatherSnapshot; itemIds: number[]; score: OutfitScore;
    /** How well it fitted the forecast when it was chosen. */
    fit?: number | null }[];
  /** Ticked off on the packing list. */
  packed: number[];
  /** The day on which the user said not to be there (yet): everything is as at home. */
  home?: string;
  /** The user chose another place for the weather since. */
  elsewhere?: boolean;
  /** When it was last changed. */
  at?: number;
}
/** What stays of one that was removed, so that other devices remove it too. */
interface Removed { at: number; until: string }
const stored = () => readJsonValue<StoredTrip | Removed>(TRIP_KEY);
const isTrip = (t: StoredTrip | Removed | null): t is StoredTrip => t != null && Array.isArray((t as StoredTrip).days) && (t as StoredTrip).days.length > 0;
const lastDay = (t: StoredTrip | Removed) => (isTrip(t) ? t.days[t.days.length - 1].date : (t as Removed).until);

export function loadTrip(today: string): StoredTrip | null {
  const t = stored();
  return isTrip(t) && lastDay(t) >= today ? t : null;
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
const keep = (t: StoredTrip | Omit<Removed, 'at'>) => {
  writeJsonValue(TRIP_KEY, { ...t, at: Math.max(Date.now(), (stored()?.at ?? 0) + 1) });
  saveProfile(loadProfile());
};
export const saveTrip = (t: StoredTrip) => keep(t);
export const dropTrip = () => {
  const t = stored();
  if (isTrip(t)) keep({ until: lastDay(t) });
};

export const storedDays = (plan: TripPlan): StoredTrip['days'] =>
  plan.days.map((d) => ({ date: d.date, weather: d.weather, itemIds: d.outfit?.items.map((i) => i.id) ?? [], score: d.outfit?.score ?? UNSCORED, fit: d.outfit?.score.weatherFit }));

/** The trip with other clothes on one day. What is no longer needed is no longer ticked off. */
export function changeDay(t: StoredTrip, date: string, o: Outfit): StoredTrip {
  const days = t.days.map((d) => (d.date === date ? { ...d, itemIds: o.items.map((i) => i.id), score: o.score, fit: o.score.weatherFit } : d));
  return { ...t, days, packed: t.packed.filter((id) => days.some((d) => d.itemIds.includes(id))) };
}

type Fresh = Pick<StoredTrip['days'][number], 'date' | 'weather' | 'itemIds' | 'score'>;
const differs = (a: WeatherSnapshot, b: WeatherSnapshot) =>
  a.condition !== b.condition || Math.abs(a.precipitationProbability - b.precipitationProbability) >= 15
  || ([[a.temperatureC, b.temperatureC], [a.dailyMinC, b.dailyMinC], [a.dailyMaxC, b.dailyMaxC]] as const).some(([x, y]) => Math.abs((x ?? 0) - (y ?? 0)) >= 1);
/** The trip with the [fresh] forecast, as the plan may be two weeks old; the same one if that says nothing new. */
export function withForecast(t: StoredTrip, fresh: Fresh[]): StoredTrip {
  const days = t.days.map((d) => {
    const f = fresh.find((x) => x.date === d.date);
    return f && differs(d.weather, f.weather) && String(f.itemIds) === String(d.itemIds) ? { ...d, weather: f.weather, score: f.score } : d;
  });
  return days.some((d, i) => d !== t.days[i]) ? { ...t, days } : t;
}
/** The days whose outfit no longer suits the forecast. */
export const turnedDays = (t: StoredTrip, today: string) => t.days.filter((d) => d.date >= today && weatherTurned(d.fit, d.score.weatherFit)).map((d) => d.date);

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

/** What the account knows of it: items by their sync ids, '' for one that is gone. */
export type TripData = Required<Pick<StoredTrip, 'at'>> & ({ until: string } | (Omit<StoredTrip, 'days' | 'packed' | 'at'> & { days: (Omit<StoredTrip['days'][number], 'itemIds'> & { items: string[] })[]; packed: string[] }));

/** The account takes 64 KB for the whole profile; two weeks of outfits with their reasons are about 20. */
const MOST = 40_000;
export function encodeTrip(uidOf: (id: number) => string | undefined): TripData | undefined {
  const t = stored();
  if (!t) return undefined;
  if (!isTrip(t)) return t.until ? { at: t.at, until: t.until } : undefined;
  const uids = (ids: number[]) => ids.map((id) => uidOf(id) ?? '');
  const d = { ...t, at: t.at ?? 0, packed: uids(t.packed).filter(Boolean), days: t.days.map(({ itemIds, ...day }) => ({ ...day, items: uids(itemIds) })) };
  return JSON.stringify(d).length <= MOST ? d : undefined;
}

const isDate = (d: unknown) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d);
const isNumber = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
function decodeTrip(d: TripData, idOf: (uid: string) => number | undefined): StoredTrip | Removed | null {
  if (!d || !isNumber(d.at)) return null;
  if ('until' in d) return isDate(d.until) ? { at: d.at, until: d.until } : null;
  const { place: p, days, packed } = d;
  if (typeof p?.name !== 'string' || !isNumber(p.latitude) || !isNumber(p.longitude) || !Array.isArray(days) || !days.length || !Array.isArray(packed)) return null;
  if (!days.every((x) => isDate(x?.date) && Array.isArray(x.items) && isNumber(x.weather?.temperatureC) && CONDITIONS.includes(x.weather.condition) && isNumber(x.score?.total) && Array.isArray(x.score.reasons))) return null;
  return {
    at: d.at, place: p, style: d.style === 'FRESH' ? 'FRESH' : 'LIGHT', occasion: FORMALITIES.includes(d.occasion as Formality) ? d.occasion : null,
    packed: packed.map(idOf).filter((id) => id != null),
    days: days.map(({ items, ...day }) => ({ ...day, itemIds: items.map((uid) => idOf(uid) ?? -1) })), // a piece that is not here is missed
    ...(isDate(d.home) ? { home: d.home } : {}), ...(d.elsewhere ? { elsewhere: true } : {}),
  };
}

/** Takes over what another device knows, if that is newer. Says whose is the newer one. */
export function applyTrip(d: TripData | undefined, idOf: (uid: string) => number | undefined): 'theirs' | 'ours' | 'same' {
  const mine = stored();
  const t = d ? decodeTrip(d, idOf) : null;
  if (d && !t) return 'same'; // not understood, e.g. from a newer version: left alone, or both would send theirs for ever
  const [a, b] = [mine?.at ?? 0, t?.at ?? 0];
  if (a === b) return 'same';
  if (a > b) return encodeTrip(() => '') ? 'ours' : 'same';
  writeJsonValue(TRIP_KEY, t);
  return 'theirs';
}
