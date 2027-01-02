// "Copy a look": what is tapped on a picture of someone's outfit, and the own pieces that come nearest to it.
import { distance } from '../engine/color';
import { itemSlot, wornAlone, type ClothingItem, type ItemColor, type Slot } from '../engine/model';
import { canCutOut, splitPhoto } from '../image/cutoutClient';
import { guessOf, lookAt } from './looks';

/** Nearer than this, it passes for the same colour in another light. */
const NEAR = 0.13;
/** A colour that is only a part of the piece counts less. */
const PART_PENALTY = 0.15;

export interface Found { item: ClothingItem; near: boolean }
/** A kind of garment in the picture, its colour there, and the own piece taken for it. */
export interface Part { slot: Slot; argb: number; id: number | null }

/** Whether [i] can stand in for a garment of this kind; a jumper also for a top. */
const fits = (i: ClothingItem, slot: Slot) => itemSlot(i) === slot || (slot === 'TOP' && wornAlone(i));
const away = (i: ClothingItem, argb: number) => Math.min(...i.colors.map((c) => distance(argb, c.argb) + PART_PENALTY * (1 - Math.min(1, c.proportion))));

/** One's own pieces of this kind, the nearest in colour first. */
export function closest(slot: Slot, argb: number, items: ClothingItem[]): Found[] {
  return items.filter((i) => fits(i, slot) && i.colors.length > 0)
    .map((item) => ({ item, d: away(item, argb) }))
    .sort((a, b) => a.d - b.d)
    .map(({ item, d }) => ({ item, near: d < NEAR }));
}

export const slotsOf = (items: ClothingItem[]) => (['TOP', 'BOTTOM', 'ONE_PIECE', 'SHOES', 'MID_LAYER', 'OUTERWEAR', 'ACCESSORY'] as Slot[]).filter((s) => items.some((i) => fits(i, s)));

const INSTEAD: Partial<Record<Slot, Slot[]>> = { ONE_PIECE: ['TOP', 'BOTTOM'], TOP: ['ONE_PIECE'], BOTTOM: ['ONE_PIECE'] };
/** [look] with the garment of this kind, in place of an earlier one and of what is not worn with it. */
export function withPart(look: Part[], slot: Slot, argb: number, items: ClothingItem[]): Part[] {
  const rest = look.filter((p) => p.slot !== slot && !INSTEAD[slot]?.includes(p.slot));
  const taken = rest.map((p) => p.id);
  return [...rest, { slot, argb, id: closest(slot, argb, items).find((f) => !taken.includes(f.item.id))?.item.id ?? null }];
}

export type Spot = Pick<Part, 'slot' | 'argb'>;
/** Tells each garment on a picture on which they lie next to each other, as long as [tell] says to go on; none for one of a person. Throws if it could not look, such as offline at first. */
export async function findParts(picture: Blob, tell: (found: Spot) => boolean): Promise<void> {
  if (!canCutOut()) return;
  for (const piece of await splitPhoto(picture)) {
    let colours: ItemColor[] = [];
    const looks = guessOf(await lookAt(piece, [], (c) => { colours = c; }));
    if (looks && colours.length && !tell({ slot: looks.slot, argb: colours[0].argb })) return;
  }
}
/** [look] with what was [found], as far as nothing else was chosen for it yet. */
export const withFound = (look: Part[], found: Spot[], items: ClothingItem[]): Part[] =>
  found.filter((f) => slotsOf(items).includes(f.slot))
    .reduce((l, f) => (l.some((p) => p.slot === f.slot || INSTEAD[f.slot]?.includes(p.slot)) ? l : withPart(l, f.slot, f.argb, items)), look);

/** What to tap next: an outfit needs these. Everything else is offered, not asked for. */
export function nextPart(look: Part[], items: ClothingItem[]): Slot | null {
  const has = (s: Slot) => look.some((p) => p.slot === s);
  const needs: Slot[] = has('ONE_PIECE') ? ['SHOES'] : ['TOP', 'BOTTOM', 'SHOES'];
  const own = slotsOf(items);
  return needs.find((s) => !has(s) && own.includes(s)) ?? null;
}

export const piecesOf = (look: Part[], items: ClothingItem[]) => look.map((p) => items.find((i) => i.id === p.id)).filter((i): i is ClothingItem => i != null);
