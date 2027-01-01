// The order of the wardrobe's pictures.
import { describe, expect, it } from 'vitest';
import { newItem } from '../src/engine/model';
import { filterAndSort } from '../src/ui/screens/Wardrobe';

describe('the wardrobe', () => {
  it('shows what is put away after what is in use, in every order', () => {
    const old = newItem({ id: 1, category: 'JEANS', createdAt: 1 });
    const shirt = newItem({ id: 2, category: 'SHIRT', createdAt: 2 });
    const stored = { ...newItem({ id: 3, category: 'T_SHIRT', createdAt: 3 }), stored: true };
    for (const sort of ['NEWEST', 'CATEGORY', 'COLOUR'] as const) expect(filterAndSort([stored, old, shirt], null, false, sort).at(-1)?.id).toBe(3);
  });
});
