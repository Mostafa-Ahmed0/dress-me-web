// Finishes a piece that was cut out of its photo, as a shop's photographer would: it hangs straight, the light on it is
// even, and its folds are softer. Only the brightness of its own pixels is changed, so a print, a seam or a button is
// always the real one. (An image model paints a new piece instead: see src/ui/shop.ts.)

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const encode = (l: number) => 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
/** Keeps the noise of black clothes out of it. */
const DARK = 0.004;

/** The average of the pixels within [r] of each one, of those that [count]. */
function around(v: Float32Array, count: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (from: Float32Array, n: number, lines: number, step: number, next: number) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      let sum = 0;
      for (let i = -r; i < n; i++) {
        if (i + r < n) sum += from[l * next + (i + r) * step];
        if (i - r - 1 >= 0) sum -= from[l * next + (i - r - 1) * step];
        if (i >= 0) to[l * next + i * step] = sum;
      }
    }
    return to;
  };
  const both = (x: Float32Array) => pass(pass(x, w, h, 1, w), h, w, w, 1);
  const [sum, n] = [both(v.map((x, i) => x * count[i])), both(count)];
  return sum.map((s, i) => (n[i] > 0.5 ? s / n[i] : 0));
}
/** Smooth, except where it changes by much more than the square root of [eps] (a guided filter, guided by itself). */
function smooth(v: Float32Array, count: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const mean = around(v, count, w, h, r);
  const a = around(v.map((x) => x * x), count, w, h, r).map((q, i) => { const s = Math.max(0, q - mean[i] ** 2); return s / (s + eps); });
  const b = around(mean.map((m, i) => m * (1 - a[i])), count, w, h, r);
  const k = around(a, count, w, h, r);
  return v.map((x, i) => k[i] * x + b[i]);
}

/** The slope of light over the whole piece: a plane, a little bent. Zero in the middle. */
function slope(v: Float32Array, count: Float32Array, w: number, h: number): Float32Array {
  const size = Math.max(w, h);
  const terms = (i: number) => { const [x, y] = [(i % w) / size - 0.5, Math.floor(i / w) / size - 0.5]; return [1, x, y, x * y, x * x, y * y]; };
  const N = 6;
  const m = Array.from({ length: N }, () => new Float64Array(N + 1));
  for (let i = 0; i < v.length; i += 7) {
    if (!count[i]) continue;
    const t = terms(i);
    for (let a = 0; a < N; a++) { for (let b = 0; b < N; b++) m[a][b] += t[a] * t[b]; m[a][N] += t[a] * v[i]; }
  }
  for (let a = 0; a < N; a++) {
    m[a][a] += 1e-3; // a narrow piece says little about one of the directions
    for (let b = 0; b < N; b++) if (b !== a) { const f = m[b][a] / m[a][a]; for (let c = a; c <= N; c++) m[b][c] -= f * m[a][c]; }
  }
  const k = m.map((row, a) => row[N] / row[a]);
  const out = v.map((_, i) => (count[i] ? terms(i).reduce((s, t, a) => s + t * k[a], 0) : 0));
  let [sum, n] = [0, 0];
  for (let i = 0; i < out.length; i++) if (count[i]) { sum += out[i]; n++; }
  return out.map((x, i) => (count[i] ? x - sum / n : 0));
}

/** So much of an uneven light is taken off, and at most so many stops of it. */
const LIGHT = 0.6;
const MOST_LIGHT = 0.8;
/** So much of a fold is taken off. One much deeper than this (in stops) is an edge, a stripe or a print, and stays. */
const FOLDS = 0.6;
const DEEP = 0.32;

