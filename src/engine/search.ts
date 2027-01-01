// Port of domain/match/OutfitSearch.kt (OutfitSearch, Diversity).
import { formalityLevel, idsKey, itemSlot, kindOf, wornAlone, type ClothingItem, type Slot } from './model';
import { FACE_SLOTS, OutfitScorer } from './scorer';
import { mayAdd, together } from './clash';

export class Candidate {
  readonly key: string;
  constructor(readonly items: ClothingItem[], readonly total: number) {
    this.key = idsKey(items);
  }
}

export const sameItem = (a: ClothingItem, b: ClothingItem) => a === b || (a.id !== 0 && a.id === b.id);
const byTotalDesc = (a: Candidate, b: Candidate) => b.total - a.total;

const BASE_BEAM = 50;
const SHOE_BEAM = 80;
const LAYER_BEAM = 110;
const MAX_ADDED_ACCESSORIES = 2;
const ACCESSORY_MIN_GAIN = 0.4;
/** Something formal asks for a tie, though it hardly counts in the score: one whose colour costs more than this does not suit. Web only. */
const TIE_MAX_LOSS = 3;
const PREFILTER: Record<Slot, number> = {
  TOP: 28, BOTTOM: 22, ONE_PIECE: 14, SHOES: 16, MID_LAYER: 14, OUTERWEAR: 12, ACCESSORY: 16,
};

export class OutfitSearch {
  private pool = new Map<Slot, ClothingItem[]>();
  private prior = new Map<ClothingItem, number>();

  constructor(
    private scorer: OutfitScorer,
    wardrobe: ClothingItem[],
    private anchor: ClothingItem | null,
    private allowLayers = true,
    private allowAccessories = true,
  ) {
    for (const it of wardrobe) {
      if (anchor && sameItem(it, anchor)) continue;
      const s = itemSlot(it);
      if (!this.pool.has(s)) this.pool.set(s, []);
      this.pool.get(s)!.push(it);
    }
  }

  private priorOf(item: ClothingItem): number {
    const cached = this.prior.get(item);
    if (cached !== undefined) return cached;
    let p = this.scorer.needs ? this.scorer.needs.itemFactor(item) : 1.0;
    if (FACE_SLOTS.has(itemSlot(item))) {
      const fits: number[] = [];
      for (const c of item.colors) {
        const f = this.scorer.skinFit(c.argb);
        if (f != null) fits.push(f * c.proportion);
      }
      if (fits.length) {
        let psum = 0;
        for (const c of item.colors) psum += c.proportion;
        p *= 0.85 + (0.3 * fits.reduce((a, b) => a + b, 0)) / Math.max(psum, 1e-6);
      }
    }
    const t = this.scorer.context.targetFormality;
    if (t) p *= 1 - 0.15 * Math.abs(formalityLevel(item.formality) - formalityLevel(t));
    if (item.favorite) p *= 1.05;
    this.prior.set(item, p);
    return p;
  }

  private options(slot: Slot): ClothingItem[] {
    if (this.anchor && itemSlot(this.anchor) === slot && slot !== 'ACCESSORY') return [this.anchor];
    const items = this.pool.get(slot) ?? [];
    const cap = PREFILTER[slot] ?? 20;
    if (items.length <= cap) return items;
    return [...items].sort((a, b) => this.priorOf(b) - this.priorOf(a)).slice(0, cap);
  }

