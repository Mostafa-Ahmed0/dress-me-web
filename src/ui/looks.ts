// What the app makes of its guess at a photo (image/kind.ts). It is only ever offered: the user says what a piece is.
import { nameOf } from '../engine/analyzer';
import type { Category, ItemColor, Slot } from '../engine/model';
import { canCutOut, guess } from '../image/cutoutClient';
import type { Guess, Seen } from '../image/kind';
import { truer } from '../image/truer';
import type { DraftColor } from './draft';
import { kindLabel } from './format';

/** [kind] is null where the photo only tells that it is, say, a pair of shoes. */
export interface Looks { slot: Slot; kind: Category | null; sure: boolean }

/** What the app makes of a photo: a guess, that several pieces lie on it, or nothing. */
export type Look = Looks | 'several' | null;
/** The guess, if there is one. */
export const guessOf = (l: Look | undefined): Looks | null => (l && l !== 'several' ? l : null);

const MEANS: Record<Seen, [Slot, Category | null]> = {
  dress: ['ONE_PIECE', 'DRESS'], hat: ['ACCESSORY', 'HAT'], longsleeve: ['TOP', null], outwear: ['OUTERWEAR', null], pants: ['BOTTOM', null],
  shirt: ['TOP', 'SHIRT'], shoes: ['SHOES', null], shorts: ['BOTTOM', 'SHORTS'], skirt: ['BOTTOM', 'SKIRT'], 't-shirt': ['TOP', 'T_SHIRT'],
};
/** Below this it is wrong too often to be worth reading; from SURE on it is right 97 times in 100. */
const WORTH_SAYING = 0.6;
const SURE = 0.8;

export function looksLike(g: Guess | null, colours: DraftColor[]): Look {
  const pair = g?.is === 'shoes' && g.pieces === 2 && g.chance >= WORTH_SAYING;
  if (g && (g.pieces ?? 1) > 1 && !pair) return 'several';
  if (!g || g.chance < WORTH_SAYING) return null;
  const [slot, kind] = MEANS[g.is];
  const jeans = g.is === 'pants' && colours.length > 0 && nameOf(colours[0].argb).includes('denim');
  return { slot, kind: jeans ? 'JEANS' : kind, sure: g.chance >= SURE };
}

const WORDS: Partial<Record<Category, string>> = { DRESS: 'dress', HAT: 'hat or cap', JEANS: 'jeans', SHIRT: 'shirt', SHORTS: 'shorts', SKIRT: 'skirt', T_SHIRT: 'T-shirt' };
const PARTS: Record<Slot, string> = { TOP: 'long-sleeved top', BOTTOM: 'trousers', ONE_PIECE: 'dress', MID_LAYER: 'pullover', OUTERWEAR: 'coat or jacket', SHOES: 'shoes', ACCESSORY: 'accessory' };
const word = (l: Looks) => (l.kind && WORDS[l.kind]) || PARTS[l.slot];
/** "Looks like a T-shirt". */
export const looksText = (l: Looks) => `Looks like ${/s$/.test(word(l)) && !/dress$/.test(word(l)) ? '' : 'a '}${word(l)}`;
const SHORT: Partial<Record<Slot, string>> = { TOP: 'Long sleeve', BOTTOM: 'Trousers', OUTERWEAR: 'Jacket', SHOES: 'Shoes' };
/** "T-shirt?", below a small photo. */
export const looksLabel = (l: Looks) => `${l.kind ? kindLabel(l.kind) : SHORT[l.slot]}?`;

const MANY: Partial<Record<Slot, string>> = { TOP: 'Long sleeves', BOTTOM: 'Trousers', OUTERWEAR: 'Jackets', SHOES: 'Shoes' };
/** Two or more that are surely, say, shoes, of which the user still has to say the kind. */
export function groups(pieces: { id: string; looks?: Look }[]): { name: string; ids: string[] }[] {
  const by = new Map<Slot, string[]>();
  for (const { id, looks: l } of pieces) for (const looks of [guessOf(l)]) if (looks?.sure && !looks.kind) by.set(looks.slot, [...(by.get(looks.slot) ?? []), id]);
  return [...by].filter(([, ids]) => ids.length > 1).map(([slot, ids]) => ({ name: MANY[slot]!, ids }));
}

/** The kind, if it may be taken without asking about each piece. */
export const sureKind = (l: Look | undefined): Category | null => (guessOf(l)?.sure ? guessOf(l)!.kind : null);

/** Looks at a photo on this device. [tell]: gets the colours of the piece, where [colours] are of what it lies on. Null if nothing can be said; throws if it could not look, such as offline at first. */
export async function lookAt(photo: Blob, colours: DraftColor[], tell?: (better: ItemColor[]) => void): Promise<Look> {
  const seen = canCutOut() ? await guess(photo) : null;
  const look = looksLike(seen, colours);
  const better = look === 'several' ? null : truer(colours, seen?.colours ?? []);
  if (!better) return look;
  tell?.(better);
  return looksLike(seen, better);
}
