// What can be said about shop-style pictures without drawing one (see shop.ts).
import { nameOf } from '../engine/analyzer';
import { kindOf, shortName, type ClothingItem } from '../engine/model';

/** 'own': the user went back to the photo. 'refused': the service would not, or the answer was no good. */
export type Mark = 'made' | 'own' | 'refused';
export type Marks = Record<string, Mark | undefined>;

/** What became of a piece's shop picture: written in the piece, so that all devices know; that it was refused only here. */
export const markOf = (i: Pick<ClothingItem, 'imageId' | 'shopAt'>, marks: Marks): Mark | undefined => (i.shopAt ? (i.shopAt > 0 ? 'made' : 'own') : marks[i.imageId]);

/** Pieces added from this moment on are drawn. [choice]: '1' all there are, '0' none, null nothing was chosen: what is added since the app could ([since]). */
export const drawnFrom = (choice: string | null, since: number) => (choice === '1' ? -Infinity : choice === '0' ? Infinity : since);

/** What is still to be drawn: without its background, and neither drawn nor left alone. */
export const leftToDraw = (items: ClothingItem[], hasCutout: (imageId: string) => boolean, marks: Marks, from = -Infinity) =>
  items.filter((i) => i.createdAt >= from && hasCutout(i.imageId) && !markOf(i, marks));
export const nextToDraw = (...of: Parameters<typeof leftToDraw>): ClothingItem | undefined => leftToDraw(...of)[0];

const rgb = (argb: number) => cielab((argb >> 16) & 255, (argb >> 8) & 255, argb & 255);
/** Another colour, not the same one in the shade. */
const differs = (x: Look, y: Look) => Math.hypot(x.a - y.a, x.b - y.b) > 15 || Math.abs(x.l - y.l) > 40;

/**
 * The piece in a few plain words. (A jumper is a dress to American models.) The colour is named only if there is one: without
 * its name it drifts, but with several the model paints what it is told, olive for a bright green, and not what it sees.
 */
export function lookOf(item: ClothingItem): { kind: string; colour: string } {
  const [main, ...more] = item.colors.filter((c, i) => i === 0 || c.proportion >= 0.15);
  const one = main && item.pattern === 'SOLID' && !more.some((c) => differs(rgb(main.argb), rgb(c.argb)));
  return { kind: item.category === 'SWEATER' ? 'sweater' : shortName(kindOf(item)), colour: one ? nameOf(main.argb) : 'multicoloured' };
}

/** The average colour of a piece from the colours the app found in it: for when it could not be cut out. */
export function lookOfColours(item: Pick<ClothingItem, 'colors'>): Look | null {
  const all = item.colors.reduce((n, c) => n + c.proportion, 0);
  if (!all) return null;
  const sum = { l: 0, a: 0, b: 0 };
  for (const c of item.colors) {
    const x = rgb(c.argb);
    sum.l += (x.l * c.proportion) / all; sum.a += (x.a * c.proportion) / all; sum.b += (x.b * c.proportion) / all;
  }
  return sum;
}

export interface Look { l: number; a: number; b: number }
/** CIELAB (D65), on which the limits below were measured; the engine's own colours are in OKLab. */
export function cielab(r: number, g: number, b: number): Look {
  const [x, y, z] = [r, g, b].map((v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const [X, Y, Z] = [f((0.4124 * x + 0.3576 * y + 0.1805 * z) / 0.9505), f(0.2126 * x + 0.7152 * y + 0.0722 * z), f((0.0193 * x + 0.1192 * y + 0.9505 * z) / 1.089)];
  return { l: 116 * Y - 16, a: 500 * (X - Y), b: 200 * (Y - Z) };
}
/**
 * Whether a drawn piece still has the colour of the [own] one, on average. In a shop's light things are brighter, but a
 * dark piece that is much brighter has lost its colour.
 */
export function sameLook(own: Look, drawn: Look): boolean {
  const brighter = drawn.l - own.l;
  return Math.hypot(drawn.a - own.a, drawn.b - own.b) <= 20 && brighter >= -25 && brighter <= Math.min(30, Math.max(14, 14 + (own.l - 30) * 0.8));
}
