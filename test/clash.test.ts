// Winter and summer clothes do not go together, whatever the score says.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { clash } from '../src/engine/clash';
import { makeOutfit, newItem, type Category, type Outfit } from '../src/engine/model';
import { choose } from '../src/engine/trip';
import type { AppData } from '../src/ui/store';
import { tasteRound } from '../src/ui/taste';
import { localDay } from '../src/ui/wear';

let id = 0;
const piece = (category: Category) => newItem({ id: ++id, category });
const of = (total: number, ...kinds: Category[]): Outfit => {
  const o = makeOutfit(kinds.map(piece));
  return { ...o, score: { ...o.score, total } };
};
const kinds = (o: Outfit | null | undefined) => o?.items.map((i) => i.category);

describe('winter and summer clothes together', () => {
  it('clash', () => {
    expect(clash([piece('PUFFER'), piece('T_SHIRT'), piece('SHORTS'), piece('SNEAKERS')])).toBeGreaterThan(8);
    expect(clash([piece('COAT'), piece('JEANS'), piece('SANDALS')])).toBeGreaterThan(8);
    expect(clash([piece('T_SHIRT'), piece('SHORTS'), piece('GLOVES')])).toBeGreaterThan(8);
  });
  it('are only those: a jumper, a light jacket or boots with shorts are fine', () => {
    expect(clash([piece('SWEATER'), piece('SHORTS'), piece('BOOTS')])).toBe(0);
    expect(clash([piece('LIGHT_JACKET'), piece('SHORTS')])).toBe(0);
    expect(clash([piece('PUFFER'), piece('JEANS'), piece('BOOTS')])).toBe(0);
  });
  it('go by how warm the user said a coat is', () => {
    expect(clash([{ ...piece('COAT'), warmth: 2 }, piece('SHORTS')])).toBe(0);
  });
});

describe('suggestions', () => {
  let rank: typeof import('../src/ui/rank').rank, poolSize: typeof import('../src/ui/rank').poolSize;
  beforeAll(async () => {
    vi.stubGlobal('indexedDB', undefined);
    ({ rank, poolSize } = await import('../src/ui/rank'));
  });
  const odd = of(82, 'PUFFER', 'T_SHIRT', 'SHORTS'), good = of(76, 'PUFFER', 'T_SHIRT', 'JEANS');
  const clothes = [...odd.items, ...good.items];
  const data = { items: clothes, owned: clothes, ratings: [], wears: [] } as unknown as AppData;
  it('put the outfit without a clash first, scores unchanged', () => {
    expect(rank([odd, good], data, null).map((o) => o.score.total)).toEqual([76, 82]);
  });
  it('keep the outfit worn today, however far down it is', () => {
    const many = Array.from({ length: 12 }, (_, i) => of(80 - i, 'PUFFER', 'T_SHIRT', 'JEANS'));
    const wears = [{ id: 1, date: localDay(), itemIds: odd.items.map((i) => i.id), createdAt: 1 }];
    const shown = rank([odd, ...many], { ...data, wears } as AppData, null);
    expect(shown).toContain(odd);
    expect(rank([odd, ...many], data, null)).not.toContain(odd);
  });
  it('look at more outfits when the wardrobe can clash', () => {
    expect(poolSize(data)).toBeGreaterThan(poolSize({ ...data, items: [piece('T_SHIRT'), piece('SHORTS')] }));
  });
  it('are not asked about either, when the app learns the taste', () => {
    expect(tasteRound([odd, good], [], 12)).toEqual([good]);
  });
  it('hold for the days of a week or a trip too', () => {
    expect(kinds(choose([[odd, good]])[0])).toEqual(kinds(good));
    expect(kinds(choose([[odd, of(70, 'PUFFER', 'T_SHIRT', 'JEANS')]])[0])).toContain('JEANS'); // also when it scores much less
  });
});
