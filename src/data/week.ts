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
  /** What a day is for, such as a wedding. */
  names?: Record<string, string>;
  /** The last forecast and the place it is for, for when there is no connection. */
  forecast?: { place: string; days: { date: string; weather: WeatherSnapshot }[] };
}
/** What the account knows of it: items by their sync ids. */
export interface WeekData {
  days: Record<string, string[]>;
  occasions: Partial<Record<string, Formality>>;
  /** Missing from devices that do not know it: then the names stay as they are. */
  names?: Record<string, string>;
}
export const MAX_DAY_NAME = 60;
/** As far as the plan goes that the app makes by itself. */
export const WEEK_DAYS = 7;

/** The plan without what the app chose. */
export const onlyMine = (days: StoredWeek['days']): StoredWeek['days'] => Object.fromEntries(Object.entries(days).filter(([, d]) => d.mine));

export const loadWeek = (): StoredWeek => ({ days: {}, occasions: {}, ...(readJsonValue<StoredWeek>(WEEK_KEY) ?? {}) });

/** An outfit chosen for a day, however far ahead, and what it is for. */
export function planDay(w: StoredWeek, date: string, itemIds: number[], name?: string): StoredWeek {
  const names = { ...w.names };
  if (name != null) delete names[date];
  if (name?.trim()) names[date] = name.trim().slice(0, MAX_DAY_NAME);
  return { ...w, names, days: { ...w.days, [date]: { itemIds, skipped: w.days[date]?.skipped ?? [], mine: true } } };
}
export function unplanDay(w: StoredWeek, date: string): StoredWeek {
  const without = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).filter(([d]) => d !== date));
  return { ...w, days: without(w.days), names: without(w.names ?? {}) };
}
/** A day without the outfit [key], which was turned down. With a name it stays the user's own: the name goes with that. */
export const turnDown = (w: StoredWeek, date: string, key: string): StoredWeek =>
  ({ ...w, days: { ...w.days, [date]: { itemIds: [], skipped: [...(w.days[date]?.skipped ?? []), key], ...(w.names?.[date] ? { mine: true } : {}) } } });
/** What the app found for a day. */
export const settleDay = (w: StoredWeek, date: string, itemIds: number[], fit: number | null): StoredWeek =>
  ({ ...w, days: { ...w.days, [date]: { itemIds, skipped: w.days[date]?.skipped ?? [], fit, ...(w.names?.[date] ? { mine: true } : {}) } } });
/** What the user planned a day for, '' if it has no name; null if nothing was chosen for it. */
export const takenBy = (w: StoredWeek, date: string): string | null => (w.days[date]?.mine && w.days[date].itemIds.length ? w.names?.[date] ?? '' : null);
/** The first day from [date] on without an outfit chosen by the user. */
export function firstFree(w: StoredWeek, date: string): string {
  const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  let free = date;
  while (takenBy(w, free) != null) free = next(free);
  return free;
}
export interface LaterDay { date: string; itemIds: number[]; name: string | null }
/** The days planned for after the coming week, and those before that have a name. */
export function laterDays(w: StoredWeek, today: string): LaterDay[] {
  const end = new Date(Date.parse(`${today}T00:00:00Z`) + (WEEK_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return Object.entries(onlyMine(w.days)).filter(([d, p]) => d >= today && (d > end || w.names?.[d]) && p.itemIds.length).sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, p]) => ({ date, itemIds: p.itemIds, name: w.names?.[date] ?? null }));
}

/** Stores the plan; days before [today] are dropped. */
export function saveWeek(w: StoredWeek, today: string) {
  const from = (days: StoredWeek['days']) => Object.fromEntries(Object.entries(days).filter(([d]) => d >= today).sort(([a], [b]) => (a < b ? -1 : 1)));
  const chosen = (x: StoredWeek) => JSON.stringify([Object.entries(onlyMine(from(x.days))).map(([d, p]) => [d, p.itemIds]), x.occasions, Object.entries(x.names ?? {}).filter(([d]) => d >= today).sort()]);
  const before = chosen(loadWeek());
  writeJsonValue(WEEK_KEY, { ...w, days: from(w.days), names: Object.fromEntries(Object.entries(w.names ?? {}).filter(([d]) => d >= today)) });
  if (chosen(w) !== before) saveProfile(loadProfile()); // it goes to the account with the profile
}

export function encodeWeek(uidOf: (id: number) => string | undefined): WeekData {
  const w = loadWeek();
  const days = Object.entries(onlyMine(w.days)).map(([d, p]) => [d, p.itemIds.map(uidOf)] as const);
  // Without one of its pieces (just deleted) it is not the outfit that was chosen.
  return { days: Object.fromEntries(days.filter(([, uids]) => uids.length && uids.every((u) => u != null))) as WeekData['days'], occasions: w.occasions, names: w.names ?? {} };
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
  const names = Object.fromEntries(Object.entries(d?.names ?? w.names ?? {}).filter(([date, n]) => days[date]?.mine && typeof n === 'string' && n).map(([date, n]) => [date, n.slice(0, MAX_DAY_NAME)]));
  writeJsonValue(WEEK_KEY, { ...w, days, occasions, names });
}
