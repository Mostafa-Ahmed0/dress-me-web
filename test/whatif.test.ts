import { describe, expect, it } from 'vitest';
import { emptyProfile, newItem, type Category, type ClothingItem } from '../src/engine/model';
import { MOST_PER_SLOT, compareWhatIf, whatIf } from '../src/engine/whatif';

const NAVY = 0xff1b2a41;
const WHITE = 0xfff8f8f6;
const p = emptyProfile();
let id = 0;
const piece = (category: Category, argb: number, o: Partial<ClothingItem> = {}) => newItem({ id: ++id, category, colors: [{ argb, proportion: 1 }], createdAt: id, ...o });
const tee = piece('T_SHIRT', WHITE);
const jeans = piece('JEANS', 0xff4a6a8e);
const sneakers = piece('SNEAKERS', WHITE);
const jumper = piece('SWEATER', NAVY);

describe('what if I had one more piece', () => {
  it('counts nothing when it cannot complete an outfit', () => {
    expect(whatIf([], p, 'BLAZER', NAVY)).toEqual({ added: 0, atLeast: false, average: 0, goesWith: [] });
    expect(whatIf([tee, jumper], p, 'JEANS', NAVY).added).toBe(0); // no shoes
  });
  it('counts each good outfit once, and names what it goes with', () => {
    // Tee + new chinos + sneakers, with or without the jumper, or only the jumper: three outfits, though four kinds of day are tried.
    const r = whatIf([tee, jeans, sneakers, jumper], p, 'CHINOS', 0xffc19a6b);
    expect(r.added).toBe(3);
    expect(r.goesWith).toEqual([sneakers.id, tee.id, jumper.id]);
  });
  it('replaces its own slot: a new pair of shoes is not worn with the old one', () => {
    const r = whatIf([tee, jeans, sneakers], p, 'BOOTS', 0xff5c3a21);
    expect(r.goesWith).not.toContain(sneakers.id);
    expect(r.added).toBeLessThanOrEqual(1);
  });
  it('knows the more exact kinds: joggers make no outfit with a shirt and dress shoes, trousers do', () => {
    const own = [piece('SHIRT', WHITE), piece('DRESS_SHOES', 0xff101010)];
    expect(whatIf(own, p, 'TROUSERS', NAVY).added).toBe(1);
    expect(whatIf(own, p, 'JOGGERS', NAVY).added).toBe(0);
    expect(whatIf([tee, sneakers], p, 'JOGGERS', NAVY).added).toBe(1);
  });
  it('a waistcoat needs a shirt', () => {
    expect(whatIf([tee, jeans, sneakers], p, 'WAISTCOAT', NAVY).added).toBe(0);
    expect(whatIf([piece('SHIRT', WHITE), piece('TROUSERS', 0xff808080), piece('LOAFERS', 0xff101010)], p, 'WAISTCOAT', NAVY).added).toBe(1);
  });
  it('prefers colours that go with the wardrobe', () => {
    const own = [piece('SHIRT', 0xffc8202f), piece('T_SHIRT', 0xffe0457b), piece('BLOUSE', 0xffe87a2a), sneakers];
    expect(whatIf(own, p, 'TROUSERS', NAVY).added).toBeGreaterThanOrEqual(whatIf(own, p, 'TROUSERS', 0xff1e8c5a).added);
  });
  it('tells colours apart by how good the outfits are when the count is the same', () => {
    const own = [tee, jeans, sneakers, jumper];
    const [a, b] = [NAVY, 0xffd2a32c].map((c) => whatIf(own, p, 'CHINOS', c));
    expect(a.average).not.toBeCloseTo(b.average, 1);
    expect(a.average).toBeGreaterThanOrEqual(80);
    expect(compareWhatIf({ ...a, added: 2, average: 81 }, { ...a, added: 2, average: 90 })).toBeGreaterThan(0);
    expect(compareWhatIf({ ...a, added: 3, average: 81 }, { ...a, added: 2, average: 90 })).toBeLessThan(0);
  });
  it('says "at least" for a wardrobe too large to try everything, and stays quick', () => {
    const cats: Category[] = ['T_SHIRT', 'SHIRT', 'JEANS', 'CHINOS', 'SNEAKERS', 'BOOTS', 'SWEATER', 'COAT', 'DRESS'];
    const big = Array.from({ length: 300 }, (_, i) => piece(cats[i % cats.length], (0xff000000 + ((i * 7919 * 31) & 0xffffff)) >>> 0));
    const t = performance.now();
    const r = whatIf(big, p, 'BLAZER', NAVY);
    const ms = performance.now() - t;
    expect(r.atLeast).toBe(true);
    expect(big.filter((i) => i.category === 'DRESS').length).toBeGreaterThan(MOST_PER_SLOT);
    expect(ms).toBeLessThan(3000);
    process.stdout.write(`what-if on 300 items: ${Math.round(ms)} ms, ${r.added}\n`);
  });
});
