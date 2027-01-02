// The morning reminder: the Android app (from version 1.5 on) shows a notification at a time of day, with the outfit
// planned for it. It is off until the user asks for it, and it is kept on the phone. A web page cannot do this by itself.
import type { ClothingItem } from '../engine/model';
import { loadTrip, outfitThere } from '../data/trip';
import { loadWeek } from '../data/week';
import { app } from './phone';
import { titleOf } from './format';
import type { AppData } from './store';
import { addDays, localDay } from './wear';
import { availableOn, keptFor } from './week';

type Clothes = Pick<AppData, 'items' | 'owned' | 'wears'>;
export const FIRST_TIME = '07:30';
/** Two weeks without opening the app; after that the notification names no outfit. */
const DAYS = 14;

const small = (s: string) => s.slice(0, 1).toLowerCase() + s.slice(1);
/** Every piece, as one sentence: "White shirt, navy chinos, black sneakers". */
const inWords = (items: ClothingItem[]) => items.map((i, k) => (k && !i.name?.trim() ? small(titleOf(i)) : titleOf(i))).join(', ');

/** What to say on the coming days; nothing ('') on one that is logged already. Days without a plan are left out. */
export function daysToTell(data: Clothes, today = localDay()): Record<string, string> {
  const week = loadWeek(), trip = loadTrip(today);
  const says: Record<string, string> = {};
  for (let n = 0; n < DAYS; n++) {
    const date = addDays(today, n);
    if (data.wears.some((w) => w.date === date)) {
      says[date] = '';
      continue;
    }
    const clothes = outfitThere(trip, date, data.owned)?.outfit?.items ?? keptFor(week.days[date], availableOn(date, today, data.items), data.items) ?? [];
    const name = week.names?.[date];
    const text = inWords(clothes);
    if (!text) continue;
    const gone = inWords(clothes.filter((i) => !availableOn(date, today, [i]).length));
    says[date] = (name ? `${name}: ${clothes[0].name?.trim() ? text : small(text)}` : text) + (gone && `. In the wash: ${gone}`);
  }
  return says;
}

export const canRemind = () => app()?.remind !== undefined;
/** "07:30"; '' if it is off, or the phone does not let the app show notifications. */
export const reminderAt = () => app()?.reminder?.() ?? '';
/** At '' it is switched off. The phone may ask whether the app may do this; REMINDER_EVENT follows then. */
export const setReminder = (at: string, data: Clothes, today = localDay()) => app()?.remind?.(at, JSON.stringify(at ? daysToTell(data, today) : {}));
export const REMINDER_EVENT = 'wardrobe-reminder';

let told = '';
/** Tells the phone what has changed about the coming days. */
export function tellReminder(data: Clothes, today = localDay()) {
  const at = reminderAt();
  if (!at) return;
  const now = at + JSON.stringify(daysToTell(data, today));
  if (now !== told) setReminder(at, data, today);
  told = now;
}
