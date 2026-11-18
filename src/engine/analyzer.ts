// Port of domain/color/RealColorAnalyzer.kt. Results that are Float in Kotlin are rounded with Math.fround.
import {
  COLOR_NAMES, byName, distance, estimateUndertoneLab, hueDiff, isNeutralLab, isWarmNeutral, lab,
  labDistance, nearestName, pair, setHarmony, skinFit,
} from './color';
import { fround, type NamedColor, type Undertone, type UserProfile } from './model';

const clamp01f = (v: number) => fround(Math.min(1, Math.max(0, fround(v))));

export const nameOf = (argb: number): string => nearestName(lab(argb)).name;
export const named = (argb: number): NamedColor => ({ argb: argb >>> 0, name: nameOf(argb) });
export const isNeutral = (argb: number) => isNeutralLab(lab(argb));
export const harmonyPair = (a: number, b: number) => clamp01f(pair(lab(a), lab(b)).score);
export const harmonySet = (colors: number[]) => clamp01f(setHarmony(colors));
export const skinToneFit = (color: number, skinTone: number, undertone: Undertone | null) =>
  clamp01f(skinFit(lab(color), lab(skinTone), undertone));
export const estimateUndertone = (skinTone: number) => estimateUndertoneLab(lab(skinTone));

export const AVOID_RADIUS = 0.08;
const FAVOURITE_MIN_FIT = 0.45;
const FAVOURITE_BOOST = 0.12;
const MIN_SIZE = 8;
const MAX_SIZE = 14;
const LIGHTNESS_BANDS: [number, number][] = [[0.0, 0.45], [0.45, 0.75], [0.75, 1.01]];
const DEFAULT_NAMES = [
  'navy', 'white', 'charcoal', 'camel', 'light grey', 'denim blue',
  'off-white', 'black', 'olive', 'burgundy', 'light blue', 'forest green',
];

export function representativeSkin(u: Undertone): number {
  if (u === 'WARM') return 0xffd7a982;
  if (u === 'COOL') return 0xffc89f8c;
  return 0xffd0a587;
}

interface Cand {
  color: NamedColor;
  score: number;
  neutral: boolean;
}

