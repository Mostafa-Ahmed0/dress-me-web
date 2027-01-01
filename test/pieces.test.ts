// Several pieces next to each other on one photo.
import { describe, expect, it } from 'vitest';
import { bothLooks, frameOf, isWhole, piecesOn } from '../src/image/cutout';

const E = 100;
type Rect = [x0: number, y0: number, x1: number, y1: number, colour?: number[]];
const photo = (...rects: Rect[]) => {
  const alpha = new Uint8ClampedArray(E * E);
  const rgba = new Uint8ClampedArray(E * E * 4).fill(255);
  for (const [x0, y0, x1, y1, colour = [40, 40, 90]] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    alpha[y * E + x] = 255;
    rgba.set(colour, (y * E + x) * 4);
  }
  return piecesOn(alpha, rgba, E).map((p) => p.length);
};

describe('several pieces on one photo', () => {
  it('are found one by one, row by row', () => {
    expect(photo([55, 8, 90, 40], [10, 10, 45, 42, [200, 30, 30]], [10, 60, 40, 95, [30, 160, 30]])).toEqual([35 * 32, 35 * 32, 30 * 35]);
  });
  it('are one where there is one, and none where there is none', () => {
    expect(photo([20, 20, 80, 80])).toEqual([3600]);
    expect(photo()).toEqual([]);
  });
  it('do not count specks', () => {
    expect(photo([10, 10, 60, 90], [80, 80, 86, 86])).toEqual([50 * 80]);
  });
  it('take a pair of shoes for one', () => {
    expect(photo([20, 50, 32, 80], [36, 51, 48, 81], [60, 5, 95, 45, [200, 30, 30]])).toEqual([35 * 40, 2 * 12 * 30]);
  });
  it('are two where they only just touch, but a dress with a waist is one', () => {
    expect(photo([5, 10, 45, 60], [45, 30, 55, 33], [55, 10, 95, 60, [200, 30, 30]])).toHaveLength(2);
    expect(photo([5, 10, 45, 60], [45, 30, 55, 33], [55, 10, 95, 60, [200, 30, 30]]).reduce((a, b) => a + b)).toBe(40 * 50 * 2 + 30);
    expect(photo([20, 10, 80, 40], [40, 40, 60, 50], [20, 50, 80, 90])).toHaveLength(1);
  });
  it('are not cut in two at the narrow middle of a small piece', () => {
    expect(photo([40, 30, 62, 50], [47, 50, 51, 53], [40, 53, 62, 73])).toHaveLength(1);
  });
  it('are not cut in two where the model missed a stripe', () => {
    // A slanting stripe was missed, but for a bridge at one side: the halves are of about the same colour and reach into each other.
    const halves = (colour: number[]) => photo([20, 5, 60, 30], [44, 30, 60, 40], [58, 40, 60, 42], [20, 34, 40, 42, colour], [20, 42, 60, 72, colour]);
    expect(halves([50, 50, 95])).toHaveLength(1);
    expect(halves([200, 30, 30])).toHaveLength(2);
  });
  it('are each framed closely, also a small one', () => {
    const small = Array.from({ length: 100 }, (_, i) => (50 + Math.floor(i / 10)) * E + 70 + (i % 10));
    const f = frameOf(small, E);
    expect([f.left, f.top, f.right, f.bottom].map((v) => Math.round(v * 100))).toEqual([67, 47, 83, 63]);
  });
  it('do not take a skirt and a waistcoat of about the same colour for shoes', () => {
    expect(photo([10, 10, 42, 50], [47, 12, 80, 52])).toHaveLength(2);
  });
  it('are found whole with a second look at what is left', () => {
    const [first, second] = [new Uint8ClampedArray(E * E), new Uint8ClampedArray(E * E)];
    const fill = (m: Uint8ClampedArray, [x0, y0, x1, y1]: number[]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * E + x] = 255; };
    fill(first, [10, 10, 40, 50]); // whole
    fill(first, [60, 20, 70, 30]); // a part of one
    fill(second, [55, 10, 90, 50]); // that one whole
    fill(second, [10, 60, 40, 90]); // and one that was missed
    fill(second, [12, 12, 20, 20]); // what the cover left of the first
    const pixels = new Uint8ClampedArray(E * E * 4).fill(200);
    const big = piecesOn(first, pixels, E).filter((p) => isWhole(p, piecesOn(first, pixels, E)));
    expect(big).toHaveLength(1);
    expect(piecesOn(bothLooks(first, second, big), pixels, E).map((p) => p.length)).toEqual([30 * 40, 35 * 40, 30 * 30]);
  });
  it('do not take two different pieces side by side for a pair', () => {
    expect(photo([10, 10, 45, 60], [55, 10, 90, 60, [200, 30, 30]])).toHaveLength(2);
    expect(photo([10, 10, 30, 60], [50, 10, 70, 60])).toHaveLength(2); // the same colour, but with room between them
  });
});
