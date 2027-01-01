// The colours of a piece as its cut-out has them, for photos on which most is floor: a tie or a belt is too narrow for
// extractColors (shared with Android) to tell it from what it lies on, and was then called by the colour of the floor.
import type { ItemColor } from '../engine/model';
import { extractColors } from './garment';
import { argbOf, deltaEArgb } from './labColor';

/** On 40 photos of clothes both agreed within 5; of ties and belts they were 20 or more apart. */
const ANOTHER = 12;
const SHARE = 0.1;

/** The colours in [piece], if the main one in [photo] is none of them; null if those of the photo are right. */
export function truer(photo: ItemColor[], piece: ItemColor[]): ItemColor[] | null {
  if (!piece.length) return null;
  return photo.length && piece.some((c) => c.proportion >= SHARE && deltaEArgb(c.argb, photo[0].argb) <= ANOTHER) ? null : piece;
}

/** The colours of what the mask [alpha] shows of a picture. */
export function under(rgba: Uint8ClampedArray, alpha: Uint8ClampedArray, edge: number): ItemColor[] {
  const pixels = Uint32Array.from(alpha, (a, i) => argbOf(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], a >= 128 ? 255 : 0));
  return pixels.some((p) => p >>> 24) ? extractColors(pixels, edge, edge, 5) : [];
}
