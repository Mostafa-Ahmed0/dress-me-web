// What is left of a picture after the user wiped something off it.
import { describe, expect, it } from 'vitest';
import { clean, pinch } from '../src/image/touchup';

const W = 100, H = 120;
/** A garment at 20–80 × 40–110 with its shadow 4 around it; [more] is painted on top: [x0, y0, x1, y1, alpha]. */
function picture(...more: number[][]) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (const [x0, y0, x1, y1, a] of [[16, 36, 84, 114, 60], [20, 40, 80, 110, 255], ...more])
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set([80, 90, 100, a], (y * W + x) * 4);
  return rgba;
}
const alphaAt = (rgba: Uint8ClampedArray, x: number, y: number) => rgba[(y * W + x) * 4 + 3];

describe('a picture that was touched up', () => {
  it('loses the shadow of what was wiped off, and keeps that of the garment', () => {
    const rgba = picture([44, 4, 56, 24, 60]); // all that is left of a hook
    const box = clean(rgba, W, H)!;
    expect(alphaAt(rgba, 50, 10)).toBe(0);
    expect(alphaAt(rgba, 50, 38), 'the shadow of the garment').toBe(60);
    expect(alphaAt(rgba, 50, 60)).toBe(255);
    expect(box, 'no empty space where the hook was').toEqual({ left: 16, top: 36, right: 84, bottom: 114 });
  });
  it('keeps see-through cloth and parts that lie apart', () => {
    const rgba = picture([2, 60, 10, 100, 255], [20, 40, 80, 60, 150]);
    expect(clean(rgba, W, H)!.left).toBe(2);
    expect(alphaAt(rgba, 50, 50)).toBe(150);
  });
  it('is none where nothing is left', () => {
    expect(clean(new Uint8ClampedArray(W * H * 4), W, H)).toBeNull();
    const shadow = new Uint8ClampedArray(W * H * 4).fill(60);
    expect(clean(shadow, W, H)).toBeNull();
  });
});

describe('two fingers on the picture', () => {
  const still = { zoom: 1, x: 0, y: 0 };
  it('bring nearer what lies between them', () => {
    const v = pinch(still, [[100, 100], [140, 100]], [[80, 100], [160, 100]], 300, 400);
    expect(v.zoom).toBeCloseTo(2);
    expect(120 * v.zoom + v.x, 'the point between the fingers stays there').toBeCloseTo(120);
    expect(100 * v.zoom + v.y).toBeCloseTo(100);
  });
  it('never lose the picture, and do not make it smaller than it was', () => {
    expect(pinch(still, [[0, 0], [200, 0]], [[90, 50], [110, 50]], 300, 400)).toEqual(still);
    const far = pinch({ zoom: 2, x: 0, y: 0 }, [[10, 10], [20, 10]], [[290, 390], [300, 390]], 300, 400);
    expect(far).toEqual({ zoom: 2, x: 0, y: 0 });
    expect(pinch(still, [[100, 100], [101, 100]], [[0, 100], [300, 100]], 300, 400).zoom).toBe(6);
  });
});
