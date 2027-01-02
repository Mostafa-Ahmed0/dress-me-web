import { describe, expect, it } from 'vitest';
import { makeOutfit, newItem, type ClothingItem, type WearEntry } from '../src/engine/model';
import { addDays, daysBetween, daysLogged, idleItems, recencyPenalty, relativeDay, rested, wearStats, wornFirst, wornOn, wornText } from '../src/ui/wear';
import { wardrobe } from './fixtures';

const W = (id: number, date: string, itemIds: number[]): WearEntry => ({ id, date, itemIds, createdAt: id });
const items: ClothingItem[] = wardrobe;
const top = items.find((i) => ['T_SHIRT', 'SHIRT', 'SWEATER'].includes(i.category))!;
const shoes = items.find((i) => ['SNEAKERS', 'LOAFERS', 'BOOTS'].includes(i.category))!;

describe('wear log rules', () => {
  it('day arithmetic crosses months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-12-01', '2026-12-15')).toBe(14);
  });
  it('counts each item once per entry and keeps the latest day', () => {
    const s = wearStats([W(1, '2026-12-01', [1, 2, 2]), W(2, '2026-12-10', [1]), W(3, '2026-12-05', [1])]);
    expect(s.get(1)).toEqual({ count: 3, last: '2026-12-10' });
    expect(s.get(2)).toEqual({ count: 1, last: '2026-12-01' });
  });
  it('counts days: trousers kept on while the top was changed were worn once', () => {
    const s = wearStats([W(1, '2026-12-01', [1, 2]), W(2, '2026-12-03', [1]), W(3, '2026-12-01', [1, 3]), W(4, '2026-12-03', [1])]);
    expect(s.get(1)).toEqual({ count: 2, last: '2026-12-03' });
    expect(s.get(3)).toEqual({ count: 1, last: '2026-12-01' });
  });
  it('penalises recently worn clothing but not shoes, less each day for two weeks', () => {
    const stats = wearStats([W(1, '2026-12-15', [top.id, shoes.id])]);
    expect(recencyPenalty([top, shoes], stats, '2026-12-15')).toBe(9);
    expect(recencyPenalty([top], stats, '2026-12-17')).toBe(7);
    expect(recencyPenalty([top], stats, '2026-12-28')).toBe(1);
    expect(recencyPenalty([top], stats, '2026-12-29')).toBe(0);
    expect(recencyPenalty([shoes], stats, '2026-12-15')).toBe(0);
    const other = items.find((i) => i.id !== top.id && i.category === 'SHIRT')!;
    const both = wearStats([W(1, '2026-12-15', [top.id, other.id])]);
    expect(recencyPenalty([top, other], both, '2026-12-15')).toBe(14); // 9 + 9, capped
    const dress = newItem({ id: 900, category: 'DRESS' }); // in place of a top and a bottom
    expect(recencyPenalty([dress], wearStats([W(1, '2026-12-15', [900])]), '2026-12-20')).toBe(10);
  });
  it('lets clothes rest that were worn lately, but never more than half of a kind', () => {
    const tops = [1, 2, 3, 4].map((id) => newItem({ id, category: 'T_SHIRT' }));
    const jeans = newItem({ id: 5, category: 'JEANS' }), boots = newItem({ id: 6, category: 'BOOTS' });
    const all = [...tops, jeans, boots];
    const ids = (wears: WearEntry[]) => rested(all, wears, '2026-12-15').map((i) => i.id);
    expect(ids([])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ids([W(1, '2026-12-14', [1, 5, 6])])).toEqual([2, 3, 4, 5, 6]); // the only jeans stay, and shoes do not count
    expect(ids([W(1, '2026-12-14', [1]), W(2, '2026-12-13', [2]), W(3, '2026-12-12', [3])])).toEqual([3, 4, 5, 6]);
    expect(ids([W(1, '2026-11-14', [1])])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ids([W(1, '2026-12-15', [1])])).toEqual([1, 2, 3, 4, 5, 6]); // what is worn today may still be on the list
  });
  it('finds an entry for the same set of items regardless of order', () => {
    const wears = [W(7, '2026-12-15', [3, 1, 2])];
    expect(wornOn(wears, [1, 2, 3], '2026-12-15')?.id).toBe(7);
    expect(wornOn(wears, [1, 2], '2026-12-15')).toBeUndefined();
    expect(wornOn(wears, [1, 2, 3], '2026-12-14')).toBeUndefined();
    // An entry that lists an item twice (e.g. from an imported file) is still the same set, as on Android.
    expect(wornOn([W(8, '2026-12-15', [1, 2, 2])], [2, 1], '2026-12-15')?.id).toBe(8);
  });
  it('lists never-worn and long-unworn items', () => {
    const wears = [W(1, '2026-12-14', [items[0].id]), W(2, '2026-10-01', [items[1].id])];
    const idle = idleItems(items, wears, 30, '2026-12-15').map((x) => x.it.id);
    expect(idle).not.toContain(items[0].id);
    expect(idle).toContain(items[1].id);
    expect(idle.length).toBe(items.length - 1);
  });
  it('counts the days logged in the last seven, each once', () => {
    const wears = [W(1, '2026-12-15', [1]), W(2, '2026-12-15', [2]), W(3, '2026-12-09', [1]), W(4, '2026-12-08', [1]), W(5, '2026-12-16', [1])];
    expect(daysLogged(wears, '2026-12-15')).toBe(2);
    expect(daysLogged([], '2026-12-15')).toBe(0);
  });
  it("puts today's outfit first and leaves the others in order", () => {
    const [a, b, c] = [items[0], items[1], items[2]].map((i) => makeOutfit([i]));
    expect(wornFirst([a, b, c], [W(1, '2026-12-15', [items[2].id]), W(2, '2026-12-14', [items[1].id])], '2026-12-15')).toEqual([c, a, b]);
  });
  it('but not where it is out of place: a hoodie worn today is no answer to "formal"', () => {
    const [suit, hoodie] = (['FORMAL', 'CASUAL'] as const).map((formality, k) => makeOutfit([newItem({ id: 50 + k, category: 'DRESS', formality })]));
    const worn = [W(1, '2026-12-15', [51])];
    expect(wornFirst([suit, hoodie], worn, '2026-12-15', 'FORMAL')).toEqual([suit, hoodie]);
    expect(wornFirst([suit, hoodie], worn, '2026-12-15', 'CASUAL')).toEqual([hoodie, suit]);
  });
  it('relative wording', () => {
    expect(relativeDay('2026-12-15', '2026-12-15')).toBe('today');
    expect(relativeDay('2026-12-14', '2026-12-15')).toBe('yesterday');
    expect(relativeDay('2026-12-12', '2026-12-15')).toBe('3 days ago');
  });
});

describe('what is said after "Wear this"', () => {
  const on = (...dates: string[]) => dates.map((date) => ({ date }));
  it('says what it is good for the first times, then how regular it is', () => {
    expect(wornText([], '2027-01-10')).toBe("Enjoy it! These clothes now rest for a while, so you'll see others.");
    expect(wornText(on('2027-01-01', '2027-01-02', '2027-01-09'), '2027-01-10')).toBe('Enjoy it! Logged on 2 of the last 7 days.');
    expect(wornText(on('2026-12-01', '2026-12-02', '2026-12-03'), '2027-01-10')).toBe('Enjoy it! Logged as worn today.');
  });
});
