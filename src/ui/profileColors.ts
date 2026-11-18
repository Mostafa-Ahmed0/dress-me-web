// Port of ui/profile/ProfileColors.kt
import type { NamedColor } from '../engine/model';
import { labOf, toArgb } from '../image/labColor';

const f = Math.fround;

/** The 10-step Monk Skin Tone scale (Ellis Monk / Google, CC-BY 4.0), lightest to deepest. */
export const MONK_SCALE: NamedColor[] = [
  0xfff6ede4, 0xfff3e7db, 0xfff7ead0, 0xffeadaba, 0xffd7bd96, 0xffa07e56, 0xff825c43, 0xff604134, 0xff3a312a, 0xff292420,
].map((c, i) => ({ argb: c, name: `Monk ${i + 1}` }));

export const WEARABLE: NamedColor[] = ([
  [0xfff8f8f6, 'white'], [0xfff1ead8, 'ivory'], [0xffd9c7a7, 'beige'], [0xffc19a6b, 'camel'], [0xff8b7d6b, 'taupe'],
  [0xff5c3a21, 'chocolate'], [0xffc6c6c6, 'light grey'], [0xff3c3c3e, 'charcoal'], [0xff141414, 'black'], [0xff1b2a41, 'navy'],
  [0xff8fc1e8, 'sky blue'], [0xff6495ed, 'cornflower'], [0xff2f4fb5, 'royal blue'], [0xff4a6a8e, 'denim'], [0xff1f7a7a, 'teal'],
  [0xff40bfbf, 'turquoise'], [0xffa8dcc0, 'mint'], [0xff9caf88, 'sage'], [0xff6b7a3a, 'olive'], [0xff1e8c5a, 'emerald'],
  [0xff2e5233, 'forest green'], [0xffb5a37a, 'khaki'], [0xfff2c4c4, 'blush pink'], [0xffc98a8f, 'dusty rose'], [0xfff2785c, 'coral'],
  [0xffc8202f, 'red'], [0xff6e1e2e, 'burgundy'], [0xffe0457b, 'hot pink'], [0xfff5e08a, 'butter yellow'], [0xffd2a32c, 'mustard'],
  [0xffe87a2a, 'orange'], [0xffa4482a, 'rust'], [0xffc0603f, 'terracotta'], [0xffc4b2de, 'lavender'], [0xffb48fc4, 'lilac'],
  [0xff6b3358, 'plum'], [0xff5e3a8c, 'purple'],
] as [number, string][]).map(([argb, name]) => ({ argb, name }));

const NAMES = new Map<number, string>([...WEARABLE, ...MONK_SCALE].map((c) => [c.argb >>> 0, c.name]));
export const knownName = (argb: number) => NAMES.get((argb | 0xff000000) >>> 0) ?? null;

/** Fine-tunes a skin colour; lightness and warmth are -1..1. */
export function adjustSkin(base: number, lightness: number, warmth: number): number {
  if (Math.abs(lightness) < 1e-3 && Math.abs(warmth) < 1e-3) return base;
  const lab = labOf(base);
  const l = Math.min(98, Math.max(2, f(lab[0] + f(Math.min(1, Math.max(-1, lightness)) * 12))));
  const w = Math.min(1, Math.max(-1, warmth));
  const a = w >= 0 ? f(lab[1] - f(2 * w)) : f(lab[1] + f(6 * -w));
  const b = w >= 0 ? f(lab[2] + f(8 * w)) : f(lab[2] - f(3 * -w));
  return toArgb(l, a, b);
}

/** HSL (h 0..360, s and l 0..1) to opaque ARGB. */
export function hslToArgb(h: number, s: number, l: number): number {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = ((((h % 360) + 360) % 360) / 60);
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  const ch = (v: number) => Math.min(255, Math.max(0, Math.round((v + m) * 255)));
  return ((0xff << 24) | (ch(r1) << 16) | (ch(g1) << 8) | ch(b1)) >>> 0;
}

export const UNDERTONE_HINT =
  'Greenish wrist veins and gold jewellery suiting you mean warm; blue-purple veins and silver mean cool; a mix means neutral.';
