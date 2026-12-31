import { describe, expect, it } from 'vitest';
import { notKept } from '../src/ui/keep';

const DAY = 86_400_000;
const items = (n: number, createdAt = 1000) => Array.from({ length: n }, () => ({ createdAt }));

describe('when to remind of a backup', () => {
  it('waits until there is something to lose', () => {
    expect(notKept(items(9), null, null, DAY)).toBe(0);
    expect(notKept(items(10), null, null, DAY)).toBe(10);
  });
  it('counts only what came after the last backup', () => {
    expect(notKept(items(40), 5000, null, DAY)).toBe(0);
    expect(notKept([...items(40), ...items(9, 6000)], 5000, null, DAY)).toBe(0);
    expect(notKept([...items(40), ...items(12, 6000)], 5000, null, DAY)).toBe(12);
  });
  it('is quiet for 30 days once put off', () => {
    expect(notKept(items(10), null, DAY, 30 * DAY)).toBe(0);
    expect(notKept(items(10), null, DAY, 31 * DAY)).toBe(10);
  });
});
