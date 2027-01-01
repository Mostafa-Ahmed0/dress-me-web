// Port of domain/match/GapFinder.kt
import * as A from './analyzer';
import { byName, distance, isNeutralLab, lab, labDistance } from './color';
import {
  capFirst, dominantColor, formalityLevel, idsKey, itemColor, itemSlot, kindOf, makeOutfit, missingSlots, newItem,
  PRIORITIES, isComplete,
  type Category, type ClothingItem, type GapPriority, type GapSuggestion, type NamedColor, type Outfit, type Slot,
} from './model';
import { AVOID_RADIUS, FACE_SLOTS, FAV_RADIUS, Labels, OutfitScorer } from './scorer';
import { sameItem, Diversity, OutfitSearch } from './search';
import { Band, WARM_ACCESSORIES, looksDelicate } from './weather';

const OWNED_RADIUS = 0.12;
const SAME_COLOUR_RADIUS = 0.06;
const GOOD_TOTAL = 75.0;
const GOOD_HARMONY = 0.7;
const BASE_COUNT = 30;
const BODY_SLOTS = new Set<Slot>(['TOP', 'BOTTOM', 'ONE_PIECE']);
const PARTNER_SLOTS = BODY_SLOTS;
const VERSATILITY_CATEGORIES: Category[] = [
  'T_SHIRT', 'SHIRT', 'SWEATER', 'JEANS', 'CHINOS', 'TROUSERS', 'SNEAKERS', 'BOOTS', 'LOAFERS', 'COAT', 'LIGHT_JACKET', 'SCARF',
];

interface Scored {
  gap: GapSuggestion;
  value: number;
}

