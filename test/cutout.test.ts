// The steps around the cut-out model, and where cut-outs are kept. The model itself runs in the browser tests.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { agree, clearGaps, garmentBox, lacksPart, mirror, offWhite, tidy, toAlpha, toModelInput, unhook } from '../src/image/cutout';
import { addItem, allCutouts, cutoutId, deleteItem, getImage, setCutout } from '../src/data/db';
import { newItem } from '../src/engine/model';

/** A mask with a filled rectangle. */
const mask = (edge: number, x0: number, y0: number, x1: number, y1: number, value = 255) => {
  const m = new Uint8ClampedArray(edge * edge);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * edge + x] = value;
  return m;
};

describe('cutting a garment out', () => {
  it('prepares pixels as the model expects: planar, scaled by the brightest value', () => {
    const [r1, r2, g1, , b1] = toModelInput(new Uint8ClampedArray([100, 0, 50, 255, 0, 0, 0, 255]));
    expect(r1).toBeCloseTo((1 - 0.485) / 0.229, 4);
    expect(r2).toBeCloseTo(-0.485 / 0.229, 4);
    expect(g1).toBeCloseTo(-0.456 / 0.224, 4);
    expect(b1).toBeCloseTo((0.5 - 0.406) / 0.225, 4);
  });
  it('turns the answer into opacity with firm edges', () => {
    expect([...toAlpha([-3, -3 + 0.2 * 4, -1, 1])]).toEqual([0, 0, 128, 255]);
    expect([...toAlpha([2, 2])]).toEqual([0, 0]);
  });
  it('finds the garment with a small margin', () => {
    expect(garmentBox(mask(100, 20, 10, 80, 90), 100)).toEqual({ left: 0.18, top: 0.08, right: 0.82, bottom: 0.92 });
    expect(garmentBox(mask(100, 0, 0, 100, 60), 100)).toMatchObject({ left: 0, top: 0, right: 1 });
  });
  describe('a drawn piece on plain white, when the model is not sure', () => {
    const E = 60;
    const drawn = (garment: number[], around = [255, 255, 255]) => {
      const rgba = new Uint8ClampedArray(E * E * 4);
      for (let y = 0; y < E; y++) for (let x = 0; x < E; x++) rgba.set([...(x >= 15 && x < 45 && y >= 10 && y < 50 ? garment : around), 255], (y * E + x) * 4);
      return rgba;
    };
    const whole = mask(E, 15, 10, 45, 50);
    const half = mask(E, 15, 10, 45, 28); // what one look at it found
    it('is everything that the white around it does not reach', () => {
      const found = offWhite(drawn([205, 205, 208]), half, whole, E)!;
      expect(found[30 * E + 30]).toBe(255);
      expect(found[45 * E + 30]).toBe(255);
      expect(found[5 * E + 5]).toBe(0);
    });
    it('keeps white parts inside', () => {
      const rgba = drawn([90, 60, 50]);
      rgba.set([255, 255, 255], (30 * E + 30) * 4);
      expect(offWhite(rgba, half, whole, E)![30 * E + 30]).toBeGreaterThan(200);
    });
    it('tells a missing cuff from the rim of a shadow', () => {
      const rim = mask(E, 13, 10, 47, 51);
      expect(lacksPart(whole, rim, E)).toBe(false);
      expect(lacksPart(mask(E, 15, 10, 45, 43), rim, E)).toBe(true);
    });
    it('gives up on a white piece, and on a picture that is not on white', () => {
      expect(offWhite(drawn([252, 252, 252]), half, whole, E)).toBeNull();
      expect(offWhite(drawn([90, 60, 50], [180, 150, 120]), half, whole, E)).toBeNull();
    });
  });
  describe('background left inside the mask', () => {
    const E = 60;
    const WOOD = [150, 100, 60];
    const DENIM = [75, 105, 145];
    /** Trousers on a floor: two legs with a gap that is open at the bottom. */
    const scene = (garment: number[], floor: number[]) => {
      const rgba = new Uint8ClampedArray(E * E * 4);
      const isGarment = (x: number, y: number) => x >= 15 && x < 45 && y >= 8 && y < 52 && !(x >= 27 && x < 33 && y >= 25);
      for (let y = 0; y < E; y++) for (let x = 0; x < E; x++) rgba.set([...(isGarment(x, y) ? garment : floor).map((v) => v + ((x * 7 + y * 13) % 9)), 255], (y * E + x) * 4);
      return rgba;
    };
    /** The model took the gap for part of the garment. */
    const filled = () => mask(E, 15, 8, 45, 52);
    const at = (a: Uint8ClampedArray, x: number, y: number) => a[y * E + x];

    it('is removed when it is connected to the outside and clearly another colour', () => {
      const a = clearGaps(filled(), scene(DENIM, WOOD), E);
      expect(at(a, 30, 40)).toBe(0);
      expect(at(a, 20, 40)).toBe(255);
      expect(at(a, 30, 15)).toBe(255);
    });
    it('changes nothing when garment and floor have similar colours', () => {
      const m = filled();
      expect(clearGaps(m, scene([235, 235, 232], [225, 224, 220]), E)).toEqual(filled());
    });
    it('keeps a print in the colour of the floor, which is not connected to the outside', () => {
      const rgba = scene(DENIM, WOOD);
      for (let y = 14; y < 20; y++) for (let x = 20; x < 26; x++) rgba.set([...WOOD, 255], (y * E + x) * 4);
      expect(at(clearGaps(filled(), rgba, E), 22, 16)).toBe(255);
    });
  });
  it('gives up when the mask cannot be a garment', () => {
    expect(garmentBox(mask(100, 0, 0, 0, 0), 100)).toBeNull();
    expect(garmentBox(mask(100, 0, 0, 5, 5), 100)).toBeNull(); // a speck
    expect(garmentBox(mask(100, 0, 0, 100, 100), 100)).toBeNull(); // everything
    expect(garmentBox(mask(100, 10, 10, 90, 90, 140), 100)).toBeNull(); // no clear answer
  });
});

