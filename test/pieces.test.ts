// Several pieces next to each other on one photo.
import { describe, expect, it } from 'vitest';
import { piecesOn } from '../src/image/cutout';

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
  it('do not take two different pieces side by side for a pair', () => {
    expect(photo([10, 10, 45, 60], [55, 10, 90, 60, [200, 30, 30]])).toHaveLength(2);
    expect(photo([10, 10, 30, 60], [50, 10, 70, 60])).toHaveLength(2); // the same colour, but with room between them
  });
});
