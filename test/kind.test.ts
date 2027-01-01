// The guess what is on a photo, from what the background remover sees (image/kind.ts), and what is made of it.
import { describe, expect, it } from 'vitest';
import { guessKind } from '../src/image/kind';
import { guessOf, groups, looksLabel, looksLike, looksText, sureKind, type Looks } from '../src/ui/looks';

const layer = (f: (c: number, y: number, x: number) => number) => Float32Array.from({ length: 64 * 20 * 20 }, (_, i) => f(Math.floor(i / 400), Math.floor(i / 20) % 20, i % 20));
const box = (top: number, bottom: number, left: number, right: number) =>
  Float32Array.from({ length: 320 * 320 }, (_, i) => (Math.floor(i / 320) >= top && Math.floor(i / 320) < bottom && i % 320 >= left && i % 320 < right ? 1 : 0));

describe('the guess', () => {
  it('comes out as where it was trained', () => {
    const a = guessKind(layer((c, y, x) => Math.sin(c * 1.7 + y * 0.3 - x * 0.2) * 0.5), box(40, 280, 80, 240), 0.75);
    expect(a?.is).toBe('t-shirt');
    expect(a?.chance).toBeCloseTo(0.9062, 2);
    const b = guessKind(layer((c, _, x) => Math.cos(c * 0.9 + x * 0.25) * 0.4), box(0, 320, 120, 200), 1);
    expect(b?.chance).toBeCloseTo(0.4327, 2);
  });
  it('is not made where nothing is on the photo', () => {
    expect(guessKind(layer(() => 0.1), box(0, 0, 0, 0), 1)).toBeNull();
  });
});

const denim = [{ argb: 0xff4f6d8f, proportion: 1 }], tan = [{ argb: 0xffc8a878, proportion: 1 }];
describe('what is made of it', () => {
  it('is a kind where the photo tells it, and only the part of the body where several would do', () => {
    expect(looksLike({ is: 't-shirt', chance: 0.9 }, tan)).toEqual({ slot: 'TOP', kind: 'T_SHIRT', sure: true });
    expect(looksLike({ is: 'shoes', chance: 0.9 }, tan)).toEqual({ slot: 'SHOES', kind: null, sure: true });
    expect(looksLike({ is: 'pants', chance: 0.9 }, tan)).toEqual({ slot: 'BOTTOM', kind: null, sure: true });
  });
  it('takes trousers in denim blue for jeans', () => {
    expect(guessOf(looksLike({ is: 'pants', chance: 0.9 }, denim))?.kind).toBe('JEANS');
  });
  it('is no guess where several pieces lie on the photo', () => {
    expect(looksLike({ is: 'shoes', chance: 0.9, pieces: 4 }, tan)).toBe('several');
    expect(looksLike({ is: 'shoes', chance: 0.9, pieces: 1 }, tan)).toMatchObject({ slot: 'SHOES' });
  });
  it('takes two shoes for a pair, also with room between them', () => {
    expect(looksLike({ is: 'shoes', chance: 0.9, pieces: 2 }, tan)).toMatchObject({ slot: 'SHOES' });
    expect(looksLike({ is: 'shoes', chance: 0.5, pieces: 2 }, tan)).toBe('several'); // it may be something else
  });
  it('is kept to itself when it would often be wrong', () => {
    expect(looksLike({ is: 'skirt', chance: 0.5 }, tan)).toBeNull();
    expect(guessOf(looksLike({ is: 'skirt', chance: 0.7 }, tan))?.sure).toBe(false);
    expect(looksLike(null, tan)).toBeNull();
  });
  it('sorts by itself only what it is sure of', () => {
    expect(sureKind({ slot: 'TOP', kind: 'T_SHIRT', sure: true })).toBe('T_SHIRT');
    expect(sureKind({ slot: 'TOP', kind: 'T_SHIRT', sure: false })).toBeNull();
    expect(sureKind({ slot: 'SHOES', kind: null, sure: true })).toBeNull();
    expect(sureKind(null)).toBeNull();
  });
  it('is said in plain words', () => {
    expect(looksText({ slot: 'TOP', kind: 'T_SHIRT', sure: true })).toBe('Looks like a T-shirt');
    expect(looksText({ slot: 'BOTTOM', kind: 'SHORTS', sure: true })).toBe('Looks like shorts');
    expect(looksText({ slot: 'BOTTOM', kind: null, sure: true })).toBe('Looks like trousers');
    expect(looksLabel({ slot: 'OUTERWEAR', kind: null, sure: true })).toBe('Jacket?'); // fits below a small photo
  });
  it('puts those together whose kind is still to be said', () => {
    const shoes: Looks = { slot: 'SHOES', kind: null, sure: true };
    const of = (id: string, looks?: Looks | null) => ({ id, looks });
    expect(groups([of('a', shoes), of('b', { slot: 'TOP', kind: 'T_SHIRT', sure: true }), of('c', shoes), of('d', { ...shoes, sure: false }), of('e', null), of('f'), of('g', { ...shoes, slot: 'TOP' })]))
      .toEqual([{ name: 'Shoes', ids: ['a', 'c'] }]);
  });
});
