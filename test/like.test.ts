// On the wish list: what the user already has that is much like it.
import { describe, expect, it } from 'vitest';
import { newItem, type Category, type ClothingItem } from '../src/engine/model';
import { alike, alikeText } from '../src/ui/like';

let id = 0;
const piece = (category: Category, argb: number | null, more: Partial<ClothingItem> = {}) =>
  newItem({ id: ++id, category, colors: argb == null ? [] : [{ argb: argb | 0, proportion: 1 }], ...more });
const BLACK = 0xff1c1c1e, NEAR_BLACK = 0xff232326, GREY = 0xff8a8d91, NAVY = 0xff1f2a44;

describe('what one has already', () => {
  const wish = piece('DRESS', BLACK);
  it('is of the same kind and nearly the same colour', () => {
    const same = piece('DRESS', NEAR_BLACK);
    expect(alike(wish, [piece('DRESS', GREY), same, piece('SKIRT', BLACK), piece('DRESS', NAVY), piece('DRESS', null)])).toEqual([same]);
  });
  it('is not a striped one for a plain one', () => {
    expect(alike(wish, [piece('DRESS', BLACK, { pattern: 'STRIPED' })])).toEqual([]);
  });
  it('counts what is in the wash too, but not the piece itself', () => {
    const away = piece('DRESS', BLACK, { away: true });
    expect(alike(wish, [wish, away])).toEqual([away]);
  });
  it('is nothing for a wish without a colour', () => {
    expect(alike(piece('DRESS', null), [piece('DRESS', null)])).toEqual([]);
  });
  it('is said in words', () => {
    expect([0, 1, 3].map(alikeText)).toEqual([null, 'You have one like it', 'You have 3 like it']);
  });
});