interface Sim {
  item: ClothingItem;
  works: number;
  lift: number;
  value: number;
  best: ClothingItem[] | null;
  n: number;
  partners: ClothingItem[];
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export class GapFinder {
  private needs;
  private profile;
  private unit;
  private avoided;
  private nextId = -1_000_000;
  private _palette: number[] | null = null;
  private baseTotals = new Map<ClothingItem[], number>();

  constructor(private scorer: OutfitScorer, private wardrobe: ClothingItem[]) {
    this.needs = scorer.needs;
    this.profile = scorer.context.profile;
    this.unit = this.profile.temperatureUnit;
    this.avoided = this.profile.avoidColors.map((c) => lab(c));
  }

  private get palette(): number[] {
    if (!this._palette) this._palette = A.personalPalette(this.profile).map((c) => c.argb).slice(0, 10);
    return this._palette;
  }

  // ------------------------------------------------------------ wardrobe-wide

  wardrobeGaps(limit: number): GapSuggestion[] {
    const out: Scored[] = [];
    const has = (slot: Slot) => this.wardrobe.some((i) => itemSlot(i) === slot);
    if (!this.wardrobe.some((i) => BODY_SLOTS.has(itemSlot(i)))) {
      this.starterKit(out);
    } else {
      const bases = this.baseOutfits();
      this.structural(out, bases, has);
      this.weatherGaps(out, bases);
      this.versatility(out, bases);
    }
    return this.finalise(out, limit);
  }

  private starterKit(out: Scored[]) {
    const picks: [Category, string[], string][] = [
      ['T_SHIRT', ['white', 'off-white', 'grey', 'navy'], 'is the easiest first piece: it goes with almost everything'],
      ['JEANS', ['denim blue', 'dark denim', 'black'], 'pair with nearly any top'],
      ['SNEAKERS', ['white', 'off-white', 'black', 'grey'], 'finish most casual outfits'],
      ['SWEATER', ['navy', 'grey', 'charcoal', 'camel'], 'layers over everything on cooler days'],
    ];
    picks.forEach(([cat, names, why], i) => {
      const colour = names.map((n) => byName(n).argb).find((c) => !this.isAvoided(c) && !this.owns(cat, c));
      if (colour == null) return;
      const phrase = capFirst(Labels.withArticle(A.nameOf(colour), cat));
      out.push({
        gap: { category: cat, color: this.named(colour), reason: `${phrase} ${why}`, priority: i < 3 ? 'HIGH' : 'MEDIUM', completesOutfit: null },
        value: 100.0 - i,
      });
    });
    const n = this.needs;
    if (n && n.needsOuterwear && !this.wardrobe.some((i) => itemSlot(i) === 'OUTERWEAR' && i.warmth >= 4)) {
      const colour = ['navy', 'camel', 'charcoal', 'black'].map((x) => byName(x).argb).find((c) => !this.isAvoided(c));
      if (colour != null) {
        out.push({
          gap: {
            category: 'COAT',
            color: this.named(colour),
            reason: `${capFirst(Labels.withArticle(A.nameOf(colour), 'COAT'))} is essential at ${n.tempLabel(this.unit)}`,
            priority: 'HIGH',
            completesOutfit: null,
          },
          value: 99.5,
        });
      }
    }
  }

  private would(sim: Sim, fallback: string) {
    return this.reach(sim) ?? fallback;
  }

  private withExtra(main: string, extra: string | null): string {
    if (extra == null) return main;
    if (main.includes(', including')) return `${main}, and ${extra}`;
    return `${main} and ${extra}`;
  }

  private structural(out: Scored[], bases: ClothingItem[][], has: (s: Slot) => boolean) {
    if (!has('SHOES')) {
      const sim = this.best(this.shoeCategoriesFor(bases.flat()), bases);
      if (sim) out.push({ gap: this.gap(sim, `You have no shoes yet; ${this.phrase(sim.item)} would ${this.would(sim, 'be the most versatile first pair')}`, 'HIGH'), value: 1000.0 + sim.value });
    }
    if (!has('BOTTOM') && !has('ONE_PIECE')) {
      const sim = this.best(['JEANS', 'CHINOS', 'TROUSERS'], bases);
      if (sim) out.push({ gap: this.gap(sim, `You have no trousers, jeans or skirts yet; ${this.phrase(sim.item)} would ${this.would(sim, 'be the most versatile start')}`, 'HIGH'), value: 1000.0 + sim.value });
    }
    if (!has('TOP') && !has('ONE_PIECE')) {
      const sim = this.best(['T_SHIRT', 'SHIRT', 'LONG_SLEEVE_TOP'], bases);
      if (sim) out.push({ gap: this.gap(sim, `You have no tops yet; ${this.phrase(sim.item)} would ${this.would(sim, 'be the most versatile start')}`, 'HIGH'), value: 1000.0 + sim.value });
    }
  }

  private weatherGaps(out: Scored[], bases: ClothingItem[][]) {
    const n = this.needs;
    if (!n) return;
    const temp = n.tempLabel(this.unit);
    const outers = this.wardrobe.filter((i) => itemSlot(i) === 'OUTERWEAR');
    const mids = this.wardrobe.filter((i) => itemSlot(i) === 'MID_LAYER');
    let warmOuterOk = true;
    if (n.band >= Band.COLD) warmOuterOk = outers.some((i) => i.warmth >= 4);
    else if (n.band === Band.CHILLY) warmOuterOk = outers.some((i) => i.warmth >= 3) || (outers.some((i) => i.warmth >= 2) && mids.some((i) => i.warmth >= 3));
    if (!warmOuterOk) {
      const cats: Category[] = n.band === Band.FREEZING || (n.wet && n.band >= Band.COLD) ? ['PUFFER', 'COAT'] : ['COAT', 'PUFFER'];
      const sim = this.best(cats, bases);
      if (sim) {
        const p: GapPriority = n.band >= Band.COLD ? 'HIGH' : 'MEDIUM';
        out.push({ gap: this.gap(sim, `Nothing you own is warm enough for ${temp}; ${this.phrase(sim.item)} would ${this.would(sim, 'fix that')}`, p), value: 500.0 + sim.value });
      }
    }
    if (n.band >= Band.COOL && !mids.some((i) => i.warmth >= 3) && !outers.some((i) => i.warmth >= 3)) {
      const sim = this.best(['SWEATER', 'CARDIGAN'], bases);
      if (sim) out.push({ gap: this.gap(sim, `You have no warm mid layer for ${temp}; ${this.phrase(sim.item)} would ${this.would(sim, 'fill that gap')}`, 'MEDIUM'), value: 400.0 + sim.value });
    }
    if (n.wet && !outers.some((i) => i.waterResistant)) {
      const sim = this.best(['RAINCOAT'], bases);
      if (sim) {
        const raining = n.weather.isRaining || ['DRIZZLE', 'RAIN', 'SNOW', 'THUNDERSTORM'].includes(n.weather.condition);
        out.push({ gap: this.gap(sim, `Nothing you own keeps the rain off; ${this.phrase(sim.item)} would ${this.would(sim, 'fix that')}`, raining ? 'HIGH' : 'MEDIUM'), value: 450.0 + sim.value });
      }
    }
    // With no shoes at all, the structural gap already covers it.
    if (n.wet && this.wardrobe.some((i) => itemSlot(i) === 'SHOES') && !this.wardrobe.some((i) => itemSlot(i) === 'SHOES' && i.waterResistant && !looksDelicate(i))) {
      const sim = this.best(['BOOTS'], bases);
      if (sim) {
        const reason = this.withExtra(`None of your shoes are water-resistant; ${this.phrase(sim.item)} would handle the rain`, this.reach(sim));
        out.push({ gap: this.gap(sim, reason, 'MEDIUM'), value: 420.0 + sim.value });
      }
    }
    if (n.band >= Band.COLD && !this.wardrobe.some((i) => WARM_ACCESSORIES.has(i.category))) {
      const sim = this.best(['SCARF', 'BEANIE'], bases);
      if (sim) {
        const reason = this.withExtra(`No scarf, beanie or gloves for ${temp}; ${this.phrase(sim.item)} would add warmth`, this.reach(sim));
        out.push({ gap: this.gap(sim, reason, 'LOW'), value: 200.0 + sim.value });
      }
    }
    if (n.band <= Band.WARM && n.dressTempC >= 24) {
      const lightBottom = this.wardrobe.some(
        (i) => (itemSlot(i) === 'BOTTOM' && (i.warmth <= 1 || i.category === 'SHORTS' || i.category === 'SKIRT')) || (itemSlot(i) === 'ONE_PIECE' && i.warmth <= 2),
      );
      if (!lightBottom) {
        const sim = this.best(['SHORTS', 'SKIRT'], bases);
        if (sim) out.push({ gap: this.gap(sim, `Nothing light enough on the bottom half for ${temp}; ${this.phrase(sim.item)} would ${this.would(sim, 'keep you cool')}`, 'MEDIUM'), value: 400.0 + sim.value });
      }
      if (!this.wardrobe.some((i) => itemSlot(i) === 'TOP' && i.warmth <= 1) && !this.wardrobe.some((i) => itemSlot(i) === 'ONE_PIECE')) {
        const sim = this.best(['T_SHIRT'], bases);
        if (sim) out.push({ gap: this.gap(sim, `No light tops for ${temp}; ${this.phrase(sim.item)} would ${this.would(sim, 'keep you cool')}`, 'MEDIUM'), value: 400.0 + sim.value });
      }
    }
  }

  private versatility(out: Scored[], bases: ClothingItem[][]) {
    if (bases.length === 0) return;
    const usedSlots = new Set(out.map((s) => itemSlot(newItem({ category: s.gap.category }))));
    const usedNames = new Set(out.map((s) => s.gap.color.name));
    const sims: Sim[] = [];
    for (const cat of VERSATILITY_CATEGORIES) {
      if (usedSlots.has(itemSlot(newItem({ category: cat })))) continue;
      for (const colour of this.coloursFor(cat)) {
        if (this.owns(cat, colour)) continue;
        const h = this.hypothetical(cat, colour);
        if (this.needs && this.needs.itemFactor(h) < 0.8) continue;
        const sim = this.simulate(h, bases);
        if (sim.works >= 2 || sim.lift >= 3) sims.push(sim);
      }
    }
    let count = 0;
    for (const sim of [...sims].sort((a, b) => b.value - a.value)) {
      if (count >= 3) break;
      const name = A.nameOf(dominantColor(sim.item)!);
      if (usedSlots.has(itemSlot(sim.item)) || usedNames.has(name)) continue;
      const reason = this.versatilityReason(sim);
      if (reason == null) continue;
      usedSlots.add(itemSlot(sim.item));
      usedNames.add(name);
      const share = sim.n > 0 ? sim.works / sim.n : 0.0;
      out.push({ gap: this.gap(sim, reason, share >= 0.4 ? 'MEDIUM' : 'LOW'), value: sim.value });
      count++;
    }
  }

  private versatilityReason(sim: Sim): string | null {
    const head = capFirst(this.phrase(sim.item));
    const r = this.reach(sim);
    if (r == null) return null;
    return this.withExtra(`${head} would ${r}`, this.extraClause(sim.item));
  }

  private extraClause(item: ClothingItem): string | null {
    const colour = dominantColor(item);
    if (colour == null) return null;
    const n = this.needs;
    const slot = itemSlot(item);
    if (n) {
      if (slot === 'OUTERWEAR' && item.warmth >= 4 && n.isColdish) return `keep you warm at ${n.tempLabel(this.unit)}`;
      if (slot === 'OUTERWEAR' && item.waterResistant && n.wet) return 'keep you dry in the rain';
      if (slot === 'MID_LAYER' && n.band >= Band.COOL) return `add warmth at ${n.tempLabel(this.unit)}`;
    }
    if (this.profile.favoriteColors.some((f) => distance(f, colour) < FAV_RADIUS)) return `bring in your favourite ${A.nameOf(colour)}`;
    if (FACE_SLOTS.has(slot) || item.category === 'SCARF') {
      const fit = this.scorer.skinFit(colour);
      if (fit != null && fit >= 0.72) {
        if (this.scorer.undertone === 'WARM') return 'suit your warm undertone';
        if (this.scorer.undertone === 'COOL') return 'suit your cool undertone';
        return 'suit your colouring';
      }
    }
    return null;
  }

  // ------------------------------------------------------------ per outfit

  outfitGaps(outfit: Outfit): GapSuggestion[] {
    const items = outfit.items;
    if (items.length === 0) return [];
    const out: Scored[] = [];
    const baseTotal = this.scorer.evaluate(items).total;
    const add = (sim: Sim, reason: string, p: GapPriority, rank: number) => {
      out.push({ gap: { category: sim.item.category, color: this.named(dominantColor(sim.item)!), reason, priority: p, completesOutfit: outfit }, value: rank });
    };
    const offer = (cats: Category[], cb: (sim: Sim, ownedBest: number | null) => void) => {
      const r = this.bestForOutfit(cats, items);
      if (r) cb(r[0], r[1]);
    };
    const missing = new Set(missingSlots(outfit));
    if (missing.has('SHOES')) {
      offer(this.shoeCategoriesFor(items), (sim, ob) => {
        if (ob == null || sim.value > ob + 2) add(sim, `${capFirst(this.phrase(sim.item))} would finish this outfit${this.echo(sim.item, items)}`, ob == null ? 'HIGH' : 'MEDIUM', 1000.0);
      });
    }
    if (missing.has('BOTTOM') && !missing.has('TOP')) {
      offer(this.bottomCategoriesFor(items), (sim, ob) => {
        if (ob == null || sim.value > ob + 2) add(sim, `${capFirst(this.phrase(sim.item))} would complete this outfit${this.echo(sim.item, items)}`, ob == null ? 'HIGH' : 'MEDIUM', 990.0);
      });
    }
    if (missing.has('TOP') && !missing.has('BOTTOM')) {
      offer(['T_SHIRT', 'SHIRT', 'LONG_SLEEVE_TOP'], (sim, ob) => {
        if (ob == null || sim.value > ob + 2) add(sim, `${capFirst(this.phrase(sim.item))} would complete this outfit${this.echo(sim.item, items)}`, ob == null ? 'HIGH' : 'MEDIUM', 980.0);
      });
    }
    const n = this.needs;
    if (n) {
      const temp = n.tempLabel(this.unit);
      const outer = items.find((i) => itemSlot(i) === 'OUTERWEAR');
      const mid = items.find((i) => itemSlot(i) === 'MID_LAYER');
      const tooCold = n.outfitWarmth(items) < n.targetWarmth - (2.5 + 0.12 * n.targetWarmth) * 0.6;
      if (n.isColdish && (!outer || outer.warmth <= 2) && tooCold) {
        offer(['COAT', 'PUFFER'], (sim, ob) => {
          if (ob == null || sim.value > ob + 2) add(sim, `${capFirst(this.phrase(sim.item))} would make this warm enough for ${temp}`, n.needsOuterwear ? 'HIGH' : 'MEDIUM', 900.0);
        });
      } else if (n.band >= Band.COOL && !mid && tooCold) {
        offer(['SWEATER', 'CARDIGAN'], (sim, ob) => {
          if (ob == null || sim.value > ob + 2) add(sim, `${capFirst(this.phrase(sim.item))} would add the warmth this needs at ${temp}`, 'MEDIUM', 850.0);
        });
      }
      if (n.wet && n.dressTempC < 24 && (!outer || !outer.waterResistant) && !(n.isColdish && !outer && tooCold)) {
        offer(['RAINCOAT'], (sim, ob) => {
          if (ob == null || sim.value > ob + 2) add(sim, `${capFirst(this.phrase(sim.item))} would keep this outfit dry in the rain`, 'MEDIUM', 800.0);
        });
      }
      const shoes = items.find((i) => itemSlot(i) === 'SHOES');
      if (n.wet && shoes && (!shoes.waterResistant || looksDelicate(shoes))) {
        offer(['BOOTS'], (sim, ob) => {
          if (ob == null || sim.value > ob + 2)
            add(sim, `${capFirst(this.phrase(sim.item))} would cope with the wet better than the ${Labels.label(shoes, A.nameOf)}`, 'MEDIUM', 780.0);
        });
      }
    }
    if (isComplete(outfit) || items.length >= 2) {
      offer(['SCARF', 'BELT', 'BAG'], (sim, ob) => {
        const gain = sim.value - baseTotal;
        if (gain >= 1.0 && (ob == null || sim.value > ob + 1)) add(sim, this.accentReason(sim.item, items), 'LOW', 100.0 + gain);
      });
    }
    return this.finalise(out, Number.MAX_SAFE_INTEGER);
  }

  private accentReason(item: ClothingItem, items: ClothingItem[]): string {
    const colour = dominantColor(item)!;
    const head = capFirst(this.phrase(item));
    const echoed = items.find(
      (o) => o.colors.slice(1).some((c) => distance(c.argb, colour) < 0.1) || (o.colors.length > 0 && distance(dominantColor(o)!, colour) < 0.1),
    );
    const t15 = Math.fround(0.15);
    const allNeutral = items.flatMap((i) => i.colors).filter((c) => c.proportion >= t15).every((c) => isNeutralLab(lab(c.argb)));
    const pop = allNeutral && !isNeutralLab(lab(colour)); // a black belt is not a pop of colour
    const fit = this.scorer.skinFit(colour);
    if (echoed) return `${head} would pick up the ${A.nameOf(colour)} in your ${Labels.label(echoed, A.nameOf)} and tie the outfit together`;
    if (pop && item.category === 'SCARF' && fit != null && fit >= 0.65) return `${head} would add a flattering pop of colour to this neutral outfit`;
    if (pop) return `${head} would add a pop of colour to this neutral outfit`;
    const names = [...new Set(items.filter((i) => itemSlot(i) !== 'ACCESSORY' && i.colors.length > 0).map((i) => A.nameOf(dominantColor(i)!)))].slice(0, 2);
    return names.length === 2 ? `${head} would bridge the ${names[0]} and ${names[1]}` : `${head} would pull the colours together`;
  }

  private echo(item: ClothingItem, items: ClothingItem[]): string {
    const colour = dominantColor(item);
    if (colour == null) return '';
    const other = items.find((o) => o.colors.some((c) => distance(c.argb, colour) < 0.08));
    if (!other) return '';
    return `, echoing the ${A.nameOf(colour)} in your ${Labels.label(other, A.nameOf)}`;
  }

  // ------------------------------------------------------------ simulation

  private baseOutfits(): ClothingItem[][] {
    const cands = new OutfitSearch(this.scorer, this.wardrobe, null, true, false).run();
    const sensible = cands.filter((c) => c.items.some((i) => BODY_SLOTS.has(itemSlot(i))));
    return Diversity.select(sensible.slice(0, 90), BASE_COUNT, null, this.scorer).map((c) => c.items);
  }

  private total(items: ClothingItem[]): number {
    let v = this.baseTotals.get(items);
    if (v === undefined) {
      v = this.scorer.evaluate(items).total;
      this.baseTotals.set(items, v);
    }
    return v;
  }

  private place(h: ClothingItem, base: ClothingItem[]): ClothingItem[] | null {
    const hs = itemSlot(h);
    if (hs === 'TOP' || hs === 'BOTTOM') {
      if (base.some((i) => itemSlot(i) === 'ONE_PIECE')) return null;
      return [...base.filter((i) => itemSlot(i) !== hs), h];
    }
    if (hs === 'ONE_PIECE') return [...base.filter((i) => !['TOP', 'BOTTOM', 'ONE_PIECE'].includes(itemSlot(i))), h];
    if (hs === 'ACCESSORY') return [...base.filter((i) => i.category !== h.category), h];
    return [...base.filter((i) => itemSlot(i) !== hs), h];
  }

  private simulate(h: ClothingItem, bases: ClothingItem[][]): Sim {
    let works = 0;
    let lift = 0;
    let n = 0;
    let best: ClothingItem[] | null = null;
    let bestTotal = -1.0;
    const seen = new Set<string>();
    const partnerScore = new Map<ClothingItem, number>();
    for (const b of bases) {
      const v = this.place(h, b);
      if (!v) continue;
      const key = idsKey(v);
      if (seen.has(key)) continue;
      seen.add(key);
      const c = this.scorer.evaluate(v);
      n++;
      lift += Math.max(0.0, c.total - this.total(b));
      if (c.total >= GOOD_TOTAL && c.total >= this.total(b) - 3 && (c.harmony ?? 1.0) >= GOOD_HARMONY) {
        works++;
        for (const it of v) {
          if (it !== h && PARTNER_SLOTS.has(itemSlot(it)) && itemSlot(it) !== itemSlot(h)) {
            partnerScore.set(it, Math.max(partnerScore.get(it) ?? 0.0, c.total));
          }
        }
      }
      if (c.total > bestTotal) {
        bestTotal = c.total;
        best = v;
      }
    }
    // Ties keep insertion order, as in Kotlin (LinkedHashMap).
    const partners = [...partnerScore.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
    const avgLift = n > 0 ? lift / n : 0.0;
    const owned = this.wardrobe.filter((i) => i.category === h.category).length;
    let value = (works * (1 + avgLift / 20) + avgLift * 0.3) / (1 + 0.25 * owned);
    const colour = dominantColor(h)!;
    if (FACE_SLOTS.has(itemSlot(h)) || h.category === 'SCARF') {
      const f = this.scorer.skinFit(colour);
      if (f != null) value += (f - 0.5) * 3;
    }
    if (this.profile.favoriteColors.some((f) => distance(f, colour) < FAV_RADIUS)) value += 1.0;
    return { item: h, works, lift: avgLift, value, best, n, partners };
  }

  pairCount(h: ClothingItem): [number, number] | null {
    const hs = itemSlot(h);
    const partnerSlot: Slot | null = hs === 'TOP' ? 'BOTTOM' : hs === 'BOTTOM' ? 'TOP' : null;
    if (!partnerSlot) return null;
    const partners = this.wardrobe.filter((i) => itemSlot(i) === partnerSlot);
    if (partners.length === 0) return null;
    const shoes = this.wardrobe.filter((i) => itemSlot(i) === 'SHOES').slice(0, 10);
    const good = partners.filter((p) => {
      const options = shoes.length === 0 ? [[h, p]] : shoes.map((s) => [h, p, s]);
      return options.some((o) => {
        const c = this.scorer.evaluate(o);
        return (c.harmony ?? 0.0) >= GOOD_HARMONY && (c.formality ?? 1.0) >= 0.7;
      });
    }).length;
    return [good, partners.length];
  }

  ownedNames(partners: ClothingItem[], suggested: ClothingItem): string | null {
    const colour = dominantColor(suggested);
    const colourName = colour != null ? A.nameOf(colour) : null;
    const labels = [
      ...new Set(
        partners
          .filter((p) => {
            const pc = dominantColor(p);
            return colour == null || pc == null || (A.nameOf(pc) !== colourName && distance(pc, colour) >= SAME_COLOUR_RADIUS);
          })
          .map((p) => Labels.label(p, A.nameOf)),
      ),
    ].slice(0, 2);
    return labels.length === 0 ? null : 'your ' + Labels.list(labels);
  }

  private shareWords(works: number, n: number): string | null {
    if (n <= 0 || works <= 0) return null;
    const share = works / n;
    if (share >= 0.8) return 'almost all of your outfits';
    if (share >= 0.6) return 'most of your outfits';
    if (share >= 0.4) return 'about half of your outfits';
    if (share >= 0.2) return 'some of your outfits';
    return 'a few of your outfits';
  }

  private reach(sim: Sim): string | null {
    const names = this.ownedNames(sim.partners, sim.item);
    const pc = this.pairCount(sim.item);
    if (pc) {
      const [good, total] = pc;
      if (good >= 1) {
        if (total === 1) {
          // "all 1 of your tops" reads badly: name the garment instead.
          const only = this.wardrobe.find((i) => itemSlot(i) === (itemSlot(sim.item) === 'TOP' ? 'BOTTOM' : 'TOP'))!;
          return 'pair well with ' + (this.ownedNames([only], sim.item) ?? `your only ${Labels.noun(kindOf(only))}`);
        }
        const noun = itemSlot(sim.item) === 'TOP' ? 'bottoms' : 'tops';
        const countText = good === total ? `all ${total} of your ${noun}` : `${good} of your ${total} ${noun}`;
        return `pair well with ${countText}` + (names ? `, including ${names}` : '');
      }
    }
    const share = this.shareWords(sim.works, sim.n);
    if (share == null) return names ? `go with ${names}` : null;
    return `go with ${share}` + (names ? `, including ${names}` : '');
  }

  private best(categories: Category[], bases: ClothingItem[][]): Sim | null {
    let best: Sim | null = null;
    for (const cat of categories) {
      for (const colour of this.coloursFor(cat)) {
        if (this.owns(cat, colour)) continue;
        const sim = this.simulate(this.hypothetical(cat, colour), bases);
        if (best == null || sim.value > best.value) best = sim;
      }
    }
    return best;
  }

  private bestForOutfit(categories: Category[], items: ClothingItem[]): [Sim, number | null] | null {
    let best: Sim | null = null;
    for (const cat of categories) {
      for (const colour of this.coloursFor(cat)) {
        if (this.owns(cat, colour) || items.some((i) => i.category === cat && i.colors.length > 0 && distance(dominantColor(i)!, colour) < OWNED_RADIUS)) continue;
        const h = this.hypothetical(cat, colour);
        const v = this.place(h, items);
        if (!v) continue;
        const t = this.scorer.evaluate(v).total;
        if (best == null || t > best.value) best = { item: h, works: 1, lift: 0, value: t, best: v, n: 0, partners: [] };
      }
    }
    if (!best) return null;
    const slot = itemSlot(best.item);
    const owned = this.wardrobe.filter((w) => {
      const sameNeed = slot === 'ACCESSORY' ? categories.includes(w.category) : itemSlot(w) === slot;
      return sameNeed && !items.some((i) => sameItem(i, w)) && this.categoryQualifies(w, categories);
    });
    let ownedBest: number | null = null;
    for (const w of owned) {
      const p = this.place(w, items);
      if (!p) continue;
      const t = this.scorer.evaluate(p).total;
      if (ownedBest == null || t > ownedBest) ownedBest = t;
    }
    return [best, ownedBest];
  }

  private categoryQualifies(item: ClothingItem, categories: Category[]): boolean {
    if (categories.includes('RAINCOAT')) return item.waterResistant && itemSlot(item) === 'OUTERWEAR';
    if (categories.includes('BOOTS') && categories.length === 1) return item.waterResistant && !looksDelicate(item);
    if (categories.includes('COAT')) return item.warmth >= 4;
    if (categories.includes('SWEATER')) return item.warmth >= 3;
    return true;
  }

  private hypothetical(cat: Category, colour: number): ClothingItem {
    return newItem({ id: this.nextId--, category: cat, colors: [itemColor(colour, 1)] });
  }

  private names(...n: string[]): number[] {
    return n.map((x) => byName(x).argb);
  }

  private coloursFor(cat: Category): number[] {
    const accents = [...this.palette, ...this.profile.favoriteColors];
    const N = this.names.bind(this);
    let list: number[];
    switch (cat) {
      case 'JEANS': list = N('denim blue', 'light denim', 'dark denim', 'black', 'grey', 'white'); break;
      case 'TROUSERS': list = N('navy', 'charcoal', 'black', 'grey', 'camel', 'stone', 'olive'); break;
      case 'CHINOS': list = N('khaki', 'stone', 'navy', 'olive', 'beige', 'tan', 'white'); break;
      case 'SHORTS': list = N('khaki', 'navy', 'stone', 'denim blue', 'olive', 'white', 'black'); break;
      case 'SKIRT': case 'LEGGINGS': list = [...N('black', 'navy', 'camel', 'denim blue', 'grey'), ...accents]; break;
      case 'T_SHIRT': case 'LONG_SLEEVE_TOP': case 'TANK_TOP': case 'POLO':
        list = [...N('white', 'off-white', 'black', 'grey', 'navy'), ...accents]; break;
      case 'SHIRT': list = [...N('white', 'light blue', 'off-white', 'navy', 'denim blue', 'olive'), ...accents]; break;
      case 'BLOUSE': list = [...N('white', 'ivory', 'black', 'navy'), ...accents]; break;
      case 'SWEATER': case 'CARDIGAN':
        list = [...N('navy', 'grey', 'charcoal', 'camel', 'cream', 'black', 'olive', 'burgundy'), ...accents]; break;
      case 'HOODIE': list = N('grey', 'navy', 'black', 'olive', 'white'); break;
      case 'BLAZER': list = N('navy', 'charcoal', 'black', 'camel', 'grey'); break;
      case 'COAT': list = N('camel', 'navy', 'charcoal', 'black', 'grey', 'olive', 'chocolate brown', 'burgundy', 'beige'); break;
      case 'PUFFER': list = N('black', 'navy', 'olive', 'charcoal', 'beige', 'burgundy'); break;
      case 'RAINCOAT': list = N('navy', 'olive', 'black', 'beige', 'khaki', 'yellow'); break;
      case 'LIGHT_JACKET': list = N('denim blue', 'light denim', 'olive', 'khaki', 'navy', 'black', 'tan'); break;
      case 'LEATHER_JACKET': list = N('black', 'brown', 'cognac'); break;
      case 'SNEAKERS': list = N('white', 'off-white', 'black', 'grey', 'navy'); break;
      case 'BOOTS': list = N('brown', 'chocolate brown', 'black', 'cognac', 'tan'); break;
      case 'LOAFERS': list = N('brown', 'black', 'cognac', 'burgundy', 'tan'); break;
      case 'DRESS_SHOES': list = N('black', 'brown', 'chocolate brown', 'cognac', 'burgundy'); break;
      case 'SANDALS': list = N('tan', 'brown', 'black', 'white'); break;
      case 'HEELS': list = N('black', 'beige', 'burgundy'); break;
      case 'SCARF': list = [...accents, ...N('camel', 'grey', 'navy', 'burgundy')]; break;
      case 'BEANIE': case 'GLOVES': list = [...N('grey', 'navy', 'black', 'camel', 'burgundy', 'olive'), ...this.palette]; break;
      case 'BELT': list = N('brown', 'black', 'cognac', 'tan'); break;
      case 'BAG': list = N('cognac', 'black', 'tan', 'brown', 'burgundy'); break;
      case 'HAT': list = N('navy', 'black', 'camel', 'stone'); break;
      case 'DRESS': case 'JUMPSUIT': list = [...N('black', 'navy'), ...accents]; break;
    }
    const out: number[] = [];
    for (const c of list) {
      if (this.isAvoided(c)) continue;
      if (!out.some((o) => distance(o, c) < 0.04)) out.push(c);
    }
    return out;
  }

  private shoeCategoriesFor(items: ClothingItem[]): Category[] {
    const n = this.needs;
    let level = avg(items.filter((i) => itemSlot(i) !== 'SHOES' && itemSlot(i) !== 'ACCESSORY').map((i) => formalityLevel(i.formality)));
    if (Number.isNaN(level)) level = 0.0;
    const out: Category[] = [];
    if (n && (n.wet || n.band >= Band.CHILLY)) out.push('BOOTS');
    if (level >= 1.5) out.push('DRESS_SHOES', 'LOAFERS');
    else if (level >= 0.75) out.push('LOAFERS', 'SNEAKERS', 'BOOTS');
    else out.push('SNEAKERS', 'BOOTS');
    if (n && n.dressTempC >= 24 && !n.wet) out.push('SANDALS');
    return [...new Set(out)];
  }

  private bottomCategoriesFor(items: ClothingItem[]): Category[] {
    const level = avg(items.filter((i) => itemSlot(i) !== 'SHOES' && itemSlot(i) !== 'ACCESSORY').map((i) => formalityLevel(i.formality)));
    const hot = this.needs != null && this.needs.dressTempC >= 24;
    if (hot) return ['SHORTS', 'CHINOS', 'SKIRT'];
    if (level >= 1.5) return ['TROUSERS'];
    if (level >= 0.75) return ['CHINOS', 'TROUSERS', 'JEANS'];
    return ['JEANS', 'CHINOS'];
  }

  private isAvoided(argb: number): boolean {
    const l = lab(argb);
    return this.avoided.some((a) => labDistance(a, l) < AVOID_RADIUS);
  }

  owns(cat: Category, argb: number): boolean {
    return this.wardrobe.some((i) => i.category === cat && i.colors.length > 0 && distance(dominantColor(i)!, argb) < OWNED_RADIUS);
  }

  private named(argb: number): NamedColor {
    return { argb: argb >>> 0, name: A.nameOf(argb) };
  }

  private phrase(item: ClothingItem) {
    return Labels.withArticle(A.nameOf(dominantColor(item)!), item.category);
  }

  private gap(sim: Sim, reason: string, p: GapPriority): GapSuggestion {
    return { category: sim.item.category, color: this.named(dominantColor(sim.item)!), reason, priority: p, completesOutfit: null };
  }

  private finalise(list: Scored[], limit: number): GapSuggestion[] {
    const seen = new Set<string>();
    const seenCat = new Set<Category>();
    return [...list]
      .sort((a, b) => PRIORITIES.indexOf(a.gap.priority) - PRIORITIES.indexOf(b.gap.priority) || b.value - a.value)
      .filter((s) => {
        const k = `${s.gap.category}-${s.gap.color.name}`;
        if (seen.has(k)) return false;
        seen.add(k);
        if (seenCat.has(s.gap.category)) return false;
        seenCat.add(s.gap.category);
        return true;
      })
      .slice(0, limit)
      .map((s) => s.gap);
  }
}

export { makeOutfit };
