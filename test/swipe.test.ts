// Swiping sideways between the tabs.
import { describe, expect, it } from 'vitest';
import { landsOn, leftToScroll } from '../src/ui/swipe';

describe('a swipe between the tabs', () => {
  it('goes one tab on or back, if it was far enough', () => {
    expect(landsOn(1, 5, -120, 0, 360)).toBe(2);
    expect(landsOn(1, 5, 120, 0, 360)).toBe(0);
    expect(landsOn(1, 5, -60, 0, 360)).toBe(1);
  });
  it('or quick enough, but not if it ends by going the other way', () => {
    expect(landsOn(1, 5, -45, -0.6, 360)).toBe(2);
    expect(landsOn(1, 5, -15, -0.6, 360)).toBe(1);
    expect(landsOn(1, 5, -150, 0.6, 360)).toBe(1);
  });
  it('ends at the first and the last', () => {
    expect(landsOn(0, 5, 300, 1, 360)).toBe(0);
    expect(landsOn(4, 5, -300, -1, 360)).toBe(4);
  });
  it('leaves the finger to what scrolls sideways itself, until that has come to its end', () => {
    const row = (scrollLeft: number) => ({ scrollLeft, scrollWidth: 900, clientWidth: 300 });
    expect(leftToScroll(row(0), -1)).toBe(true); // the finger goes left, the row has more on the right
    expect(leftToScroll(row(0), 1)).toBe(false);
    expect(leftToScroll(row(300), 1)).toBe(true);
    expect(leftToScroll(row(599), -1)).toBe(false);
    expect(leftToScroll({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300 }, -1)).toBe(false);
  });
});
