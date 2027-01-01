// Choosing outfits that differ compares each pair once: a trip plan does this for every day, and took seconds.
import { expect, it, vi } from 'vitest';
import { emptyProfile } from '../src/engine/model';
import { OutfitScorer } from '../src/engine/scorer';
import { Candidate, Diversity } from '../src/engine/search';
import { wardrobe } from './fixtures';

it('no pair of outfits is compared twice', () => {
  const scorer = new OutfitScorer({ profile: emptyProfile(), weather: null, targetFormality: null });
  const cands = wardrobe.slice(0, 12).map((i, n) => new Candidate([i], 90 - n));
  const compare = vi.spyOn(Diversity, 'similarity');
  const picked = Diversity.select(cands, 12, null, scorer);
  expect(picked.length).toBeGreaterThan(5);
  const pairs = compare.mock.calls.map(([a, b]) => [a.key, b.key].sort().join('|'));
  expect(new Set(pairs).size).toBe(pairs.length);
});
