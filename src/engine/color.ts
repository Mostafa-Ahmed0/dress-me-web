// Port of domain/color/ColorMath.kt, ColorNames.kt, ColorRules.kt.
import type { Undertone } from './model';

const RAD_TO_DEG = 57.29577951308232; // java.lang.Math.toDegrees constant
const DEG_TO_RAD = 0.017453292519943295; // java.lang.Math.toRadians constant

export interface Lab {
  l: number;
  a: number;
  b: number;
  c: number;
  h: number;
}

function makeLab(l: number, a: number, b: number): Lab {
  return { l, a, b, c: Math.hypot(a, b), h: (Math.atan2(b, a) * RAD_TO_DEG + 360.0) % 360.0 };
}

export function labDistance(x: Lab, o: Lab): number {
  const dl = x.l - o.l;
  const da = x.a - o.a;
  const db = x.b - o.b;
  return Math.sqrt(dl * dl + da * da + db * db);
}

function linear(c8: number): number {
  const c = c8 / 255.0;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const labCache = new Map<number, Lab>();

/** OKLab of a packed ARGB colour (alpha ignored). */
export function lab(argb: number): Lab {
  const rgb = argb & 0xffffff;
  const hit = labCache.get(rgb);
  if (hit) return hit;
  const r = linear((rgb >> 16) & 0xff);
  const g = linear((rgb >> 8) & 0xff);
  const b = linear(rgb & 0xff);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const out = makeLab(
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  );
  if (labCache.size > 8192) labCache.clear();
  labCache.set(rgb, out);
  return out;
}

function toLinearRgb(lL: number, a: number, b: number): number[] {
  const l = Math.pow(lL + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(lL - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(lL - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function pack(lin: number[]): number {
  const enc = (x: number) => {
    const v = Math.min(1, Math.max(0, x));
    const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.min(255, Math.max(0, Math.trunc(s * 255.0 + 0.5)));
  };
  return ((0xff << 24) | (enc(lin[0]) << 16) | (enc(lin[1]) << 8) | enc(lin[2])) >>> 0;
}

/** OKLCh -> opaque ARGB, clipped into gamut by reducing chroma. */
export function fromLch(l: number, c: number, h: number): number {
  let chroma = c;
  for (let i = 0; i < 24; i++) {
    const rad = h * DEG_TO_RAD;
    const rgb = toLinearRgb(l, chroma * Math.cos(rad), chroma * Math.sin(rad));
    if (rgb.every((v) => v >= -0.0001 && v <= 1.0001)) return pack(rgb);
    chroma *= 0.9;
  }
  return pack(toLinearRgb(l, 0, 0));
}

export function hueDiff(h1: number, h2: number): number {
  const d = Math.abs(h1 - h2) % 360.0;
  return d > 180.0 ? 360.0 - d : d;
}

export const distance = (a: number, b: number) => labDistance(lab(a), lab(b));

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function piecewise(x: number, knots: number[][]): number {
  if (x <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    const [x1, y1] = knots[i - 1];
    const [x2, y2] = knots[i];
    if (x <= x2) return y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);
  }
  return knots[knots.length - 1][1];
}

// ---------------------------------------------------------------- names

export interface NameEntry {
  name: string;
  argb: number;
  lab: Lab;
}

const RAW_NAMES: [string, number][] = [
  ['black', 0x141414], ['charcoal', 0x3a3b3d], ['black', 0x232323], ['charcoal', 0x2f3033],
  ['dark grey', 0x5b5c5e], ['dark grey', 0x6a6a6a], ['grey', 0x8e8e8e], ['grey', 0x7d7d7d],
  ['grey', 0xa0a0a0], ['light grey', 0xc5c5c5], ['light grey', 0xb3b3b3], ['light grey', 0xd8d8d8],
  ['white', 0xf8f8f6], ['off-white', 0xeeebe0], ['slate', 0x5e6b78],
  ['ivory', 0xf4eeda], ['cream', 0xefe2c2], ['beige', 0xd9c6a5], ['stone', 0xb4ac9a],
  ['khaki', 0xc3b091], ['tan', 0xd2b48c], ['camel', 0xc19a6b], ['taupe', 0x8b7d6b],
  ['mocha', 0x7b5e4c], ['brown', 0x6f4a2f], ['chocolate brown', 0x4e2e1e], ['cognac', 0x9a4e1f],
  ['navy', 0x1f2a44], ['dark denim', 0x33435f], ['denim blue', 0x4f6d8f], ['light denim', 0x8da6c2],
  ['dusty blue', 0x7393b3], ['indigo', 0x2e2f6e], ['royal blue', 0x2851c8], ['cobalt blue', 0x1a4fa0],
  ['blue', 0x3b78d8], ['sky blue', 0x7fb8e6], ['sky blue', 0x87ceeb], ['light blue', 0xb8d4ec],
  ['ice blue', 0xd8eaf6], ['petrol blue', 0x1f4e5f], ['teal', 0x1f7a7a], ['turquoise', 0x3fc1c0],
  ['aqua', 0x8fd8d2],
  ['mint', 0xb7e4c7], ['mint', 0x98fb98], ['sage', 0xa3b18a], ['olive', 0x6e6b33], ['olive', 0x6b7f2a],
  ['army green', 0x4b5320], ['khaki green', 0x8a8450], ['forest green', 0x24452f], ['bottle green', 0x0e4a36],
  ['emerald', 0x1f8a5b], ['emerald', 0x50c878], ['green', 0x3a9a4a], ['green', 0x2e7d32], ['lime', 0xa6d13a],
  ['butter yellow', 0xf6e7a1], ['lemon', 0xf4e04d], ['yellow', 0xf2c230], ['mustard', 0xd4a017],
  ['ochre', 0xc28a2c], ['gold', 0xb8962e],
  ['orange', 0xe8742a], ['orange', 0xf5952a], ['burnt orange', 0xc0561e], ['rust', 0xa4452a],
  ['terracotta', 0xc3694b], ['apricot', 0xf3b27c], ['peach', 0xf7c9a9], ['coral', 0xf2836b],
  ['red', 0xc8202f], ['red', 0xe52b2b], ['brick red', 0x8e3b2e], ['burgundy', 0x6d1f2e], ['wine', 0x5a1a35],
  ['blush', 0xeac4bc], ['light pink', 0xf5ccd8], ['pink', 0xee9ab4], ['dusty pink', 0xcc9a9c],
  ['dusty rose', 0xb4707e], ['hot pink', 0xe83e8c], ['fuchsia', 0xc21e80], ['raspberry', 0xb0284f],
  ['lavender', 0xc6b6e2], ['lilac', 0xc8a2c8], ['mauve', 0xa98097], ['purple', 0x6a3d9a],
  ['violet', 0x8a5cc8], ['plum', 0x6e2f56], ['aubergine', 0x3e1f3a],
];

const entry = ([name, rgb]: [string, number]): NameEntry => {
  const argb = (0xff000000 | rgb) >>> 0;
  return { name, argb, lab: lab(argb) };
};

/** Named colours; also the candidates for personal palettes and gap suggestions. */
export const COLOR_NAMES: NameEntry[] = RAW_NAMES.map(entry);

/**
 * Extra names used only for naming (never suggested as palette or gap colours): muted tones that real
 * photos of garments produce and that the main table would otherwise call a neutral (dark leather ->
 * "charcoal", a light-blue shirt in shade -> "grey", sand cargo trousers -> "khaki green"), or a
 * grey-green shirt that "dark brown" would otherwise take.
 * Checked against real photos (web test/realphotos.test.ts).
 */
const NAMING_ONLY: [string, number][] = [
  ['dark brown', 0x4a3a32], ['grey blue', 0x76869c], ['dark khaki', 0x9b7d4a], ['dark grey', 0x4a4b48],
];
const NAMING_TABLE: NameEntry[] = [...COLOR_NAMES, ...NAMING_ONLY.map(entry)];

function weightedDistance(x: Lab, y: Lab): number {
  const dl = (x.l - y.l) * 0.85;
  const da = x.a - y.a;
  const db = x.b - y.b;
  return dl * dl + da * da + db * db;
}

export function nearestName(l: Lab): NameEntry {
  let best = NAMING_TABLE[0];
  let bestD = Number.MAX_VALUE;
  for (const e of NAMING_TABLE) {
    const d = weightedDistance(l, e.lab);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

export function byName(name: string): NameEntry {
  const e = COLOR_NAMES.find((x) => x.name === name);
  if (!e) throw new Error('No colour named ' + name);
  return e;
}

// ---------------------------------------------------------------- rules

export type Scheme =
  | 'SAME' | 'TONAL' | 'NEUTRALS' | 'NEUTRAL_ACCENT' | 'ANALOGOUS' | 'TRIADIC'
  | 'SPLIT_COMPLEMENTARY' | 'COMPLEMENTARY' | 'NEAR_MISS' | 'CLASH';

export interface PairInfo {
  score: number;
  scheme: Scheme;
}

const FAMILY_GAP = 22.0;
const inR = (v: number, lo: number, hi: number) => v >= lo && v <= hi;

export function isNeutralLab(x: Lab): boolean {
  const { c, h, l } = x;
  if (c < 0.035) return true;
  if (inR(h, 225, 290) && l < 0.42 && c < 0.13) return true;
  if (inR(h, 220, 275) && c < 0.075 && inR(l, 0.33, 0.76)) return true;
  if (inR(h, 35, 95) && c < 0.085 && l >= 0.4) return true;
  if (inR(h, 20, 100) && c < 0.07 && l < 0.65) return true;
  return false;
}

export const isWarmNeutral = (x: Lab) => isNeutralLab(x) && x.c >= 0.03 && inR(x.h, 20, 100);

const HUE_KNOTS = [
  [0, 0.86], [15, 0.82], [30, 0.77], [45, 0.68], [60, 0.5], [80, 0.4],
  [100, 0.44], [120, 0.62], [135, 0.6], [150, 0.7], [165, 0.73], [180, 0.72],
];

export function pair(x: Lab, y: Lab): PairInfo {
  const dE = labDistance(x, y);
  const dL = Math.abs(x.l - y.l);
  const nx = isNeutralLab(x);
  const ny = isNeutralLab(y);
  const contrast = smoothstep(0.1, 0.38, dL);

  if (dE < 0.025) return { score: 0.8, scheme: 'SAME' };
  if (dE < 0.05 && nearestName(x) === nearestName(y)) return { score: 0.8, scheme: 'SAME' };

  if (dL < 0.07 && dE < 0.09 && Math.abs(x.c - y.c) < 0.05) {
    const base = nx && ny ? 0.55 : 0.45;
    return { score: base + 0.2 * smoothstep(0.07, 0.09, dE), scheme: 'NEAR_MISS' };
  }

  if (nx && ny) return { score: 0.86 + 0.09 * contrast, scheme: 'NEUTRALS' };
  if (nx || ny) {
    const colour = nx ? y : x;
    const s = 0.83 + 0.08 * contrast - 0.03 * smoothstep(0.18, 0.26, colour.c);
    return { score: s, scheme: 'NEUTRAL_ACCENT' };
  }

  const dh = hueDiff(x.h, y.h);
  const minC = Math.min(x.c, y.c);
  let s = piecewise(dh, HUE_KNOTS);
  const scheme: Scheme =
    dh < 14 ? 'TONAL'
      : dh < 50 ? 'ANALOGOUS'
        : dh < 105 ? 'CLASH'
          : dh < 140 ? 'TRIADIC'
            : dh < 163 ? 'SPLIT_COMPLEMENTARY'
              : 'COMPLEMENTARY';
  if (scheme === 'TONAL' && dL < 0.12) s -= 0.08;
  const muted = 1.0 - smoothstep(0.05, 0.14, minC);
  s = s * (1 - 0.45 * muted) + 0.82 * 0.45 * muted;
  const vivid = smoothstep(0.12, 0.2, minC);
  const clashBand = smoothstep(30.0, 45.0, dh) * (1 - smoothstep(105.0, 125.0, dh));
  s -= 0.1 * vivid * clashBand;
  s += 0.05 * contrast;
  return { score: Math.min(1, Math.max(0, s)), scheme };
}

const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function hueFamilies(labs: Lab[]): number[] {
  const hues = labs.filter((l) => !isNeutralLab(l) && l.c >= 0.06).map((l) => l.h).sort((a, b) => a - b);
  if (hues.length === 0) return [];
  const gaps = hues.map((h, i) => (i === hues.length - 1 ? hues[0] + 360 : hues[i + 1]) - h);
  const splits = gaps.filter((g) => g > FAMILY_GAP).length;
  if (splits === 0) return [average(hues)];
  const start = gaps.findIndex((g) => g > FAMILY_GAP) + 1;
  const centres: number[] = [];
  let cluster: number[] = [];
  for (let k = 0; k < hues.length; k++) {
    const i = (start + k) % hues.length;
    cluster.push(hues[i]);
    if (gaps[i] > FAMILY_GAP) {
      centres.push(average(cluster));
      cluster = [];
    }
  }
  if (cluster.length) centres.push(average(cluster));
  return centres;
}

function isTriadic(hues: number[]): boolean {
  const s = [...hues].sort((a, b) => a - b);
  for (let i = 0; i < 3; i++) {
    const d = i === 2 ? s[0] + 360 - s[2] : s[i + 1] - s[i];
    if (!(d >= 90 && d <= 150)) return false;
  }
  return true;
}

export function familyPenalty(labs: Lab[]): number {
  const fam = hueFamilies(labs);
  if (fam.length <= 2) return 0;
  if (fam.length === 3) return isTriadic(fam) ? 0 : 0.06;
  return 0.14 + 0.08 * (fam.length - 4);
}

export function distinctLabs(colors: number[]): Lab[] {
  const rgbs = [...new Set(colors.map((c) => c & 0xffffff))].sort((a, b) => a - b);
  const sorted = rgbs.map((c) => lab(c)).sort((p, q) => p.l - q.l || p.a - q.a || p.b - q.b);
  const out: Lab[] = [];
  for (const l of sorted) if (!out.some((o) => labDistance(o, l) < 0.02)) out.push(l);
  return out;
}

export function setHarmony(colors: number[]): number {
  const labs = distinctLabs(colors);
  if (labs.length < 2) return 1.0;
  let sum = 0;
  let n = 0;
  let worst = 1.0;
  for (let i = 0; i < labs.length; i++) {
    for (let j = i + 1; j < labs.length; j++) {
      const s = pair(labs[i], labs[j]).score;
      sum += s;
      n++;
      worst = Math.min(worst, s);
    }
  }
  const base = 0.65 * (sum / n) + 0.35 * worst;
  return Math.min(1, Math.max(0, base - familyPenalty(labs)));
}

const TEMP_KNOTS = [
  [0, -0.45], [15, -0.1], [25, 0.15], [38, 0.65], [55, 1.0], [85, 0.9], [108, 0.7],
  [140, 0.1], [165, -0.25], [200, -0.4], [240, -0.9], [270, -1.0], [300, -0.85], [330, -0.65], [360, -0.45],
];

export function temperature(x: Lab): number {
  if (x.c < 0.02) {
    if (x.l > 0.9) return -0.25;
    if (x.l < 0.25) return -0.15;
    return -0.05;
  }
  return piecewise(x.h, TEMP_KNOTS) * Math.min(1, Math.max(0, x.c / 0.08));
}

export const depth = (skin: Lab) => Math.min(1, Math.max(0, (0.93 - skin.l) / 0.63));
export const separation = (color: Lab, skin: Lab) => smoothstep(0.03, 0.09, labDistance(color, skin));

export function estimateUndertoneLab(skin: Lab): Undertone | null {
  if (skin.c < 0.015) return null;
  if (!inR(skin.h, 15, 95)) return null;
  if (skin.h >= 50) return 'WARM';
  if (skin.h <= 47) return 'COOL';
  return 'NEUTRAL';
}

export function skinFit(color: Lab, skin: Lab, undertone: Undertone | null): number {
  const und = undertone ?? estimateUndertoneLab(skin) ?? 'NEUTRAL';
  const t = temperature(color);
  const d = depth(skin);
  const u = und === 'WARM' ? 0.55 + 0.42 * t : und === 'COOL' ? 0.55 - 0.42 * t : 0.74 - 0.16 * Math.abs(t);
  const cd = Math.abs(color.l - skin.l);
  let v = 0.6 - 0.1 * d + (0.4 + 0.1 * d) * smoothstep(0.06, 0.32, cd);
  if (und === 'WARM' && d < 0.35 && color.l < 0.25 && color.c < 0.04) v -= 0.18;
  if (und === 'COOL' && d < 0.35 && isWarmNeutral(color) && cd < 0.2) v -= 0.1;
  if (d < 0.35 && color.l < 0.4 && color.c > 0.1) v -= 0.08;
  const fair = 1.0 - d;
  v -= 0.15 * fair * fair * smoothstep(0.42, 0.62, cd);
  const idealC = 0.05 + 0.11 * d;
  const excess = color.c - (idealC + 0.05 + 0.02 * d);
  let s = 1.0 - (0.45 + 0.3 * fair) * smoothstep(0.0, 0.1, excess);
  if (d > 0.6 && inR(color.c, 0.02, 0.07) && cd < 0.22) s -= 0.15;
  const wash = 0.4 + 0.6 * separation(color, skin);
  const wu = 0.5 - 0.03 * fair;
  const ws = 0.25 + 0.03 * fair;
  const deep = 1.0 - smoothstep(0.35, 0.55, color.l);
  const vivid = smoothstep(0.06, 0.13, color.c);
  const intensity = 1.0 - 0.18 * fair * fair * deep * vivid;
  const raw = (wu * u + 0.25 * v + ws * s) * wash * intensity;
  return Math.min(0.98, Math.max(0.02, raw));
}