describe('keeping cut-outs', () => {
  it('keeps the photo, can go back to it, and goes with the item', async () => {
    const id = await addItem(newItem({ category: 'JEANS', imageId: 'p1' }), new Blob(['photo']));
    await setCutout('p1', new Blob(['cut']));
    expect(await allCutouts()).toEqual(new Set([cutoutId('p1')]));
    expect(await (await getImage('p1'))!.text()).toBe('photo');
    await setCutout('p1', null);
    expect(await allCutouts()).toEqual(new Set());
    await setCutout('p1', new Blob(['cut']));
    await deleteItem(id);
    expect(await getImage(cutoutId('p1'))).toBeUndefined();
  });
  it('is looked at a second time as in a mirror', () => {
    const rgba = new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect([...mirror(rgba, 4, 2)]).toEqual([5, 6, 7, 8, 1, 2, 3, 4, 13, 14, 15, 16, 9, 10, 11, 12]);
    expect([...mirror(mirror(rgba, 1, 4), 1, 4)]).toEqual([...rgba]);
  });
  it('is trusted where both looks see the same', () => {
    const shirt = mask(100, 20, 20, 80, 80);
    expect(agree(shirt, mask(100, 21, 20, 80, 80))).toBe(true);
    expect(agree(shirt, mask(100, 20, 20, 80, 65)), 'a sleeve more or less').toBe(false);
    expect(agree(shirt, mask(100, 0, 0, 10, 10))).toBe(false);
    expect(agree(new Uint8ClampedArray(4), new Uint8ClampedArray(4))).toBe(false);
  });
  describe('what does not belong to the garment', () => {
    const E = 100;
    /** Several solid rectangles [x0, y0, x1, y1]. */
    const draw = (...parts: number[][]) => {
      const a = new Uint8ClampedArray(E * E);
      for (const [x0, y0, x1, y1] of parts) for (let y = y0; y < y1; y++) a.fill(255, y * E + x0, y * E + x1);
      return a;
    };
    const SHIRT = [20, 30, 80, 90];
    const same = (got: Uint8ClampedArray, want: Uint8ClampedArray) => expect(got.reduce((n, v, i) => n + (v !== want[i] ? 1 : 0), 0)).toBeLessThanOrEqual(12);
    it('loose specks go, a second shoe stays', () => {
      same(tidy(draw(SHIRT, [5, 5, 12, 12], [90, 40, 93, 43]), E), draw(SHIRT));
      const shoes = draw([10, 20, 40, 80], [55, 25, 80, 80]);
      same(tidy(shoes, E), shoes);
    });
    it('a line that hangs on by one end goes, such as the hook of a hanger', () => {
      same(tidy(draw(SHIRT, [49, 5, 52, 30]), E), draw(SHIRT));
    });
    describe('a thick hook above the collar', () => {
      const BLUE = [40, 60, 120], WHITE = [235, 235, 235];
      /** The hook of a plastic hanger and the one on the wall that it hangs from, thicker than a line. */
      const hook = [[46, 13, 53, 30], [44, 13, 53, 18]];
      const photo = (top: number[]) => {
        const rgba = new Uint8ClampedArray(E * E * 4);
        for (let i = 0; i < E * E; i++) rgba.set([...(i < 30 * E ? top : BLUE), 255], i * 4);
        return rgba;
      };
      it('goes where it has another colour', () => {
        same(unhook(draw(SHIRT, ...hook), photo(WHITE), E), draw(SHIRT));
      });
      it('stays in the colour of the garment: a loop or a strap of its own', () => {
        const own = draw(SHIRT, ...hook);
        same(unhook(own, photo(BLUE), E), own);
      });
      it('leaves handles, chains and what grows wider slowly', () => {
        const bag = draw(SHIRT, [30, 10, 36, 30], [64, 10, 70, 30], [30, 10, 70, 16]);
        same(unhook(bag, photo(WHITE), E), bag);
        const cone = draw(...Array.from({ length: 60 }, (_, k) => [50 - k / 2, 20 + k, 51 + k / 2, 21 + k].map(Math.floor)));
        same(unhook(cone, photo(WHITE), E), cone);
      });
    });
    it('straps, held at both ends, and sleeves stay', () => {
      const top = draw(SHIRT, [30, 10, 33, 30], [66, 10, 69, 30], [30, 10, 69, 13]);
      same(tidy(top, E), top);
      const sleeve = draw(SHIRT, [5, 30, 20, 38]);
      same(tidy(sleeve, E), sleeve);
    });
  });
});
