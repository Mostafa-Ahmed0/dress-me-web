// Synthetic garment photos from GarmentColorAnalysisTest.kt, generated with the same Kotlin Random sequences.
import { KotlinRandom } from '../src/image/kotlinRandom';
import { argbOf } from '../src/image/labColor';

const f = Math.fround;
export const W = 200;
export const H = 260;

export const navy = 0xff1f2a4d, white = 0xfff4f4f2, red = 0xffb8232f, beige = 0xffd8c3a0, nearBlack = 0xff141414,
  woodLight = 0xffb07a48, woodDark = 0xff8a5a32, grey = 0xff9a9a9a;

const R = (c: number) => (c >>> 16) & 0xff;
const G = (c: number) => (c >>> 8) & 0xff;
const B = (c: number) => c & 0xff;

export function noisy(c: number, rnd: KotlinRandom, amp = 6, shade = 1): number {
  const ch = (v: number) => Math.min(255, Math.max(0, Math.trunc(f(f(v * f(shade)) + rnd.nextIntRange(-amp, amp + 1)))));
  // Kotlin evaluates Argb.of(ch(r), ch(g), ch(b)) left to right.
  const r = ch(R(c));
  const g = ch(G(c));
  const b = ch(B(c));
  return argbOf(r, g, b);
}

type Fn = (x: number, y: number) => number;
type Pred = (x: number, y: number) => boolean;

export function jumperShape(x: number, y: number): boolean {
  const body = x >= 50 && x < 150 && y >= 50 && y < 220;
  const sleeves = y >= 55 && y < 130 && ((x >= 20 && x < 50) || (x >= 150 && x < 180));
  return body || sleeves;
}

export function image(garment: Fn, background: Fn, inGarment: Pred = jumperShape): Uint32Array {
  const out = new Uint32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = Math.trunc(i / W);
    out[i] = inGarment(x, y) ? garment(x, y) : background(x, y);
  }
  return out;
}

const wood = (x: number, y: number) => (Math.trunc((y + (Math.trunc(x / 9) % 4)) / 5) % 2 === 0 ? woodLight : woodDark);

function ellipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1.0;
}

function shadowed(base: Fn, rnd: KotlinRandom, garment: Pred = jumperShape): Fn {
  return (x, y) => {
    const nearEdge = !garment(x, y) && (garment(x - 5, y) || garment(x, y - 5) || garment(x - 3, y - 3));
    return noisy(base(x, y), rnd, 4, nearEdge ? f(0.86) : 1);
  };
}

export interface SynthCase {
  name: string;
  pixels: Uint32Array;
  w: number;
  h: number;
  maxColors: number;
}

