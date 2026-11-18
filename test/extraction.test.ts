// Port of GarmentColorAnalysisTest.kt / SkinToneAnalysisTest.kt, plus exact parity with the Kotlin
// implementation (test/golden/kotlin-extraction.json, produced by running the compiled Kotlin
// GarmentColorAnalysis on the same pixels; see 'Parity with the Android app' in README.md).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { nameOf } from '../src/engine/analyzer';
import type { ItemColor } from '../src/engine/model';
import { extractColors } from '../src/image/garment';
import { KotlinRandom } from '../src/image/kotlinRandom';
import { argbOf, deltaEArgb, labOf, toArgb } from '../src/image/labColor';
import { isPlausibleSkin, robustColor, sampleSkin } from '../src/image/skin';
import { assortedCases, beige, grey, navy, nearBlack, red, syntheticCases, white, woodDark, woodLight } from './synthetic';

const near = (expected: number, actual: ItemColor, tol = 10) => deltaEArgb(expected, actual.argb) <= tol;
const hex = (c: number) => '#' + (c & 0xffffff).toString(16).toUpperCase().padStart(6, '0');
const describeColors = (cs: ItemColor[]) => cs.map((c) => `${hex(c.argb)}@${c.proportion.toFixed(2)}`).join(', ');

const cases = Object.fromEntries(syntheticCases().map((c) => [c.name, c]));
const run = (name: string) => {
  const c = cases[name];
  return extractColors(c.pixels, c.w, c.h, c.maxColors);
};

function dominant(name: string, expected: number, colors: ItemColor[], bound: number) {
  expect(colors.length, name).toBeGreaterThan(0);
  const de = deltaEArgb(expected, colors[0].argb);
  expect(de, `${name}: ${describeColors(colors)}`).toBeLessThanOrEqual(bound);
}

describe('GarmentColorAnalysis (ported Kotlin tests)', () => {
  it('navy jumper on white sheet: navy first', () => {
    const cs = run('navyJumperOnWhiteSheet');
    expect(near(navy, cs[0], 12), describeColors(cs)).toBe(true);
    expect(cs.some((c) => near(white, c) && c.proportion > 0.1)).toBe(false);
    expect(cs[0].proportion).toBeGreaterThan(0.8);
  });
  it('beige garment on dark background', () => {
    const cs = run('beigeOnDark');
    expect(near(beige, cs[0])).toBe(true);
    expect(cs.some((c) => near(nearBlack, c) && c.proportion > 0.1)).toBe(false);
  });
  it('red garment on wood', () => {
    const cs = run('redOnWood');
    expect(near(red, cs[0])).toBe(true);
    expect(cs.some((c) => (near(woodLight, c) || near(woodDark, c)) && c.proportion > 0.15)).toBe(false);
  });
  it('striped garment returns both stripe colours', () => {
    const cs = run('striped');
    expect(cs.length).toBeGreaterThanOrEqual(2);
    const top2 = cs.slice(0, 2);
    expect(top2.some((c) => near(red, c))).toBe(true);
    expect(top2.some((c) => near(white, c))).toBe(true);
    top2.forEach((c) => expect(c.proportion >= 0.3 && c.proportion <= 0.7).toBe(true));
    expect(cs.some((c) => near(grey, c) && c.proportion > 0.1)).toBe(false);
  });
  it('white stripes against a white sheet keep navy first', () => {
    expect(near(navy, run('whiteStripesOnWhiteSheet')[0], 12)).toBe(true);
  });
  it('single colour image returns that colour', () => {
    const cs = run('singleColour');
    expect(cs.length).toBe(1);
    expect(near(0xff6b7a3a, cs[0], 5)).toBe(true);
    expect(cs[0].proportion).toBeGreaterThan(0.95);
  });
  it('perfectly flat image returns one colour', () => {
    const cs = run('perfectlyFlat');
    expect(cs.length).toBe(1);
    expect(near(navy, cs[0], 2)).toBe(true);
  });
  it('respects maxColors and ordering', () => {
    const cs = run('maxColorsOrdering');
    expect(cs.length).toBeLessThanOrEqual(3);
    expect([...cs].sort((a, b) => b.proportion - a.proportion)).toEqual(cs);
  });
  it('empty or invalid input returns empty', () => {
    expect(extractColors(new Uint32Array(0), 0, 0, 5)).toEqual([]);
    expect(extractColors(new Uint32Array(10), 10, 10, 5)).toEqual([]);
  });
  it('fully transparent image still returns a colour', () => {
    expect(run('fullyTransparent').length).toBe(1);
  });
  it('white t-shirt on white sheet: white first', () => dominant('white on white', 0xfffafafa, run('whiteTshirtOnWhiteSheet'), 6));
  it('light grey jumper on white sheet', () => dominant('light grey on white', 0xffc4c4c2, run('lightGreyOnWhite'), 6));
  it('black jeans on near-black floor', () => dominant('black on near-black', 0xff161618, run('blackJeansOnNearBlack'), 6));
  it('tan coat on wood floor', () => dominant('tan on wood', 0xffc49a6c, run('tanCoatOnWood'), 8));
  it('pair of black shoes on light floor: black first', () => {
    const cs = run('blackShoesOnLightFloor');
    dominant('black shoes', nearBlack, cs, 8);
    expect(cs.some((c) => near(0xffe6e4e0, c) && c.proportion > 0.1)).toBe(false);
  });
  it('white sneakers on wood', () => {
    const cs = run('whiteSneakersOnWood');
    dominant('white sneakers', 0xfff2f2ee, cs, 8);
    expect(cs.some((c) => (near(woodLight, c) || near(woodDark, c)) && c.proportion > 0.15)).toBe(false);
  });
  it('single off-centre bag', () => dominant('bag', 0xff7a3b1e, run('offCentreBag'), 10));
  it('frame-filling jumper with a chest logo', () => {
    dominant('logo', navy, run('frameFillingJumperLogo'), 12);
    dominant('small logo', navy, run('frameFillingJumperSmallLogo'), 12);
  });
  it('never empty for assorted images', () => {
    for (const c of assortedCases()) expect(extractColors(c.pixels, c.w, c.h, 5).length, c.name).toBeGreaterThan(0);
  });
  it('Lab round trip is stable', () => {
    for (const c of [navy, white, red, beige, nearBlack, 0xff000000, 0xffffffff]) {
      const l = labOf(c);
      expect(deltaEArgb(c, toArgb(l[0], l[1], l[2]))).toBeLessThan(0.6);
    }
  });
});

