// The outfit laid out like clothes on a bed, its name, and which photos still have a background to remove.
import { describe, expect, it } from 'vitest';
import { newItem, type Category, type ClothingItem, type Slot } from '../src/engine/model';
import { layOut, outfitName } from '../src/ui/lay';
import { goOn, toClear } from '../src/ui/clear';

const S = (s: string) => s.split(' ') as Slot[];
const OUTFITS = ['OUTERWEAR MID_LAYER TOP BOTTOM SHOES', 'TOP BOTTOM SHOES', 'OUTERWEAR TOP BOTTOM SHOES', 'MID_LAYER TOP BOTTOM SHOES', 'ONE_PIECE SHOES', 'OUTERWEAR ONE_PIECE SHOES',
  'OUTERWEAR MID_LAYER ONE_PIECE SHOES ACCESSORY', 'OUTERWEAR MID_LAYER TOP BOTTOM SHOES ACCESSORY ACCESSORY ACCESSORY', 'TOP BOTTOM', 'SHOES', 'TOP', 'ACCESSORY ACCESSORY'];

describe('laying an outfit out', () => {
  it.each(OUTFITS)('%s: every piece has a place inside the picture and stays visible', (o) => {
    const slots = S(o);
    const places = layOut(slots);
    expect(places).toHaveLength(slots.length);
    for (const p of places) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x + p.w).toBeLessThanOrEqual(100);
      expect(p.y + p.h).toBeLessThanOrEqual(100);
    }
    // No piece hides more than half of another.
    for (const [k, a] of places.entries()) for (const b of places.slice(k + 1)) { // later ones lie on top
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(w > 0 && h > 0 ? (w * h) / (a.w * a.h) : 0).toBeLessThanOrEqual(0.5);
    }
  });
  it('puts the coat first and largest, and the shoes at the bottom', () => {
    const [coat, , trousers, shoes] = layOut(S('OUTERWEAR TOP BOTTOM SHOES'));
    expect(coat.w * coat.h).toBeGreaterThan(trousers.w * trousers.h);
    expect(shoes.y + shoes.h / 2).toBeGreaterThan(70);
  });
});

const item = (category: Category, argb: number | null, name: string | null = null): ClothingItem => newItem({ category, name, colors: argb == null ? [] : [{ argb, proportion: 1 }] });

describe('the name of an outfit', () => {
  it('says its two main pieces', () => {
    expect(outfitName([item('COAT', 0xff000000), item('SWEATER', 0xffffffff), item('JEANS', 0xff000000)])).toBe('Black coat, white jumper');
    expect(outfitName([item('SHIRT', 0xffffffff, 'My best shirt'), item('JEANS', null)])).toBe('My best shirt, jeans');
    expect(outfitName([item('DRESS', 0xff000000)])).toBe('Black dress');
  });
});

describe('photos that still have a background', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((imageId) => ({ ...item('SHIRT', null), imageId }));
  it('are those without a cut-out that the user has not decided to keep', () => {
    expect(toClear([a, b, c], (id) => id === 'a', ['b']).map((i) => i.imageId)).toEqual(['c']);
    expect(toClear([a], () => true, [])).toEqual([]);
  });
  it('are gone on with after the app was closed halfway', () => {
    expect(goOn({ ids: ['b', 'c', 'gone'], tries: 1 }, ['a', 'b', 'c'])).toEqual({ ids: ['b', 'c'], tries: 1 });
    expect(goOn({ ids: ['b', 'c'], tries: 1 }, ['c'])).toEqual({ ids: ['c'], tries: 0 });
    expect(goOn(null, ['a'])).toEqual({ ids: [], tries: 0 });
  });
  it('do not stop the app every time it opens: a photo that ended it twice is left alone', () => {
    expect(goOn({ ids: ['b', 'c'], tries: 2 }, ['b', 'c'])).toEqual({ ids: ['c'], tries: 0 });
  });
});
