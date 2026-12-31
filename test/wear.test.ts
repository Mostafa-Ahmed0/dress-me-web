import { describe, expect, it } from 'vitest';
import { makeOutfit, type ClothingItem, type WearEntry } from '../src/engine/model';
import { addDays, daysBetween, daysLogged, idleItems, preferFresh, recencyPenalty, relativeDay, wearStats, wornFirst, wornOn } from '../src/ui/wear';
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
  it('penalises recently worn clothing but not shoes, capped at 10', () => {
    const stats = wearStats([W(1, '2026-12-15', [top.id, shoes.id])]);
    expect(recencyPenalty([top, shoes], stats, '2026-12-15')).toBe(6);
    expect(recencyPenalty([top], stats, '2026-12-17')).toBe(3);
    expect(recencyPenalty([top], stats, '2026-12-19')).toBe(0);
    expect(recencyPenalty([shoes], stats, '2026-12-15')).toBe(0);
    const other = items.find((i) => i.id !== top.id && i.category === 'SHIRT')!;
    const both = wearStats([W(1, '2026-12-15', [top.id, other.id])]);
    expect(recencyPenalty([top, other], both, '2026-12-15')).toBe(10); // 6 + 6, capped
  });
  it('re-orders outfits without changing scores', () => {
    const a = makeOutfit([top], { ...makeOutfit([top]).score, total: 90 });
    const other = items.find((i) => i.id !== top.id && ['T_SHIRT', 'SHIRT', 'SWEATER', 'POLO'].includes(i.category))!;
    const b = makeOutfit([other], { ...makeOutfit([other]).score, total: 86 });
    const out = preferFresh([a, b], [W(1, '2026-12-15', [top.id])], '2026-12-15');
    expect(out.map((o) => o.score.total)).toEqual([86, 90]);
    expect(preferFresh([a, b], [], '2026-12-15')).toEqual([a, b]);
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
  it('relative wording', () => {
    expect(relativeDay('2026-12-15', '2026-12-15')).toBe('today');
    expect(relativeDay('2026-12-14', '2026-12-15')).toBe('yesterday');
    expect(relativeDay('2026-12-12', '2026-12-15')).toBe('3 days ago');
  });
});
