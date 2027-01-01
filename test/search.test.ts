import { describe, expect, it } from 'vitest';
import { newItem } from '../src/engine/model';
import { matchesSearch } from '../src/ui/format';

const jeans = newItem({ category: 'JEANS', name: 'Levi’s 501', colors: [{ argb: 0xff1f2a44, proportion: 1 }] });
const tee = newItem({ category: 'T_SHIRT' });

describe('searching the wardrobe', () => {
  it('finds items by name, category, slot and colour, in any order and case', () => {
    for (const q of ['levi', '501', 'JEANS', 'bottom', 'navy', 'navy jeans', 'jeans  navy ', '']) expect(matchesSearch(jeans, q), q).toBe(true);
    for (const q of ['navy shirt', 'red', 'x']) expect(matchesSearch(jeans, q), q).toBe(false);
  });
  it('ignores accents and copes with items without name or colours', () => {
    expect(matchesSearch(newItem({ category: 'T_SHIRT', name: 'Café tee' }), 'cafe')).toBe(true);
    expect(matchesSearch(tee, 't-shirt')).toBe(true);
    expect(matchesSearch({ ...tee, note: 'Arket, size M' }, 'arket')).toBe(true);
    expect(matchesSearch(tee, 'navy')).toBe(false);
  });
});
