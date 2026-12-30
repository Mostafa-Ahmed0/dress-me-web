// The steps around the cut-out model, and where cut-outs are kept. The model itself runs in the browser tests.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { garmentBox, toAlpha, toModelInput } from '../src/image/cutout';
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
    expect(garmentBox(mask(100, 20, 10, 80, 90), 100)).toEqual({ left: 0.15, top: 0.05, right: 0.85, bottom: 0.95 });
    expect(garmentBox(mask(100, 0, 0, 100, 60), 100)).toMatchObject({ left: 0, top: 0, right: 1 });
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
});
