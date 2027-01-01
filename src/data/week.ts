// What is remembered of the week plan. The whole plan is kept on this device; what the user chose (outfits for a day,
// occasions of the weekdays) also goes to the account, with the profile.
import { FORMALITIES, type Formality, type WeatherSnapshot } from '../engine/model';
import { WEEK_KEY, loadProfile, readJsonValue, saveProfile, writeJsonValue } from './db';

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
/** What the account knows of it: items by their sync ids. */
export interface WeekData {
  days: Record<string, string[]>;
  occasions: Partial<Record<string, Formality>>;
}

/** The plan without what the app chose. */
export const onlyMine = (days: StoredWeek['days']): StoredWeek['days'] => Object.fromEntries(Object.entries(days).filter(([, d]) => d.mine));

export const loadWeek = (): StoredWeek => ({ days: {}, occasions: {}, ...(readJsonValue<StoredWeek>(WEEK_KEY) ?? {}) });

/** Stores the plan; days before [today] are dropped. */
export function saveWeek(w: StoredWeek, today: string) {
  const from = (days: StoredWeek['days']) => Object.fromEntries(Object.entries(days).filter(([d]) => d >= today).sort(([a], [b]) => (a < b ? -1 : 1)));
  const chosen = (x: StoredWeek) => JSON.stringify([Object.entries(onlyMine(from(x.days))).map(([d, p]) => [d, p.itemIds]), x.occasions]);
  const before = chosen(loadWeek());
  writeJsonValue(WEEK_KEY, { ...w, days: from(w.days) });
  if (chosen(w) !== before) saveProfile(loadProfile()); // it goes to the account with the profile
}

export function encodeWeek(uidOf: (id: number) => string | undefined): WeekData {
  const w = loadWeek();
  const days = Object.entries(onlyMine(w.days)).map(([d, p]) => [d, p.itemIds.map(uidOf)] as const);
  // Without one of its pieces (just deleted) it is not the outfit that was chosen.
  return { days: Object.fromEntries(days.filter(([, uids]) => uids.length && uids.every((u) => u != null))) as WeekData['days'], occasions: w.occasions };
}

/** Takes over what was chosen on another device. What the app planned here stays, unless the day or its occasion changed. */
export function applyWeek(d: WeekData, idOf: (uid: string) => number | undefined) {
  const w = loadWeek();
  const occasions = Object.fromEntries(Object.entries(d?.occasions ?? {}).filter(([day, f]) => /^[0-6]$/.test(day) && FORMALITIES.includes(f as Formality))) as StoredWeek['occasions'];
  const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
  const days = Object.fromEntries(Object.entries(w.days).filter(([date, p]) => !p.mine && w.occasions[weekday(date)] === occasions[weekday(date)]));
  for (const [date, uids] of Object.entries(d?.days ?? {})) {
    const itemIds = Array.isArray(uids) ? uids.map(idOf) : [];
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !itemIds.length || itemIds.some((id) => id == null)) continue;
    days[date] = { itemIds: itemIds as number[], skipped: [], mine: true };
  }
  writeJsonValue(WEEK_KEY, { ...w, days, occasions });
}
