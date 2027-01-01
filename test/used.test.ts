// How much of the wardrobe is really worn.
import { describe, expect, it } from 'vitest';
import { newItem, type Category } from '../src/engine/model';
import { usage } from '../src/ui/used';

const piece = (id: number, category: Category, argb: number | null) => newItem({ id, category, colors: argb == null ? [] : [{ argb, proportion: 1 }] });
const NAVY = 0xff1b2a4a, WHITE = 0xffffffff;
const items = [piece(1, 'T_SHIRT', WHITE), piece(2, 'SHIRT', NAVY), piece(3, 'SHIRT', NAVY), piece(4, 'JEANS', NAVY), piece(5, 'SNEAKERS', null)];
const wear = (date: string, ...itemIds: number[]) => ({ id: 0, date, itemIds, createdAt: 0 });

describe('how much of the wardrobe is worn', () => {
  const u = usage(items, [wear('2027-01-10', 1, 4), wear('2027-01-12', 1, 99), wear('2026-08-01', 3)], '2027-01-15');
  it('counts each piece once, and only what was worn lately and is still there', () => {
    expect([u.worn, u.of]).toEqual([2, 5]);
  });
  it('tells it by kind in the order they are put on, without kinds one has none of', () => {
    expect(u.kinds.map((k) => [k.name, k.worn, k.of])).toEqual([['Top', 1, 3], ['Bottom', 1, 1], ['Shoes', 0, 1]]);
  });
  it('and by main colour, the most frequent first', () => {
    expect(u.colours.map((c) => [c.name, c.worn, c.of])).toEqual([['navy', 1, 3], ['white', 1, 1]]);
    expect(u.colours[0].argb).toBe(NAVY);
  });
  it('a day that has not come yet does not count', () => {
    expect(usage(items, [wear('2027-02-01', 1)], '2027-01-15').worn).toBe(0);
  });
});
