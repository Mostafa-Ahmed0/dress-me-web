// Without weather, the time of year keeps shorts off the top in January.
import { describe, expect, it } from 'vitest';
import { newItem, type Category, type Season } from '../src/engine/model';
import { seasonAt, seasonPenalty } from '../src/ui/season';

const piece = (category: Category, seasons: Season[] = []) => newItem({ category, seasons });
const at = (month: number, zone: string) => seasonAt(new Date(Date.UTC(2027, month - 1, 15)), zone);

describe('the time of year', () => {
  it('is known where clocks change, on both halves of the earth', () => {
    expect([at(1, 'Europe/Berlin'), at(4, 'Europe/Berlin'), at(7, 'Europe/Berlin'), at(10, 'Europe/Dublin')]).toEqual(['WINTER', 'SPRING', 'SUMMER', 'AUTUMN']);
    expect([at(1, 'Australia/Sydney'), at(7, 'Australia/Sydney')]).toEqual(['SUMMER', 'WINTER']);
  });
  it('is not guessed elsewhere, such as in the tropics', () => {
    expect([at(1, 'Asia/Singapore'), at(7, 'America/Bogota')]).toEqual([null, null]);
  });
});

describe('what it does to the order', () => {
  it('moves summer clothes down in winter and winter clothes in summer', () => {
    expect(seasonPenalty([piece('T_SHIRT'), piece('SHORTS')], 'WINTER')).toBeGreaterThan(8);
    expect(seasonPenalty([piece('SHIRT'), piece('JEANS'), piece('COAT')], 'WINTER')).toBe(0);
    expect(seasonPenalty([piece('SHIRT'), piece('JEANS'), piece('PUFFER')], 'SUMMER')).toBeGreaterThan(8);
    expect(seasonPenalty([piece('T_SHIRT'), piece('SHORTS')], 'SUMMER')).toBe(0);
  });
  it('goes by what the user said about a piece', () => {
    expect(seasonPenalty([piece('SHIRT', ['SUMMER'])], 'WINTER')).toBeGreaterThan(0);
    expect(seasonPenalty([piece('SHORTS', ['WINTER', 'SUMMER'])], 'WINTER')).toBe(0);
  });
  it('leaves spring, autumn and unknown places alone', () => {
    for (const s of ['SPRING', 'AUTUMN', null] as const) expect(seasonPenalty([piece('SHORTS'), piece('PUFFER')], s)).toBe(0);
  });
});