  run(): Candidate[] {
    const anchorSlot = this.anchor ? itemSlot(this.anchor) : null;
    let beam = this.bases(anchorSlot);
    if (this.anchor && anchorSlot === 'ACCESSORY') beam = beam.map((b) => [...b, this.anchor!]);
    if (beam.length === 0) return [];
    // Now, or the few that go with a tie could drop out behind those that only match its colour.
    if (this.anchor) beam = together(beam, (b) => (b.includes(this.anchor!) ? b : [...b, this.anchor!]));
    let ranked = this.prune(beam.map((b) => this.score(b)), BASE_BEAM, 6);

    const shoes = this.options('SHOES');
    if (shoes.length) ranked = this.prune(this.expand(ranked, shoes, false), SHOE_BEAM, 10);

    for (const slot of ['MID_LAYER', 'OUTERWEAR'] as Slot[]) {
      const anchored = anchorSlot === slot;
      if (!this.allowLayers && !anchored) continue;
      const opts = this.options(slot);
      if (opts.length === 0) continue;
      ranked = this.prune(this.expand(ranked, opts, !anchored), LAYER_BEAM, 12);
    }

    if (this.allowAccessories) ranked = ranked.map((c) => this.addAccessories(c));
    const seen = new Set<string>();
    const out = ranked.filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)));
    return out.sort(byTotalDesc);
  }

  private bases(anchorSlot: Slot | null): ClothingItem[][] {
    const tops = this.options('TOP');
    const bottoms = this.options('BOTTOM');
    const ones = this.options('ONE_PIECE');
    const knits = this.scorer.context.jumperAlone && this.allowLayers ? this.options('MID_LAYER').filter(wornAlone) : [];
    const a = this.anchor!;
    if (anchorSlot === 'ONE_PIECE') return [[a]];
    if (anchorSlot === 'TOP') return bottoms.length === 0 ? [[a]] : bottoms.map((b) => [a, b]);
    if (anchorSlot === 'BOTTOM') return tops.length + knits.length === 0 ? [[a]] : [...tops, ...knits].map((t) => [t, a]);
    const out: ClothingItem[][] = [];
    for (const t of [...tops, ...knits]) for (const b of bottoms) out.push([t, b]);
    for (const o of ones) out.push([o]);
    if (out.length === 0) {
      for (const t of tops) out.push([t]);
      for (const b of bottoms) out.push([b]);
    }
    return out;
  }

  private expand(ranked: Candidate[], opts: ClothingItem[], optional: boolean): Candidate[] {
    const out: Candidate[] = [];
    for (const c of ranked) {
      const taken = c.items.some((i) => itemSlot(i) === itemSlot(opts[0])); // a jumper that is the top
      if (optional || taken) out.push(c);
      if (taken) continue;
      for (const o of opts) out.push(this.score([...c.items, o]));
    }
    return out;
  }

  private addAccessories(start: Candidate): Candidate {
    const accessories = this.options('ACCESSORY');
    if (accessories.length === 0) return start;
    let best = this.withTie(start, accessories);
    for (let r = 0; r < MAX_ADDED_ACCESSORIES; r++) {
      let improved: Candidate | null = null;
      for (const a of accessories) {
        if (best.items.some((i) => i === a || i.category === a.category) || !mayAdd(a, best.items)) continue;
        const c = this.score([...best.items, a]);
        if (c.total > (improved ? improved.total : best.total + ACCESSORY_MIN_GAIN)) improved = c;
      }
      if (!improved) return best;
      best = improved;
    }
    return best;
  }

  private withTie(c: Candidate, accessories: ClothingItem[]): Candidate {
    if (this.scorer.context.targetFormality !== 'FORMAL' || c.items.some((i) => i.category === 'BELT')) return c;
    const ties = accessories.filter((a) => kindOf(a) === 'TIE' && mayAdd(a, c.items)).map((a) => this.score([...c.items, a]));
    return ties.filter((t) => t.total > c.total - TIE_MAX_LOSS).sort(byTotalDesc)[0] ?? c;
  }

  private score(items: ClothingItem[]) {
    return new Candidate(items, this.scorer.evaluate(items).total);
  }

  private prune(cands: Candidate[], width: number, perItem: number): Candidate[] {
    const sorted = [...cands].sort(byTotalDesc);
    const uses = new Map<ClothingItem, number>();
    const kept: Candidate[] = [];
    const overflow: Candidate[] = [];
    const seen = new Set<string>();
    for (const c of sorted) {
      if (kept.length >= width) break;
      const k = c.key + '#' + c.items.length;
      if (seen.has(k)) continue;
      seen.add(k);
      const core = c.items.filter((i) => itemSlot(i) !== 'ACCESSORY' && i !== this.anchor);
      if (core.some((i) => (uses.get(i) ?? 0) >= perItem)) {
        overflow.push(c);
        continue;
      }
      for (const i of core) uses.set(i, (uses.get(i) ?? 0) + 1);
      kept.push(c);
    }
    for (const c of overflow) {
      if (kept.length >= width) break;
      kept.push(c);
    }
    return kept.sort(byTotalDesc);
  }
}

export const Diversity = {
  similarity(a: Candidate, b: Candidate, ignoreSlot: Slot | null, scorer: OutfitScorer): number {
    const coreA = a.items.filter((i) => itemSlot(i) !== 'ACCESSORY');
    const coreB = b.items.filter((i) => itemSlot(i) !== 'ACCESSORY');
    const setA = new Set(coreA.map((i) => i.id));
    const setB = new Set(coreB.map((i) => i.id));
    if (setA.size === setB.size && [...setA].every((x) => setB.has(x))) return 1.0;
    const areas = (core: ClothingItem[]) => {
      const hasMid = core.some((i) => itemSlot(i) === 'MID_LAYER');
      const hasOuter = core.some((i) => itemSlot(i) === 'OUTERWEAR');
      const m = new Map<Slot, number>();
      for (const i of core) m.set(itemSlot(i), scorer.area(i, hasMid, hasOuter));
      return m;
    };
    const areaA = areas(coreA);
    const areaB = areas(coreB);
    let same = 0;
    let total = 0;
    const slots = new Set([...coreA, ...coreB].map(itemSlot));
    if (ignoreSlot) slots.delete(ignoreSlot);
    for (const slot of slots) {
      const w = Math.max(areaA.get(slot) ?? 0, areaB.get(slot) ?? 0);
      total += w;
      const x = coreA.find((i) => itemSlot(i) === slot);
      const y = coreB.find((i) => itemSlot(i) === slot);
      if (x && y && sameItem(x, y)) same += w;
    }
    return total > 0 ? same / total : 1.0;
  },

  select(cands: Candidate[], limit: number, ignoreSlot: Slot | null, scorer: OutfitScorer, lambda = 30.0): Candidate[] {
    let remaining = [...cands].sort(byTotalDesc);
    /** How much each is like the most similar one of those picked: after each pick only the new one has to be looked at. */
    const like = new Map<Candidate, number>();
    const picked: Candidate[] = [];
    while (picked.length < limit && remaining.length) {
      let bestIdx = -1;
      let bestVal = Number.NEGATIVE_INFINITY;
      const drop = new Set<number>();
      remaining.forEach((c, i) => {
        let sim = like.get(c) ?? 0;
        if (picked.length) like.set(c, (sim = Math.max(sim, Diversity.similarity(c, picked[picked.length - 1], ignoreSlot, scorer))));
        if (sim >= 1.0) {
          drop.add(i);
          return;
        }
        const v = c.total - lambda * sim;
        if (v > bestVal) {
          bestVal = v;
          bestIdx = i;
        }
      });
      const chosen = bestIdx >= 0 ? remaining[bestIdx] : null;
      remaining = remaining.filter((_, i) => !drop.has(i));
      if (!chosen) break;
      remaining.splice(remaining.indexOf(chosen), 1);
      picked.push(chosen);
    }
    return picked;
  },
};