export function syntheticCases(): SynthCase[] {
  const cases: SynthCase[] = [];
  const add = (name: string, pixels: Uint32Array, maxColors = 5, w = W, h = H) => cases.push({ name, pixels, w, h, maxColors });
  {
    const rnd = new KotlinRandom(1);
    add('navyJumperOnWhiteSheet', image((_x, y) => noisy(navy, rnd, 6, Math.trunc(y / 12) % 3 === 0 ? f(0.75) : 1), (x) => noisy(white, rnd, 4, f(1 - f(x / 2000)))));
  }
  {
    const rnd = new KotlinRandom(2);
    add('beigeOnDark', image(() => noisy(beige, rnd), () => noisy(nearBlack, rnd, 4)));
  }
  {
    const rnd = new KotlinRandom(3);
    add('redOnWood', image(() => noisy(red, rnd), (x, y) => noisy(wood(x, y), rnd, 8)));
  }
  {
    const rnd = new KotlinRandom(4);
    add('striped', image((_x, y) => noisy(Math.trunc(y / 10) % 2 === 0 ? red : white, rnd), () => noisy(grey, rnd, 4)));
  }
  {
    const rnd = new KotlinRandom(5);
    add('whiteStripesOnWhiteSheet', image((_x, y) => noisy(Math.trunc(y / 14) % 3 === 0 ? white : navy, rnd), () => noisy(white, rnd, 3)));
  }
  {
    const rnd = new KotlinRandom(6);
    const olive = 0xff6b7a3a;
    const px = new Uint32Array(W * H);
    for (let i = 0; i < px.length; i++) px[i] = noisy(olive, rnd, 3);
    add('singleColour', px);
  }
  add('perfectlyFlat', new Uint32Array(64 * 64).fill(navy), 5, 64, 64);
  {
    const rnd = new KotlinRandom(7);
    const palette = [red, navy, beige, 0xff2e7d32, 0xffffc107, 0xff6a1b9a];
    add('maxColorsOrdering', image((x) => noisy(palette[Math.trunc(x / 22) % palette.length], rnd), () => noisy(grey, rnd, 3)), 3);
  }
  add('fullyTransparent', new Uint32Array(16 * 16).fill(0x00ffffff), 5, 16, 16);
  {
    const rnd = new KotlinRandom(11);
    const shirt = 0xfffafafa;
    const sheet = 0xffedebe6;
    add(
      'whiteTshirtOnWhiteSheet',
      image(
        (x, y) => {
          const edge = !jumperShape(x - 4, y) || !jumperShape(x + 4, y) || !jumperShape(x, y + 4);
          return noisy(shirt, rnd, 3, edge ? f(0.9) : Math.trunc(y / 16) % 4 === 0 ? f(0.95) : 1);
        },
        shadowed(() => sheet, rnd),
      ),
    );
  }
  {
    const rnd = new KotlinRandom(12);
    const gj = 0xffc4c4c2;
    const sheet = 0xfff3f2ef;
    add('lightGreyOnWhite', image((_x, y) => noisy(gj, rnd, 4, Math.trunc(y / 14) % 3 === 0 ? f(0.92) : 1), shadowed(() => sheet, rnd)));
  }
  {
    const rnd = new KotlinRandom(13);
    const jeans = 0xff161618;
    const floor = 0xff2a2724;
    const shape: Pred = (x, y) => ((x >= 55 && x < 98) || (x >= 102 && x < 145)) && y >= 30 && y < 235 || (x >= 55 && x < 145 && y >= 30 && y < 70);
    add('blackJeansOnNearBlack', image(() => noisy(jeans, rnd, 3), () => noisy(floor, rnd, 4), shape));
  }
  {
    const rnd = new KotlinRandom(14);
    const tan = 0xffc49a6c;
    add('tanCoatOnWood', image((_x, y) => noisy(tan, rnd, 5, Math.trunc(y / 18) % 3 === 0 ? f(0.9) : 1), (x, y) => noisy(wood(x, y), rnd, 8)));
  }
  {
    const rnd = new KotlinRandom(21);
    const floor = 0xffe6e4e0;
    const shoes: Pred = (x, y) => ellipse(x, y, 58, 140, 36, 26) || ellipse(x, y, 142, 140, 36, 26);
    add('blackShoesOnLightFloor', image(() => noisy(nearBlack, rnd, 4), (x, y) => noisy(floor, rnd, 4, f(1 - f((x + y) / 4000))), shoes));
  }
  {
    const rnd = new KotlinRandom(22);
    const sneaker = 0xfff2f2ee;
    const shoes: Pred = (x, y) => ellipse(x, y, 60, 130, 34, 24) || ellipse(x, y, 140, 138, 34, 24);
    add('whiteSneakersOnWood', image(() => noisy(sneaker, rnd, 3), (x, y) => noisy(wood(x, y), rnd, 8), shoes));
  }
  {
    const rnd = new KotlinRandom(23);
    const bag = 0xff7a3b1e;
    const sheet = 0xfff1f0ec;
    const shape: Pred = (x, y) => {
      const body = x >= 18 && x < 98 && y >= 150 && y < 235;
      const handle = ellipse(x, y, 58, 150, 30, 32) && !ellipse(x, y, 58, 150, 22, 24) && y < 150;
      return body || handle;
    };
    add('offCentreBag', image((_x, y) => noisy(bag, rnd, 4, y > 225 ? f(0.85) : 1), () => noisy(sheet, rnd, 3), shape));
  }
  {
    const rnd = new KotlinRandom(24);
    const logo: Pred = (x, y) => x >= 72 && x < 128 && y >= 95 && y < 140;
    add('frameFillingJumperLogo', image(() => noisy(white, rnd, 3), (_x, y) => noisy(navy, rnd, 4, Math.trunc(y / 15) % 4 === 0 ? f(0.85) : 1), logo));
    const small: Pred = (x, y) => x >= 88 && x < 112 && y >= 110 && y < 128;
    add('frameFillingJumperSmallLogo', image(() => noisy(red, rnd, 3), () => noisy(navy, rnd, 4), small));
  }
  return cases;
}

/** neverEmpty_forAssortedImages: 25 random images. */
export function assortedCases(): SynthCase[] {
  const rnd = new KotlinRandom(15);
  const out: SynthCase[] = [];
  for (let k = 0; k < 25; k++) {
    const bg = argbOf(rnd.nextIntUntil(256), rnd.nextIntUntil(256), rnd.nextIntUntil(256));
    const fg = k % 3 === 0 ? bg : argbOf(rnd.nextIntUntil(256), rnd.nextIntUntil(256), rnd.nextIntUntil(256));
    out.push({ name: `assorted${k}`, pixels: image(() => noisy(fg, rnd, 3), () => noisy(bg, rnd, 3)), w: W, h: H, maxColors: 5 });
  }
  return out;
}