// ---------------------------------------------------------------- QA photos

const QA_DIR = new URL('./qa-images/', import.meta.url);
export const QA_EXPECTED: Record<string, [number, string]> = {
  '01_navy_jumper_light.png': [0xff1f2a44, 'navy'],
  '02_white_shirt_dark.png': [0xfff6f6f3, 'white'],
  '03_tan_chinos_light.png': [0xffd2b48c, 'tan'],
  '04_jeans_wood.png': [0xff4f6d8f, 'denim blue'],
  '05_black_shoes_light.png': [0xff181818, 'black'],
  '06_camel_coat_dark.png': [0xffc19a6b, 'camel'],
  '07_burgundy_jumper_wood.png': [0xff6d1f2e, 'burgundy'],
  '08_grey_tee_light.png': [0xff8e8e8e, 'grey'],
};

export function readPng(file: URL): [Uint32Array, number, number] {
  const png = PNG.sync.read(readFileSync(file));
  const px = new Uint32Array(png.width * png.height);
  for (let i = 0; i < px.length; i++) {
    const d = png.data;
    px[i] = argbOf(d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]);
  }
  return [px, png.width, png.height];
}

describe('QA photos (qa/test-images): garment colour first', () => {
  for (const [name, [colour, label]] of Object.entries(QA_EXPECTED)) {
    it(`${name} -> ${label}`, () => {
      const [px, w, h] = readPng(new URL(name, QA_DIR));
      const cs = extractColors(px, w, h, 5);
      dominant(name, colour, cs, 10);
      expect(nameOf(cs[0].argb)).toBe(label);
    });
  }
});

// ---------------------------------------------------------------- exact parity with Kotlin