/** Evens out the light on a cut-out piece and softens its folds, in place. */
export function evenOut(rgba: Uint8ClampedArray, w: number, h: number): void {
  const n = w * h;
  const size = Math.max(w, h);
  const [count, light] = [new Float32Array(n), new Float32Array(n)];
  // Which colour it is, whatever the light: where that changes, it is no fold.
  const [red, blue] = [new Float32Array(n), new Float32Array(n)];
  let any = false;
  for (let i = 0; i < n; i++) {
    if (rgba[i * 4 + 3] < 230) continue;
    const [r, g, b] = [LINEAR[rgba[i * 4]], LINEAR[rgba[i * 4 + 1]], LINEAR[rgba[i * 4 + 2]]];
    any = true;
    count[i] = 1;
    light[i] = Math.log2(0.2126 * r + 0.7152 * g + 0.0722 * b + DARK);
    red[i] = Math.log2((r + 0.02) / (g + 0.02));
    blue[i] = Math.log2((b + 0.02) / (g + 0.02));
  }
  if (!any) return;
  const uneven = slope(light, count, w, h).map((x) => LIGHT * Math.max(-MOST_LIGHT, Math.min(MOST_LIGHT, x)));
  const level = light.map((x, i) => x - uneven[i]);
  const [few, many] = [Math.max(2, Math.round(size / 150)), Math.max(4, Math.round(size / 18))];
  const fine = smooth(level, count, w, h, few, 0.02); // without threads and seams
  const broad = smooth(fine, count, w, h, many, 0.1);
  const other = [red, blue].map((c) => { const near = around(c, count, w, h, few); const far = around(c, count, w, h, many); return near.map((x, i) => Math.abs(x - far[i])); });
  const gain = light.map((_, i) => {
    if (!count[i]) return 0;
    const fold = fine[i] - broad[i];
    const hue = Math.max(other[0][i], other[1][i]);
    return -uneven[i] - fold * FOLDS * Math.exp(-((fold / DEEP) ** 4) - (hue / 0.25) ** 2);
  });
  const edge = around(gain, count, w, h, 3); // the soft edge goes with what is next to it
  for (let i = 0; i < n; i++) {
    if (!rgba[i * 4 + 3]) continue;
    const g = 2 ** (count[i] ? gain[i] : edge[i]);
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(encode(LINEAR[rgba[i * 4 + c]] * g));
  }
}

const SIDE = 120;
const MOST_TILT = 20;
/** How alike its two sides must be when it hangs straight, and how much more than as it lies. */
const ALIKE = 0.82;
const BETTER = 0.03;
/** By how many degrees to turn a piece (clockwise) so that its two sides are most alike; 0 if it is fine as it is. */
export function tiltOf(alpha: ArrayLike<number>, w: number, h: number): number {
  const scale = SIDE / Math.max(w, h);
  const points: [number, number][] = [];
  for (let y = 0; y < h * scale; y++) for (let x = 0; x < w * scale; x++) {
    if (alpha[Math.min(h - 1, Math.round(y / scale)) * w + Math.min(w - 1, Math.round(x / scale))] > 127) points.push([x - (w * scale) / 2, y - (h * scale) / 2]);
  }
  if (!points.length) return 0;
  const E = SIDE * 2;
  const alike = (deg: number) => {
    const [sin, cos] = [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
    const grid = new Uint8Array(E * E);
    const cells: [number, number][] = [];
    let sum = 0;
    for (const [x, y] of points) {
      const [u, v] = [Math.round(x * cos - y * sin + E / 2), Math.round(x * sin + y * cos + E / 2)];
      if (grid[v * E + u]) continue;
      grid[v * E + u] = 1;
      cells.push([u, v]);
      sum += u;
    }
    let best = 0;
    for (let d = -6; d <= 6; d++) {
      const axis = Math.round((2 * sum) / cells.length) + d;
      let both = 0;
      for (const [u, v] of cells) if (axis - u >= 0 && axis - u < E && grid[v * E + axis - u]) both++;
      best = Math.max(best, both / (2 * cells.length - both));
    }
    return best;
  };
  const now = alike(0);
  let [turn, most] = [0, now];
  for (let deg = -MOST_TILT; deg <= MOST_TILT; deg++) { const a = alike(deg); if (a > most) [turn, most] = [deg, a]; }
  return most >= ALIKE && most - now >= BETTER ? turn : 0;
}
