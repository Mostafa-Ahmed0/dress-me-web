import { describe, expect, it } from 'vitest';
import { stepsBack } from '../src/sync/wayBack';

describe('the way back from the sign-in pages', () => {
  it('passes every page since, and the extra step', () => {
    expect(stepsBack(3, 4)).toBe(2);
    expect(stepsBack(3, 7)).toBe(5);
  });
  it('is not guessed: another tab, or a history too long to tell', () => {
    expect(stepsBack(3, 1)).toBe(0);
    expect(stepsBack(3, 3)).toBe(0);
    expect(stepsBack(48, 50)).toBe(0);
    expect(stepsBack(NaN, 5)).toBe(0);
  });
});
