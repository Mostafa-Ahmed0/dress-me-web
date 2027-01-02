// The order of the wardrobe's pictures.
import { describe, expect, it } from 'vitest';
import { newItem } from '../src/engine/model';
import { filterAndSort } from '../src/ui/screens/Wardrobe';

describe('the wardrobe', () => {
  it('shows what is put away after what is in use, in every order', () => {
    const old = newItem({ id: 1, category: 'JEANS', createdAt: 1 });
    const shirt = newItem({ id: 2, category: 'SHIRT', createdAt: 2 });
    const stored = { ...newItem({ id: 3, category: 'T_SHIRT', createdAt: 3 }), stored: true };
    for (const sort of ['NEWEST', 'CATEGORY', 'COLOUR', 'MOST', 'LEAST'] as const) expect(filterAndSort([stored, old, shirt], null, false, sort).at(-1)?.id).toBe(3);
  });
  it('sorted by how often it is worn, what was worn longest ago or never leads the least worn', () => {
    const [a, b, c, d] = [1, 2, 3, 4].map((id) => ({ ...newItem({ category: 'T_SHIRT' }), id, createdAt: id }));
    const day = (id: number, date: string) => ({ id: id * 100 + Number(date.slice(-2)), itemIds: [id], date, createdAt: 1 });
    const wears = [day(1, '2027-01-01'), day(1, '2027-01-02'), day(2, '2027-01-02'), day(3, '2026-12-05')];
    const order = (sort: 'MOST' | 'LEAST') => filterAndSort([a, b, c, d], null, false, sort, wears).map((i) => i.id);
    expect(order('MOST')).toEqual([1, 2, 3, 4]);
    expect(order('LEAST')).toEqual([4, 3, 2, 1]);
  });
});
