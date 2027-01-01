// What a piece cost, and what that makes each time it is worn.
import { describe, expect, it } from 'vitest';
import { newItem } from '../src/engine/model';
import { bestValue, costPerWear, parsePrice, showMoney } from '../src/ui/worth';

const item = (id: number, price?: number) => ({ ...newItem({ category: 'COAT' }), id, price });
const stats = (o: Record<number, number>) => new Map(Object.entries(o).map(([id, count]) => [Number(id), { count, last: '2027-01-01' }]));

describe('price', () => {
  it('is understood however it is written', () => {
    const cases: [string, number | null][] = [['49', 49], ['49.95', 49.95], ['49,95', 49.95], ['1.299,50', 1299.5], ['1,299.50', 1299.5], ['1,200', 1200], ['1.200', 1200], [' 1 200 ', 1200], ['٤٩', 49], ['٤٩٫٥', 49.5], ['€ 20', 20],
      ['', 0], ['abc', null], ['-5', null], ['1.2.3', null], ['99999999', null]];
    for (const [text, price] of cases) expect(parsePrice(text), text).toBe(price);
  });

  it('is shared out over the days the piece was worn', () => {
    expect(costPerWear(item(1, 90), 4)).toBe(22.5);
    expect(costPerWear(item(1, 90), 0)).toBeNull();
    expect(costPerWear(item(1), 4)).toBeNull();
    expect(costPerWear(item(1, 0), 4)).toBeNull(); // taken out again
    expect(showMoney(22.5, 'en')).toBe('22.50');
    expect(showMoney(1200, 'en')).toBe('1,200');
  });

  it('shows the best value first, of what has a price and was worn', () => {
    const items = [item(1, 100), item(2, 10), item(3), item(4, 500), item(5, 30)];
    expect(bestValue(items, stats({ 1: 50, 2: 1, 3: 9, 5: 2 })).map((v) => [v.item.id, v.each])).toEqual([[1, 2], [2, 10], [5, 15]]);
  });
});
