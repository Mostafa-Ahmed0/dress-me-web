// Port of domain/match/RealOutfitEngine.kt
import { itemSlot, makeOutfit, UNSCORED, type ClothingItem, type GapSuggestion, type Outfit, type OutfitScore } from './model';
import { together } from './clash';
import { GapFinder } from './gaps';
import { isCompleteItems, OutfitScorer, type MatchContext } from './scorer';
import { Diversity, OutfitSearch, sameItem, type Candidate } from './search';

export const DEFAULT_LIMIT = 10;
const DIVERSITY_POOL = 90;

function finish(candidates: Candidate[], scorer: OutfitScorer, limit: number, anchor: ClothingItem | null): Outfit[] {
  const sensible = candidates.filter((c) => c.items.some((i) => ['TOP', 'BOTTOM', 'ONE_PIECE'].includes(itemSlot(i))));
  const complete = sensible.filter((c) => isCompleteItems(c.items));
  const seen = new Set<string>();
  const pool = (complete.length ? complete : sensible).filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true))).slice(0, DIVERSITY_POOL);
  const ignore = anchor && itemSlot(anchor) !== 'ACCESSORY' ? itemSlot(anchor) : null;
  const outfits = Diversity.select(pool, limit, ignore, scorer)
    .map((c) => makeOutfit(c.items, scorer.score(c.items), anchor ? anchor.id : null))
    .sort((a, b) => b.score.total - a.score.total);
  const keys = new Set<string>();
  return outfits.filter((o) => {
    const k = o.items.map((i) => i.id).sort((a, b) => a - b).join('-');
    if (keys.has(k)) return false;
    keys.add(k);
    return true;
  }).slice(0, limit);
}

export function outfitsAround(anchor: ClothingItem, wardrobe: ClothingItem[], context: MatchContext, limit = DEFAULT_LIMIT): Outfit[] {
  if (limit <= 0) return [];
  const scorer = new OutfitScorer(context);
  const cands = new OutfitSearch(scorer, wardrobe, anchor).run().filter((c) => c.items.some((i) => sameItem(i, anchor)));
  return finish(together(cands, (c) => c.items), scorer, limit, anchor);
}

export function outfitsForWeather(wardrobe: ClothingItem[], context: MatchContext, limit = DEFAULT_LIMIT): Outfit[] {
  if (limit <= 0) return [];
  const scorer = new OutfitScorer(context);
  return finish(new OutfitSearch(scorer, wardrobe, null).run(), scorer, limit, null);
}

export function scoreOutfit(outfit: Outfit, context: MatchContext): OutfitScore {
  if (outfit.items.length === 0) return UNSCORED;
  return new OutfitScorer(context).score(outfit.items);
}

export function findGaps(wardrobe: ClothingItem[], context: MatchContext, limit = DEFAULT_LIMIT): GapSuggestion[] {
  if (limit <= 0) return [];
  return new GapFinder(new OutfitScorer(context), wardrobe).wardrobeGaps(limit);
}

export function gapsForOutfit(outfit: Outfit, wardrobe: ClothingItem[], context: MatchContext): GapSuggestion[] {
  return new GapFinder(new OutfitScorer(context), wardrobe).outfitGaps(outfit);
}

export type { MatchContext };
