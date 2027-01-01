// A look from a picture, put together from one's own clothes.
import { describe, expect, it } from 'vitest';
import { newItem, type Category, type ClothingItem } from '../src/engine/model';
import { closest, nextPart, piecesOf, withPart } from '../src/ui/copyLook';

let id = 0;
const piece = (category: Category, ...colours: [number, number][]) =>
  newItem({ id: ++id, category, colors: colours.map(([argb, proportion]) => ({ argb: argb | 0, proportion })) });
const WHITE = 0xfff4f4f2 | 0, NAVY = 0xff1f2a44 | 0, TAN = 0xffc9ab80 | 0, RED = 0xffb3202a | 0, BLACK = 0xff1c1c1e | 0;

describe('a look from a picture', () => {
  const [white, navy, striped, jumper] = [piece('T_SHIRT', [WHITE, 1]), piece('SHIRT', [NAVY, 1]), piece('T_SHIRT', [WHITE, 0.6], [NAVY, 0.4]), piece('SWEATER', [RED, 1])];
  const [chinos, jeans, shoes, dress, coat] = [piece('CHINOS', [TAN, 1]), piece('JEANS', [NAVY, 1]), piece('SNEAKERS', [WHITE, 1]), piece('DRESS', [BLACK, 1]), piece('COAT', [TAN, 1])];
  const all: ClothingItem[] = [white, navy, striped, jumper, chinos, jeans, shoes, dress, coat];

  it('is made of the pieces nearest in colour, of the kind that was tapped', () => {
    expect(closest('BOTTOM', TAN, all).map((c) => c.item)).toEqual([chinos, jeans]);
    expect(closest('TOP', NAVY, all)[0].item).toBe(navy);
    expect(closest('TOP', NAVY, all)[1].item, 'a stripe of it comes before none').toBe(striped);
    expect(closest('TOP', RED, all)[0].item, 'a jumper is a top too').toBe(jumper);
  });
  it('says when nothing is near', () => {
    expect(closest('BOTTOM', TAN, all)[0].near).toBe(true);
    expect(closest('BOTTOM', RED, all)[0].near).toBe(false);
  });
  it('asks for top, bottom and shoes in turn, and only for what one has', () => {
    expect(nextPart([], all)).toBe('TOP');
    let look = withPart([], 'TOP', WHITE, all);
    expect(nextPart(look, all)).toBe('BOTTOM');
    look = withPart(look, 'BOTTOM', TAN, all);
    expect(nextPart(look, all)).toBe('SHOES');
    expect(nextPart(look, all.filter((i) => i !== shoes))).toBeNull();
    look = withPart(look, 'SHOES', WHITE, all);
    expect(nextPart(look, all)).toBeNull();
    expect(piecesOf(look, all)).toEqual([white, chinos, shoes]);
  });
  it('has a dress or a top and a bottom', () => {
    const two = withPart(withPart([], 'TOP', WHITE, all), 'BOTTOM', TAN, all);
    const dressed = withPart(two, 'ONE_PIECE', BLACK, all);
    expect(piecesOf(dressed, all)).toEqual([dress]);
    expect(nextPart(dressed, all)).toBe('SHOES');
    expect(piecesOf(withPart(dressed, 'TOP', WHITE, all), all)).toEqual([white]);
  });
  it('does not take one jumper twice', () => {
    const look = withPart(withPart([], 'TOP', RED, all), 'MID_LAYER', RED, all);
    expect(piecesOf(look, all).filter((i) => i === jumper)).toHaveLength(1);
  });
});