export function personalPalette(profile: UserProfile): NamedColor[] {
  const avoided = profile.avoidColors.map((c) => lab(c));
  const isAvoided = (argb: number) => {
    const l = lab(argb);
    return avoided.some((a) => labDistance(a, l) < AVOID_RADIUS);
  };
  const skin = profile.skinTone ?? (profile.undertone ? representativeSkin(profile.undertone) : null);
  if (skin == null) return defaultPalette(profile, isAvoided);

  const undertone = profile.undertone ?? estimateUndertone(skin);
  const scored: Cand[] = COLOR_NAMES.filter((e) => !isAvoided(e.argb))
    .filter((e) => !(undertone === 'COOL' && isWarmNeutral(e.lab)))
    .map((e) => ({ color: { argb: e.argb, name: e.name }, score: skinToneFit(e.argb, skin, undertone), neutral: isNeutralLab(e.lab) }))
    .sort((a, b) => b.score - a.score);

  let picked: Cand[] = [];
  const L = (c: Cand) => lab(c.color.argb);
  const tooClose = (c: Cand, radius = 0.06) =>
    picked.some((p) => p.color.name === c.color.name || distance(p.color.argb, c.color.argb) < radius);

  const neutrals = scored.filter((c) => c.neutral);
  const kind = (c: Cand) => {
    const l = L(c);
    if (l.c < 0.035) return 0;
    if (l.h >= 200 && l.h <= 300) return 1;
    return 2;
  };
  const bestNeutral = neutrals.length ? neutrals[0].score : 0.0;
  for (let k = 0; k <= 2; k++) {
    const f = neutrals.find((c) => kind(c) === k && c.score >= bestNeutral * 0.7 && !tooClose(c));
    if (f) picked.push(f);
  }
  for (const c of neutrals) {
    if (picked.length >= 5) break;
    if (picked.filter((p) => kind(p) === kind(c)).length < 2 && !tooClose(c, 0.1)) picked.push(c);
  }
  if (!picked.some((p) => L(p).l < 0.4)) {
    const f = neutrals.find((c) => L(c).l < 0.4 && !tooClose(c));
    if (f) picked.push(f);
  }
  if (!picked.some((p) => L(p).l > 0.8)) {
    const f = neutrals.find((c) => L(c).l > 0.8 && c.score >= 0.45 && !tooClose(c));
    if (f) picked.push(f);
  }
  const accents: Cand[] = [];
  const familyCount = (c: Cand) => accents.filter((a) => hueDiff(L(a).h, L(c).h) < 30).length;
  const tryAdd = (c: Cand) => {
    if (accents.length >= 7 || familyCount(c) >= 2 || tooClose(c)) return false;
    accents.push(c);
    picked.push(c);
    return true;
  };
  const pool = scored.filter((c) => !c.neutral);
  const floor = (pool.length ? pool[0].score : 0.0) * 0.7;
  pool.filter((c) => L(c).l >= 0.72 && c.score >= floor).slice(0, 2).forEach(tryAdd);
  pool.filter((c) => L(c).l <= 0.5 && c.score >= floor).slice(0, 2).forEach(tryAdd);
  pool.forEach(tryAdd);
  for (const fav of profile.favoriteColors) {
    if (isAvoided(fav)) continue;
    const fit = skinToneFit(fav, skin, undertone);
    if (fit < FAVOURITE_MIN_FIT) continue;
    const cand: Cand = { color: named(fav), score: fit + FAVOURITE_BOOST, neutral: isNeutralLab(lab(fav)) };
    picked = picked.filter((p) => !(distance(p.color.argb, fav) < 0.06 || p.color.name === cand.color.name));
    picked.push(cand);
  }
  const mustKeep = new Set<Cand>();
  const maxBy = (xs: Cand[]) => xs.reduce<Cand | null>((m, x) => (m == null || x.score > m.score ? x : m), null);
  for (const [lo, hi] of LIGHTNESS_BANDS) {
    const inBand = (c: Cand) => L(c).l >= lo && L(c).l <= hi;
    if (!picked.some((p) => inBand(p) && !p.neutral)) {
      const f = pool.find((c) => inBand(c) && c.score >= floor * 0.85 && !tooClose(c));
      if (f) picked.push(f);
    }
    if (!picked.some(inBand)) {
      const f = scored.find((c) => inBand(c) && !tooClose(c));
      if (f) picked.push(f);
    }
    const a = maxBy(picked.filter(inBand));
    if (a) mustKeep.add(a);
    const b = maxBy(picked.filter((p) => inBand(p) && !p.neutral));
    if (b) mustKeep.add(b);
  }
  const bn = maxBy(picked.filter((p) => p.neutral));
  if (bn) mustKeep.add(bn);
  for (const c of scored) {
    if (picked.length >= MIN_SIZE) break;
    if (!tooClose(c)) picked.push(c);
  }
  const sorted = [...picked].sort((a, b) => b.score - a.score);
  const keep = new Set<Cand>(mustKeep);
  for (const c of sorted) if (keep.size < MAX_SIZE) keep.add(c);
  return sorted.filter((c) => keep.has(c)).map((c) => c.color);
}

function defaultPalette(profile: UserProfile, isAvoided: (argb: number) => boolean): NamedColor[] {
  const favourites = profile.favoriteColors.filter((c) => !isAvoided(c)).slice(0, 4).map(named);
  const base = DEFAULT_NAMES.map(byName)
    .filter((e) => !isAvoided(e.argb))
    .filter((e) => !favourites.some((f) => distance(f.argb, e.argb) < 0.06))
    .map((e) => ({ argb: e.argb, name: e.name }));
  const out = [...favourites, ...base].slice(0, MAX_SIZE);
  if (out.length < MIN_SIZE) {
    const extra = COLOR_NAMES.filter((e) => !isAvoided(e.argb)).filter((e) => !out.some((o) => distance(o.argb, e.argb) < 0.08));
    for (const e of extra.slice(0, MIN_SIZE - out.length)) out.push({ argb: e.argb, name: e.name });
  }
  return out;
}
