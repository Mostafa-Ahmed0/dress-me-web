// A jumper or a hoodie is worn as a top by most people, with nothing of note beneath it.
import { describe, expect, it } from 'vitest';
import { outfitsAround, outfitsForWeather, scoreOutfit } from '../src/engine/engine';
import { emptyProfile, isComplete, itemSlot, makeOutfit, missingSlots, newItem, type Category, type ClothingItem } from '../src/engine/model';
import { planTrip } from '../src/engine/trip';
import { whatIf } from '../src/engine/whatif';
import { weather } from './fixtures';
import { Draft, emptyDraft } from '../src/ui/draft';
import { stillNeeded, whyNone } from '../src/ui/format';

let id = 0;
const piece = (category: Category, argb = 0xff1b2a41, o: Partial<ClothingItem> = {}) => newItem({ id: ++id, category, colors: [{ argb, proportion: 1 }], ...o });
const jumper = piece('SWEATER'), hoodie = piece('HOODIE', 0xff8a8d91), cardigan = piece('CARDIGAN', 0xffb99b6b), jeans = piece('JEANS', 0xff4a6a8e), shoes = piece('SNEAKERS', 0xfff8f8f6), tee = piece('T_SHIRT', 0xfff8f8f6);
const ctx = (t: number) => ({ profile: emptyProfile(), weather: weather(t), targetFormality: null, jumperAlone: true });
const kinds = (items: ClothingItem[]) => items.map((i) => i.category).sort();

describe('a jumper as the top', () => {
  it('makes a full outfit with a bottom and shoes; a cardigan or a blazer does not', () => {
    expect(isComplete(makeOutfit([jumper, jeans, shoes]))).toBe(true);
    expect(isComplete(makeOutfit([hoodie, jeans, shoes]))).toBe(true);
    expect(missingSlots(makeOutfit([cardigan, jeans, shoes]))).toEqual(['TOP']);
    expect(missingSlots(makeOutfit([piece('BLAZER'), jeans, shoes]))).toEqual(['TOP']);
    expect(missingSlots(makeOutfit([jumper, shoes]))).toEqual(['BOTTOM']);
  });
  it('is suggested, and scores as a full outfit', () => {
    const [best] = outfitsForWeather([jumper, jeans, shoes], ctx(12));
    expect(kinds(best.items)).toEqual(['JEANS', 'SNEAKERS', 'SWEATER']);
    expect(best.score.total).toBeGreaterThanOrEqual(75);
    const texts = scoreOutfit(best, ctx(16)).reasons.map((r) => r.text).join('; ');
    expect(texts).not.toMatch(/Needs|layer/);
  });
  it('goes around what one starts from, and never comes twice', () => {
    for (const anchor of [jumper, jeans, shoes]) {
      const found = outfitsAround(anchor, [jumper, hoodie, jeans, shoes, tee], ctx(12));
      expect(found.every((o) => isComplete(o) && o.items.includes(anchor))).toBe(true);
      expect(found.some((o) => !o.items.some((i) => itemSlot(i) === 'TOP'))).toBe(true);
      for (const o of found) expect(o.items.filter((i) => itemSlot(i) === 'MID_LAYER').length).toBeLessThanOrEqual(1);
    }
  });
  it('is too warm for a hot day, where the T-shirt comes first', () => {
    expect(kinds(outfitsForWeather([jumper, hoodie, jeans, shoes, tee], ctx(28))[0].items)).toEqual(['JEANS', 'SNEAKERS', 'T_SHIRT']);
  });
  it('counts when something new is weighed up', () => {
    expect(whatIf([jumper, shoes], emptyProfile(), 'JEANS', 0xff4a6a8e).added).toBe(1);
    expect(whatIf([jeans, shoes], emptyProfile(), 'SWEATER', 0xff1b2a41).added).toBe(1);
  });
  it('is not worn for days on end on a trip', () => {
    const own = [jumper, piece('SWEATER', 0xff8a8d91), piece('SWEATER', 0xfff4f4f0), jeans, shoes];
    const days = [1, 2, 3].map((d) => ({ date: `2027-01-0${d}`, weather: weather(12) }));
    const plan = planTrip(own, emptyProfile(), days, { style: 'FRESH', occasion: null });
    expect(new Set(plan.days.map((d) => d.outfit!.items.find((i) => i.category === 'SWEATER')!.id)).size).toBe(3);
  });
});

describe('what is said while there is no full outfit yet', () => {
  it('names what is missing, not what there already is', () => {
    expect(stillNeeded([])).toBe('Add a top and a bottom (or a dress) plus shoes.');
    expect(stillNeeded([jumper, shoes])).toBe('Add a bottom, for example jeans or a skirt.');
    expect(stillNeeded([tee])).toBe('Add a bottom and shoes.');
    expect(stillNeeded([jeans, shoes])).toBe('Add a top, for example a T-shirt or a jumper.');
    expect(stillNeeded([piece('DRESS'), tee])).toBe('Add shoes.');
    expect(stillNeeded([shoes])).toBe('Add a top and a bottom, or a dress.');
    expect(stillNeeded([tee, jeans, shoes])).toBeNull();
  });
  it('a piece that makes no outfit: says what is missing only if something is', () => {
    expect(whyNone([tee], 'JOGGERS')).toBe('It makes no full outfit yet. Add shoes.');
    expect(whyNone([piece('DRESS'), shoes], 'JOGGERS')).toBe('It makes no full outfit yet. Add a top, for example a T-shirt or a jumper.'); // a dress is not worn with them
    expect(whyNone([piece('DRESS'), shoes], 'GILET')).toMatch(/goes well/);
    expect(whyNone([tee, jeans, shoes], 'JOGGERS')).toBe('Nothing you own goes well enough with it. Another colour or kind may do better.');
  });
});

describe('trousers', () => {
  it('are not taken for those of a suit unless one says so', () => {
    const d = Draft.withCategory(emptyDraft(), 'TROUSERS');
    expect(d.formality).toBe('SMART_CASUAL');
    expect(Draft.withCategory({ ...d, formality: 'FORMAL', touched: ['FORMALITY'] }, 'TROUSERS').formality).toBe('FORMAL');
    expect(Draft.withCategory(emptyDraft(), 'DRESS_SHOES').formality).toBe('FORMAL');
    expect(whatIf([tee, shoes], emptyProfile(), 'TROUSERS', 0xff1c1c1e).added).toBe(1);
  });
});
