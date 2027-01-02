// What is left of a picture after the user wiped something off it.
import { describe, expect, it } from 'vitest';
import { boxOf, bringBack, clean, pinch, soften, wipeOff } from '../src/image/touchup';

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

describe('a part that was missing', () => {
  /** A striped jumper on a wooden table: body 60–140 × 30–150, its sleeve 20–60 × 40–70. */
  const [w, h] = [180, 180];
  const onBody = (x: number, y: number) => x >= 60 && x < 140 && y >= 30 && y < 150;
  const onSleeve = (x: number, y: number) => x >= 20 && x < 60 && y >= 40 && y < 70;
  const noise = (k: number) => ((k * 7919) % 13) - 6;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const c = onBody(x, y) || onSleeve(x, y) ? [[90, 70, 50], [80, 140, 60], [150, 145, 150]][Math.floor((x + y) / 18) % 3] : [225, 215, 195];
    rgba.set([...c.map((v) => v + noise(i)), 255], i * 4);
    if (onBody(x, y)) mask[i] = 255;
  }
  const wrong = (got: Uint8ClampedArray, want: (x: number, y: number) => boolean) => got.reduce((n, a, i) => n + (a >= 128 !== want(i % w, Math.floor(i / w)) ? 1 : 0), 0);
  const rub = { width: 30, at: [[58, 56], [40, 53], [26, 56]] as [number, number][] };

  it('comes back to its edges where a finger rubbed along it', () => {
    const got = bringBack(mask, rgba, w, h, rub);
    expect(wrong(got, (x, y) => onBody(x, y) || onSleeve(x, y))).toBeLessThan(100); // of 1,200: a pixel or so along the edge
    expect(mask[56 * w + 40], 'what was before stays, for Undo').toBe(0);
  });
  it('leaves nothing half there under the finger', () => {
    const half = mask.slice();
    for (let y = 50; y < 60; y++) half.fill(150, y * w + 30, y * w + 60);
    expect(bringBack(half, rgba, w, h, rub)[52 * w + 45]).toBe(255);
    expect(bringBack(half, rgba, w, h, { ...rub, at: [[50, 65]] })[59 * w + 50]).toBe(255);
  });
  it('can be wiped off again', () => {
    const all = bringBack(mask, rgba, w, h, rub);
    const got = wipeOff(all, w, h, { width: 20, at: [[40, 55]] });
    expect([got[55 * w + 40], got[55 * w + 52], all[55 * w + 40]]).toEqual([0, 255, 255]);
  });
  it('is where the picture ends, unless it is next to nothing', () => {
    expect(boxOf({ alpha: mask, w, h })).toEqual({ left: 59 / w, top: 29 / h, right: 141 / w, bottom: 151 / h });
    const speck = new Uint8ClampedArray(w * h);
    speck[500] = 255;
    expect(boxOf({ alpha: speck, w, h })).toBeNull();
  });
  it('has a soft edge', () => {
    const got = soften(mask, w, h);
    expect([got[90 * w + 100], got[90 * w + 20]]).toEqual([255, 0]);
    expect(got[90 * w + 60]).toBeGreaterThan(128);
    expect(got[90 * w + 59]).toBeLessThan(128);
    expect(got[90 * w + 59]).toBeGreaterThan(0);
  });
});
