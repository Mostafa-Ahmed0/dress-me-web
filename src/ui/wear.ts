// Wear log helpers (as Android ui/wear/WearRules.kt, but clothes rest for longer here). Not part of the engine: the engine's
// scores stay untouched; the UI only re-orders suggestions so that clothes worn in the last two weeks
// come later, and shows wear counts.
import { itemSlot, outfitKey, type ClothingItem, type Formality, type Outfit, type WearEntry } from '../engine/model';
import { outOfPlace } from '../engine/clash';
import { deleteWear, logWear } from '../data/db';
import { toast } from './store';

/** Local calendar day as YYYY-MM-DD. */
export function localDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return localDay(d);
}

/** Whole days from [from] to [to] (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);
}

export interface WearStat {
  /** Days worn: what stayed on while the rest was changed, or was logged by itself and in an outfit, was worn once. */
  count: number;
  /** Most recent day worn. */
  last: string;
}

export function wearStats(wears: WearEntry[]): Map<number, WearStat> {
  const days = new Map<number, Set<string>>();
  for (const w of wears) for (const id of w.itemIds) days.set(id, (days.get(id) ?? new Set()).add(w.date));
  return new Map([...days].map(([id, on]) => [id, { count: on.size, last: [...on].reduce((a, b) => (a > b ? a : b)) }]));
}

/**
 * Score points an item worn [days] ago costs when re-ordering. Only visible clothing counts. With only four such days
 * the first suggestion went round in four outfits, however big the wardrobe was (`test/variety.test.ts`).
 */
const RECENCY_PENALTY = [9, 8, 7, 6, 6, 5, 5, 4, 4, 3, 3, 2, 2, 1];
const MAX_PENALTY = 14;
const COUNTED_SLOTS = new Set(['TOP', 'BOTTOM', 'ONE_PIECE', 'MID_LAYER']);

export function recencyPenalty(items: ClothingItem[], stats: Map<number, WearStat>, today: string): number {
  let p = 0;
  for (const it of items) {
    if (!COUNTED_SLOTS.has(itemSlot(it))) continue;
    const s = stats.get(it.id);
    if (!s) continue;
    const days = daysBetween(s.last, today);
    if (days >= 0 && days < RECENCY_PENALTY.length) p += RECENCY_PENALTY[days] * (itemSlot(it) === 'ONE_PIECE' ? 2 : 1); // a dress is a top and a bottom
  }
  return Math.min(MAX_PENALTY, p);
}

/** The same clothes as one day of the last week: two outfits worn lately may cost the same by piece, and then the better one came every day. */
const SAME_OUTFIT_POINTS = 12;
const SAME_OUTFIT_DAYS = 6;
const clothes = (items: ClothingItem[]) => items.filter((i) => COUNTED_SLOTS.has(itemSlot(i))).map((i) => i.id);

export function repeatPenalty(items: ClothingItem[], wears: WearEntry[], today: string): number {
  const ids = clothes(items);
  const days = wears.filter((w) => ids.length && ids.every((id) => w.itemIds.includes(id))).map((w) => daysBetween(w.date, today)).filter((d) => d >= 0);
  const left = SAME_OUTFIT_DAYS + 1 - Math.max(1, Math.min(...days));
  return left > 0 ? (SAME_OUTFIT_POINTS * left) / SAME_OUTFIT_DAYS : 0;
}

/**
 * [items] without those worn lately, so that a search finds outfits with the others too. Of each kind (tops, bottoms, …)
 * at least half stays, those that rested longest. What is worn today counts from tomorrow on.
 */
export function rested(items: ClothingItem[], wears: WearEntry[], today = localDay()): ClothingItem[] {
  const last = wearStats(wears.filter((w) => w.date < today));
  const resting = new Set<ClothingItem>();
  for (const slot of COUNTED_SLOTS) {
    const all = items.filter((i) => itemSlot(i) === slot);
    const lately = all.filter((i) => last.has(i.id) && daysBetween(last.get(i.id)!.last, today) < RECENCY_PENALTY.length);
    lately.sort((a, b) => last.get(b.id)!.last.localeCompare(last.get(a.id)!.last));
    lately.slice(0, Math.floor(all.length / 2)).forEach((i) => resting.add(i));
  }
  return resting.size ? items.filter((i) => !resting.has(i)) : items;
}

/** Wear entry for exactly these items on [day], if logged. */
export function wornOn(wears: WearEntry[], itemIds: number[], day: string): WearEntry | undefined {
  const keyOf = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b).join('-');
  const key = keyOf(itemIds);
  return wears.find((w) => w.date === day && keyOf(w.itemIds) === key);
}

/** "today", "yesterday", "3 days ago", "on 4 Nov". */
export function relativeDay(day: string, today = localDay()): string {
  const n = daysBetween(day, today);
  if (n === 0) return 'today';
  if (n === 1) return 'yesterday';
  if (n > 1 && n < 7) return `${n} days ago`;
  return 'on ' + parseDay(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: n > 300 ? 'numeric' : undefined });
}

/** Items not worn in [days] days (or never), oldest-added first among never-worn. */
export function idleItems(items: ClothingItem[], wears: WearEntry[], days = 30, today = localDay()) {
  const stats = wearStats(wears);
  return items
    .map((it) => ({ it, s: stats.get(it.id) }))
    .filter(({ s }) => !s || daysBetween(s.last, today) >= days)
    .sort((a, b) => (a.s?.last ?? '').localeCompare(b.s?.last ?? '') || a.it.createdAt - b.it.createdAt);
}

/** On how many of the last seven days, [today] included, something was logged. */
export const daysLogged = (wears: { date: string }[], today = localDay()) =>
  new Set(wears.map((w) => w.date).filter((d) => d <= today && daysBetween(d, today) < 7)).size;

/** What is worn today stays in front, unless it is out of place for [occasion]; the others keep their order. */
export function wornFirst(outfits: Outfit[], wears: WearEntry[], today = localDay(), occasion: Formality | null = null): Outfit[] {
  const worn = (o: Outfit) => wornOn(wears, o.items.map((i) => i.id), today) != null && !outOfPlace(o.items, occasion);
  return [...outfits.filter(worn), ...outfits.filter((o) => !worn(o))];
}

const CELEBRATE_MS = 1500;
let justWorn = { key: '', at: 0 };
/** Whether the outfit was logged a moment ago, for the little celebration on its card. */
export const isJustWorn = (key: string) => justWorn.key === key && Date.now() - justWorn.at < CELEBRATE_MS;

/** The answer to "Wear this". The first times it says what that is good for. */
export function wornText(before: { date: string }[], today = localDay()): string {
  if (before.length < 3) return "Enjoy it! These clothes now rest for a while, so you'll see others.";
  const days = daysLogged([...before, { date: today }], today);
  return days > 1 ? `Enjoy it! Logged on ${days} of the last 7 days.` : 'Enjoy it! Logged as worn today.';
}

/** Logs the outfit as worn today, or removes today's entry if it is already logged. */
export async function toggleWornToday(o: Outfit, wears: WearEntry[]): Promise<void> {
  const ids = o.items.map((i) => i.id);
  const today = localDay();
  try {
    const existing = wornOn(wears, ids, today);
    if (existing) {
      await deleteWear(existing.id);
      toast('Removed from today.');
    } else {
      justWorn = { key: outfitKey(o), at: Date.now() };
      await logWear(ids, today);
      toast(wornText(wears, today));
    }
  } catch {
    toast("Couldn't update your wear log. Please try again.");
  }
}