const GOLDEN = new URL('./golden/kotlin-extraction.json', import.meta.url);
describe.runIf(existsSync(GOLDEN))('exact parity with the compiled Kotlin GarmentColorAnalysis', () => {
  const golden: Record<string, [number, number][]> = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {};
  const all = [...syntheticCases(), ...assortedCases()];
  for (const name of Object.keys(golden)) {
    it(name, () => {
      let got: ItemColor[];
      if (name.endsWith('.png')) {
        const [px, w, h] = readPng(new URL(name, QA_DIR));
        got = extractColors(px, w, h, 5);
      } else {
        const c = all.find((x) => x.name === name)!;
        got = extractColors(c.pixels, c.w, c.h, c.maxColors);
      }
      expect(got.map((c) => [c.argb | 0, Number(c.proportion.toFixed(5))])).toEqual(golden[name].map(([a, p]) => [a | 0, Number(p.toFixed(5))]));
    });
  }
  it('covers all QA images', () => {
    expect(readdirSync(QA_DIR).filter((f) => f.endsWith('.png')).every((f) => f in golden)).toBe(true);
  });
});

// ---------------------------------------------------------------- skin tone

const TONES: [string, number][] = [
  ['Monk 1', 0xfff6ede4], ['Monk 3', 0xfff7ead0], ['Monk 5', 0xffd7bd96],
  ['Monk 7', 0xff825c43], ['Monk 9', 0xff3a312a], ['Monk 10', 0xff292420],
];
const f = Math.fround;
const mix = (c: number, o: number, t: number) => {
  const ch = (a: number, b: number) => Math.trunc(f(f(a * f(1 - t)) + f(b * t)));
  return argbOf(ch((c >>> 16) & 0xff, (o >>> 16) & 0xff), ch((c >>> 8) & 0xff, (o >>> 8) & 0xff), ch(c & 0xff, o & 0xff));
};
function patch(tone: number, size: number, seed: number): Uint32Array {
  const rnd = new KotlinRandom(seed);
  const jitter = (v: number) => Math.min(255, Math.max(0, Math.trunc(f(v + f(f(f(f(f(rnd.nextFloat() + rnd.nextFloat()) + rnd.nextFloat()) - 1.5)) * 8)))));
  const out = new Uint32Array(size * size);
  for (let i = 0; i < out.length; i++) {
    const r = jitter((tone >>> 16) & 0xff);
    const g = jitter((tone >>> 8) & 0xff);
    const b = jitter(tone & 0xff);
    const base = argbOf(r, g, b);
    const k = rnd.nextIntUntil(100);
    if (k < 10) out[i] = mix(base, 0xffffffff, f(f(0.45) + f(rnd.nextFloat() * f(0.4))));
    else if (k < 20) out[i] = mix(base, 0xff000000, f(f(0.35) + f(rnd.nextFloat() * f(0.35))));
    else if (k < 23) out[i] = 0xff2f55c8;
    else if (k < 25) out[i] = 0xff3c8d4a;
    else out[i] = base;
  }
  return out;
}

describe('SkinToneAnalysis (ported Kotlin tests)', () => {
  it('six Monk tones are sampled accurately despite highlights, shadows and outliers', () => {
    TONES.forEach(([name, tone], index) => {
      const s = sampleSkin(patch(tone, 48, index + 10), 48, 48);
      expect(s, name).not.toBeNull();
      expect(deltaEArgb(tone, s!), name).toBeLessThan(5);
    });
  });
  it('deep and fair tones pass the plausibility rule', () => {
    for (const [, t] of TONES) {
      const l = labOf(t);
      expect(isPlausibleSkin(l[0], l[1], l[2])).toBe(true);
    }
  });
  it('ordering is preserved, fair lighter than deep', () => {
    const L = TONES.map(([, t], i) => labOf(sampleSkin(patch(t, 32, 100 + i), 32, 32)!)[0]);
    expect(L[0]).toBeGreaterThan(L[2]);
    expect(L[2]).toBeGreaterThan(L[3]);
    expect(L[3]).toBeGreaterThan(L[5]);
  });
  it('no skin in region returns null', () => {
    expect(sampleSkin(new Uint32Array(900).fill(0xff2f55c8), 30, 30)).toBeNull();
  });
  it('empty region returns null', () => {
    expect(sampleSkin(new Uint32Array(0), 0, 0)).toBeNull();
  });
  it('robustColor ignores small outliers', () => {
    const rnd = new KotlinRandom(9);
    const camel = 0xffc19a6b;
    const px = new Uint32Array(400);
    for (let i = 0; i < 400; i++) px[i] = rnd.nextIntUntil(100) < 8 ? 0xff000000 : camel;
    expect(deltaEArgb(camel, robustColor(px, 20, 20)!)).toBeLessThan(1.5);
  });
});
