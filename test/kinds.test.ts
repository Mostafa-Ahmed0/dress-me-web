// Kinds that the engine does not tell apart: joggers count as trousers, but are called joggers.
import { describe, expect, it } from 'vitest';
import { Labels } from '../src/engine/scorer';
import { emptyProfile, kindOf, newItem, shortName, type Category, type Formality } from '../src/engine/model';
import { outfitsForWeather } from '../src/engine/engine';
import { Draft, emptyDraft } from '../src/ui/draft';
import { kindsIn, matchesSearch, titleOf } from '../src/ui/format';
import { alike } from '../src/ui/like';
import { lookOf } from '../src/ui/shopRules';

const grey = { argb: 0xff808080, proportion: 1 };
const joggers = { ...newItem({ id: 1, category: 'TROUSERS', colors: [grey] }), kind: 'JOGGERS' as const };
const trousers = newItem({ id: 2, category: 'TROUSERS', colors: [grey] });

describe('a kind within a category', () => {
  it('is offered with the others of its part of the body', () => {
    expect(kindsIn('BOTTOM')).toEqual(expect.arrayContaining(['TROUSERS', 'JOGGERS']));
    expect(kindsIn('OUTERWEAR')).toContain('GILET');
    expect(kindsIn('MID_LAYER')).toContain('WAISTCOAT');
    expect(kindsIn('ACCESSORY')).toContain('SUNGLASSES');
  });
  it('comes with its own warmth and dressiness, and counts as its category', () => {
    const d = Draft.withCategory(emptyDraft(), 'JOGGERS');
    expect(d).toMatchObject({ category: 'TROUSERS', kind: 'JOGGERS', warmth: 3, formality: 'CASUAL' });
    expect(Draft.toItem(d)).toMatchObject({ category: 'TROUSERS', kind: 'JOGGERS' });
  });
  it('is gone once another is chosen, in a way that other devices hear of', () => {
    const d = Draft.withCategory(Draft.from(joggers), 'JEANS');
    expect(Draft.applyTo(d, joggers)).toMatchObject({ category: 'JEANS', kind: '' });
    expect('kind' in Draft.applyTo(Draft.from(trousers), trousers)).toBe(false);
    expect(Draft.changes(Draft.from(joggers), joggers)).toBe(false);
  });
  it('does not count once an older device has changed the category', () => {
    expect(kindOf(joggers)).toBe('JOGGERS');
    expect(kindOf({ ...joggers, category: 'JEANS' })).toBe('JEANS');
    expect(kindOf({ ...joggers, kind: 'SPACESUIT' as never })).toBe('TROUSERS');
  });
  it('is what the piece is called', () => {
    expect(titleOf(joggers)).toBe('Grey joggers');
    expect(shortName('GILET')).toBe('gilet');
    expect(Labels.label(joggers, () => 'grey')).toBe('grey joggers');
    expect(Labels.be({ ...newItem({ category: 'BELT' }), kind: 'SUNGLASSES' })).toBe('are');
    expect(lookOf(joggers).kind).toBe('joggers');
  });
  it('is found by its own name and by that of its category', () => {
    expect(matchesSearch(joggers, 'joggers')).toBe(true);
    expect(matchesSearch(joggers, 'trousers')).toBe(true);
    expect(matchesSearch({ ...newItem({ category: 'BELT' }), kind: 'JEWELLERY' }, 'belt')).toBe(false);
  });
  it('is not much like another kind', () => {
    expect(alike(joggers, [trousers])).toEqual([]);
    expect(alike(joggers, [{ ...joggers, id: 3 }])).toHaveLength(1);
  });
  it('a tie is added to a shirt for something formal, never to a T-shirt', () => {
    const navy = { argb: 0xff1f2a44, proportion: 1 }, white = { argb: 0xffffffff, proportion: 1 };
    const wear = (top: Category) => [
      newItem({ id: 1, category: top, colors: [white], formality: 'FORMAL' }), newItem({ id: 2, category: 'TROUSERS', colors: [grey], formality: 'FORMAL' }),
      newItem({ id: 3, category: 'DRESS_SHOES', colors: [{ argb: 0xff000000, proportion: 1 }], formality: 'FORMAL' }),
      { ...newItem({ id: 4, category: 'BELT', colors: [navy], formality: 'FORMAL' }), kind: 'TIE' as const },
    ];
    const ties = (top: Category, targetFormality: Formality | null = 'FORMAL') => outfitsForWeather(wear(top), { profile: emptyProfile(), weather: null, targetFormality }, 10).map((o) => o.items.some((i) => i.id === 4));
    expect(ties('SHIRT')).toContain(true);
    expect(ties('SHIRT', null)).not.toContain(true);
    expect(ties('T_SHIRT').length).toBeGreaterThan(0);
    expect(ties('T_SHIRT')).not.toContain(true);
  });
  it('dungarees are bottoms, worn with a top', () => {
    expect(kindsIn('BOTTOM')).toContain('DUNGAREES');
    expect(Labels.be({ ...newItem({ category: 'JEANS' }), kind: 'DUNGAREES' })).toBe('are');
  });
});
