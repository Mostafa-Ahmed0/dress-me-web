import { describe, expect, it } from 'vitest';
import { itemColor, type ClothingItem } from '../src/engine/model';
import { wardrobe } from './fixtures';
import { directionOf, roomColour } from '../src/ui/motion';

const wearing = (...argb: number[]): ClothingItem[] => argb.map((c, i) => ({ ...wardrobe[i], colors: [itemColor(c, 0.9), itemColor(0xffff0000, 0.1)] }));

describe('movement between screens', () => {
  it('knows tabs, going deeper and coming back', () => {
    expect(directionOf('today', 'plan', false)).toBe('tab');
    expect(directionOf('wardrobe', 'item/3', false)).toBe('forward');
    expect(directionOf('item/3', 'match/3', false)).toBe('forward');
    expect(directionOf('match/3', 'item/3', true)).toBe('back');
    expect(directionOf('add', 'wardrobe', false)).toBe('back');
  });
});

describe('the colour of the room', () => {
  it('is the liveliest main colour of the outfit, and none without colours', () => {
    expect(roomColour(wearing(0xffffffff, 0xff6d1f2e, 0xff111111))).toBe(0xff6d1f2e);
    expect(roomColour([{ ...wardrobe[0], colors: [] }])).toBeNull();
    expect(roomColour([])).toBeNull();
  });
});
