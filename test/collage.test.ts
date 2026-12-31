import { newItem } from '../src/engine/model';
import { describe, expect, it } from 'vitest';
import { caption, tiles, wrap } from '../src/ui/collage';

describe('the picture of an outfit', () => {
  it('fills the whole area with as many tiles as pieces, without overlap', () => {
    for (let n = 1; n <= 9; n++) {
      const t = tiles(n, 1200, 1200, 0);
      expect(t).toHaveLength(n);
      expect(t.reduce((s, r) => s + r.w * r.h, 0)).toBeCloseTo(1200 * 1200, 3);
      for (const a of t) for (const b of t) if (a !== b)
        expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01).toBe(false);
    }
  });
  it('leaves the gap between tiles, not around them', () => {
    const [a, b] = tiles(2, 100, 50, 10);
    expect(a).toEqual({ x: 0, y: 0, w: 45, h: 50 });
    expect(b).toEqual({ x: 55, y: 0, w: 45, h: 50 });
  });
  it('wraps the names and shortens what does not fit', () => {
    const width = (s: string) => s.length;
    expect(wrap('aa, bb, cc', 7, 2, width)).toEqual(['aa, bb,', 'cc']);
    expect(wrap('aaaa bbbb cccc dddd', 9, 1, width)).toEqual(['aaaa…']);
  });
  it('names the pieces as one would say them, and keeps own names', () => {
    const item = (category: 'COAT' | 'SWEATER', argb: number | null, name: string | null = null) => newItem({ category, name, colors: argb == null ? [] : [{ argb, proportion: 1 }] });
    expect(caption([item('COAT', 0xff000000), item('SWEATER', null), item('SWEATER', 0xffffffff, "Dad's jumper")])).toBe("Black coat, jumper, Dad's jumper");
  });
});
