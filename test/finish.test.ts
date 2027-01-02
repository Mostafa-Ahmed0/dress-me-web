// Finishing a cut-out piece: its own pixels, hanging straight, in even light and with softer folds. Nothing is drawn.
import { describe, expect, it } from 'vitest';
import { evenOut, tiltOf } from '../src/image/finish';

const W = 240, H = 300;
/** A piece of cloth on nothing; [shade]: how bright (1: as it is), [colour]: its own colour there. */
function cloth(shade: (x: number, y: number) => number, colour: (x: number, y: number) => number[] = () => [90, 110, 150]) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 20; y < H - 20; y++) for (let x = 20; x < W - 20; x++) {
    const s = Math.pow(shade(x, y), 1 / 2.2), c = colour(x, y);
    rgba.set([c[0] * s, c[1] * s, c[2] * s, 255], (y * W + x) * 4);
  }
  return rgba;
}
const at = (p: Uint8ClampedArray, x: number, y: number) => [...p.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
const green = (p: Uint8ClampedArray, x: number, y: number) => at(p, x, y)[1];

describe('the light on a piece', () => {
  it('becomes more even', () => {
    const p = cloth((x) => 0.5 + x / W);
    const before = green(p, 210, 150) - green(p, 30, 150);
    evenOut(p, W, H);
    expect(green(p, 210, 150) - green(p, 30, 150)).toBeLessThan(before * 0.6);
  });
  it('loses some of its folds', () => {
    const fold = (x: number) => 1 - 0.12 * Math.exp(-(((x - 120) / 5) ** 2));
    const p = cloth(fold);
    const before = green(p, 90, 150) - green(p, 120, 150);
    evenOut(p, W, H);
    expect(before).toBeGreaterThan(4);
    expect(green(p, 90, 150) - green(p, 120, 150)).toBeLessThan(before * 0.75);
  });
});
describe('what belongs to the piece stays', () => {
  it('keeps a plain piece in even light exactly as it is', () => {
    const p = cloth(() => 1), before = p.slice();
    evenOut(p, W, H);
    expect(p.every((v, i) => Math.abs(v - before[i]) <= 1)).toBe(true);
  });
  it('keeps stripes, a print and a seam', () => {
    const stripes = cloth(() => 1, (_, y) => (y % 40 < 20 ? [200, 200, 195] : [70, 120, 60]));
    const print = cloth(() => 1, (x, y) => (Math.hypot(x - 120, y - 150) < 15 ? [30, 30, 30] : [180, 180, 180]));
    const seam = cloth(() => 1, (x) => (x === 120 ? [60, 75, 100] : [90, 110, 150]));
    for (const [p, a, b] of [[stripes, [120, 130], [120, 150]], [print, [120, 150], [170, 150]], [seam, [120, 150], [130, 150]]] as const) {
      const apart = (q: Uint8ClampedArray) => green(q, a[0], a[1]) - green(q, b[0], b[1]);
      const before = apart(p);
      evenOut(p, W, H);
      expect(Math.abs(apart(p))).toBeGreaterThan(Math.abs(before) * 0.9);
    }
  });
  it('keeps the hue, and the outline to the pixel', () => {
    const p = cloth((x, y) => 0.6 + 0.3 * Math.sin(x / 9) * Math.cos(y / 30)), before = p.slice();
    evenOut(p, W, H);
    const [r, g, b] = at(p, 77, 140);
    expect(r / g).toBeCloseTo(90 / 110, 1);
    expect(b / g).toBeCloseTo(150 / 110, 1);
    expect(p.every((v, i) => i % 4 !== 3 || v === before[i])).toBe(true);
  });
});
describe('a piece that lies askew', () => {
  const alpha = (inside: (x: number, y: number) => boolean) => {
    const a = new Uint8ClampedArray(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = inside(x - W / 2, y - H / 2) ? 255 : 0;
    return a;
  };
  /** Like a T-shirt: a body with sleeves. */
  const shirt = (x: number, y: number) => (Math.abs(x) < 40 && Math.abs(y) < 75) || (Math.abs(x) < 75 && y > -75 && y < -40);
  const turned = (deg: number) => alpha((x, y) => { const t = (deg * Math.PI) / 180; return shirt(x * Math.cos(t) + y * Math.sin(t), y * Math.cos(t) - x * Math.sin(t)); });
  it('is found out, to the degree', () => {
    expect(tiltOf(turned(0), W, H)).toBe(0);
    expect(Math.abs(tiltOf(turned(9), W, H) + 9)).toBeLessThanOrEqual(1);
    expect(Math.abs(tiltOf(turned(-6), W, H) - 6)).toBeLessThanOrEqual(1);
  });
  it('is left alone where its two sides are not alike, or it is hardly askew', () => {
    expect(tiltOf(alpha((x, y) => y > 30 ? Math.abs(y) < 60 && x > -80 && x < 90 : x > 20 && x < 70 && y > -110), W, H)).toBe(0); // a boot from the side
    expect(tiltOf(turned(1), W, H)).toBe(0);
  });
});
