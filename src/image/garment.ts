// Port of image/GarmentColorAnalysis.kt over raw ARGB pixels (row-major Uint32 0xAARRGGBB).
// Float arithmetic is reproduced with Math.fround so the result matches the Kotlin code.
import { itemColor, type ItemColor } from '../engine/model';
import { KotlinRandom } from './kotlinRandom';
import { deltaE, fromArgb, shadingDistance, toArgb } from './labColor';

const f = Math.fround;

export const MAX_EDGE = 128;
const BORDER_FRACTION = f(0.06);
const BG_MIN_BORDER_SHARE = f(0.18);
const BG_CENTRE_DOMINANCE = f(0.55);
const MIN_FOREGROUND_SHARE = f(0.08);
const CLUSTERS = 7;
const MERGE_DISTANCE = 12;
const MIN_PROPORTION = f(0.05);
const BG_CLUSTER_DISCOUNT = f(0.15);
const CORE_RADIUS = f(0.15);
const MAX_CENTRAL_REMOVAL = 0.5;
const OBJ_MAX_BORDER_CLUSTERS = 3;
const OBJ_MAX_BORDER_SPREAD = 10;
const OBJ_MIN_BORDER_COVERAGE = f(0.9);
const OBJ_MIN_CORE_BACKGROUND = f(0.4);
const OBJ_MIN_REMAINDER = f(0.06);
const OBJ_GROW_STEP = 5;
const OBJ_GROW_LOOSENESS = 2.5;
const OBJ_MIN_SPECK = f(0.005);
const OBJ_MIN_SOLIDITY = f(0.35);
const NORMAL_SIGMA = f(0.32);
const NORMAL_FLOOR = 0.25;
const FALLBACK_SIGMA = f(0.2);
const FALLBACK_FLOOR = f(0.03);
const FALLBACK_MERGE_DISTANCE = 7;
const MAX_ITERATIONS = 16;
const F_MAX = 3.4028234663852886e38;
const F13 = f(1.3);
const F03 = f(0.3);
const F07 = f(0.7);
const F025 = 0.25;

interface Model {
  l: number;
  a: number;
  b: number;
  threshold: number;
}

export class Cluster {
  constructor(public l: number, public a: number, public b: number, public weight = 0) {}
}

const alpha = (p: number) => p >>> 24;

/** Math.round(float) as Java does it for a Float argument. */
const roundF = (x: number) => Math.floor(f(x + 0.5));

function centreWeight(x: number, y: number, sw: number, sh: number, sigma: number, floor: number): number {
  const dx = f(f(f(x + 0.5) / sw) - 0.5);
  const dy = f(f(f(y + 0.5) / sh) - 0.5);
  const e = f(Math.exp(f(-f(f(dx * dx) + f(dy * dy)) / f(f(2 * sigma) * sigma))));
  return f(floor + f(f(1 - floor) * e));
}

function nearest(lab: Float32Array, i: number, clusters: Cluster[]): number {
  let best = 0;
  let bestD = F_MAX;
  for (let k = 0; k < clusters.length; k++) {
    const c = clusters[k];
    const dl = f(lab[i * 3] - c.l);
    const da = f(lab[i * 3 + 1] - c.a);
    const db = f(lab[i * 3 + 2] - c.b);
    const d = f(f(f(dl * dl) + f(da * da)) + f(db * db));
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  return best;
}

function matches(lab: Float32Array, i: number, m: Model): boolean {
  return f(shadingDistance(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], m.l, m.a, m.b) * F13) <= m.threshold;
}
const matchesAny = (lab: Float32Array, i: number, models: Model[]) => models.some((m) => matches(lab, i, m));

function forNeighbours(i: number, sw: number, sh: number, visit: (j: number) => void) {
  const x = i % sw;
  const y = (i / sw) | 0;
  if (x > 0) visit(i - 1);
  if (x < sw - 1) visit(i + 1);
  if (y > 0) visit(i - sw);
  if (y < sh - 1) visit(i + sw);
}

/** Deterministic weighted k-means++ / Lloyd in Lab. Returns only non-empty clusters. */
export function weightedKMeans(lab: Float32Array, weight: Float32Array, samples: number[], k: number): Cluster[] {
  if (samples.length === 0) return [];
  const random = new KotlinRandom(42);
  const centres: Cluster[] = [];
  const first = samples[random.nextIntUntil(samples.length)];
  centres.push(new Cluster(lab[first * 3], lab[first * 3 + 1], lab[first * 3 + 2]));
  const d2 = new Float32Array(samples.length);
  while (centres.length < k) {
    let total = 0;
    for (let idx = 0; idx < samples.length; idx++) {
      const i = samples[idx];
      const c = centres[nearest(lab, i, centres)];
      const dl = f(lab[i * 3] - c.l);
      const da = f(lab[i * 3 + 1] - c.a);
      const db = f(lab[i * 3 + 2] - c.b);
      d2[idx] = f(f(f(f(dl * dl) + f(da * da)) + f(db * db)) * weight[i]);
      total += d2[idx];
    }
    if (total < 1e-3) break;
    let target = random.nextDouble() * total;
    let chosen = samples[samples.length - 1];
    for (let idx = 0; idx < samples.length; idx++) {
      target -= d2[idx];
      if (target <= 0) {
        chosen = samples[idx];
        break;
      }
    }
    centres.push(new Cluster(lab[chosen * 3], lab[chosen * 3 + 1], lab[chosen * 3 + 2]));
  }
  const assign = new Int32Array(samples.length);
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    let changed = false;
    for (let idx = 0; idx < samples.length; idx++) {
      const c = nearest(lab, samples[idx], centres);
      if (c !== assign[idx] || iteration === 0) {
        if (c !== assign[idx]) changed = true;
        assign[idx] = c;
      }
    }
    const n = centres.length;
    const sl = new Float64Array(n);
    const sa = new Float64Array(n);
    const sb = new Float64Array(n);
    const sw = new Float64Array(n);
    for (let idx = 0; idx < samples.length; idx++) {
      const i = samples[idx];
      const c = assign[idx];
      const w = weight[i];
      sl[c] += lab[i * 3] * w;
      sa[c] += lab[i * 3 + 1] * w;
      sb[c] += lab[i * 3 + 2] * w;
      sw[c] += w;
    }
    for (let c = 0; c < n; c++) {
      const centre = centres[c];
      centre.weight = f(sw[c]);
      if (sw[c] > 0) {
        centre.l = f(sl[c] / sw[c]);
        centre.a = f(sa[c] / sw[c]);
        centre.b = f(sb[c] / sw[c]);
      }
    }
    if (!changed && iteration > 0) return centres.filter((c) => c.weight > 0);
  }
  return centres.filter((c) => c.weight > 0);
}

/** Repeatedly merges the closest pair of clusters whose difference looks like shading. */
export function mergeShading(input: Cluster[], maxDistance = MERGE_DISTANCE): Cluster[] {
  const list = input.map((c) => new Cluster(c.l, c.a, c.b, c.weight));
  while (list.length > 1) {
    let bi = -1;
    let bj = -1;
    let best = F_MAX;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const p = list[i];
        const q = list[j];
        const d = shadingDistance(p.l, p.a, p.b, q.l, q.a, q.b);
        if (d < best) {
          best = d;
          bi = i;
          bj = j;
        }
      }
    }
    if (best > maxDistance) break;
    const p = list[bi];
    const q = list.splice(bj, 1)[0];
    const w = f(p.weight + q.weight);
    if (w > 0) {
      p.l = f(f(f(p.l * p.weight) + f(q.l * q.weight)) / w);
      p.a = f(f(f(p.a * p.weight) + f(q.a * q.weight)) / w);
      p.b = f(f(f(p.b * p.weight) + f(q.b * q.weight)) / w);
    }
    p.weight = w;
  }
  return list;
}

function modelFor(c: Cluster, spread: number): Model {
  return { l: c.l, a: c.a, b: c.b, threshold: Math.min(22, Math.max(10, f(f(spread * 2.5) + 6))) };
}

function spreadOf(lab: Float32Array, border: number[], clusters: Cluster[], ci: number): number {
  const c = clusters[ci];
  let sq = 0;
  let count = 0;
  for (const i of border) {
    if (nearest(lab, i, clusters) === ci) {
      const d = deltaE(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], c.l, c.a, c.b);
      sq += f(d * d);
      count++;
    }
  }
  return count > 0 ? f(Math.sqrt(sq / count)) : 0;
}

export function backgroundModels(lab: Float32Array, valid: Uint8Array, border: number[], sw: number, sh: number): Model[] {
  if (border.length < 8) return [];
  const unit = new Float32Array(lab.length / 3).fill(1);
  const clusters = weightedKMeans(lab, unit, border, 3);
  const total = border.length;
  const cx0 = Math.trunc(f(sw * F03));
  const cx1 = Math.max(cx0 + 1, Math.trunc(f(sw * F07)));
  const cy0 = Math.trunc(f(sh * F03));
  const cy1 = Math.max(cy0 + 1, Math.trunc(f(sh * F07)));
  const models: Model[] = [];
  clusters.forEach((c, ci) => {
    if (f(c.weight / total) < BG_MIN_BORDER_SHARE) return;
    const model = modelFor(c, spreadOf(lab, border, clusters, ci));
    let central = 0;
    let centralMatch = 0;
    for (let y = cy0; y < Math.min(cy1, sh); y++) {
      for (let x = cx0; x < Math.min(cx1, sw); x++) {
        const i = y * sw + x;
        if (!valid[i]) continue;
        central++;
        if (matches(lab, i, model)) centralMatch++;
      }
    }
    if (central > 0 && f(centralMatch / central) > BG_CENTRE_DOMINANCE) return;
    models.push(model);
  });
  return models;
}

export function objectsOnBackground(
  lab: Float32Array, valid: Uint8Array, border: number[], inCore: Uint8Array, sw: number, sh: number,
): Uint8Array | null {
  if (border.length < 8) return null;
  const n = sw * sh;
  const unit = new Float32Array(n).fill(1);
  const clusters = weightedKMeans(lab, unit, border, OBJ_MAX_BORDER_CLUSTERS)
    .map((c, i) => ({ c, i }))
    .sort((p, q) => q.c.weight - p.c.weight)
    .map((x) => x.c);
  const total = border.length;
  const models: Model[] = [];
  let covered = 0;
  for (let ci = 0; ci < clusters.length; ci++) {
    const c = clusters[ci];
    if (covered >= OBJ_MIN_BORDER_COVERAGE) break;
    if (f(c.weight / total) < MIN_PROPORTION) break;
    const spread = spreadOf(lab, border, clusters, ci);
    if (spread > OBJ_MAX_BORDER_SPREAD) return null;
    models.push(modelFor(c, spread));
    covered = f(covered + f(c.weight / total));
  }
  if (models.length === 0 || covered < OBJ_MIN_BORDER_COVERAGE) return null;

  const connected = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (const i of border) {
    if (matchesAny(lab, i, models) && !connected[i]) {
      connected[i] = 1;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const i = queue[head++];
    forNeighbours(i, sw, sh, (j) => {
      if (
        !connected[j] && valid[j] &&
        (matchesAny(lab, j, models) ||
          (deltaE(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], lab[j * 3], lab[j * 3 + 1], lab[j * 3 + 2]) <= OBJ_GROW_STEP &&
            models.some((m) => shadingDistance(lab[j * 3], lab[j * 3 + 1], lab[j * 3 + 2], m.l, m.a, m.b) <= f(m.threshold * OBJ_GROW_LOOSENESS))))
      ) {
        connected[j] = 1;
        queue[tail++] = j;
      }
    });
  }
  const isBg = new Uint8Array(n);
  for (let i = 0; i < n; i++) isBg[i] = valid[i] && (connected[i] || matchesAny(lab, i, models)) ? 1 : 0;

  let coreSize = 0;
  for (let i = 0; i < n; i++) if (inCore[i]) coreSize++;
  if (coreSize === 0) return null;
  const seen = new Uint8Array(n);
  let largestCoreBg = 0;
  for (let start = 0; start < n; start++) {
    if (!inCore[start] || !connected[start] || seen[start]) continue;
    let size = 0;
    head = 0;
    tail = 0;
    seen[start] = 1;
    queue[tail++] = start;
    while (head < tail) {
      const i = queue[head++];
      size++;
      forNeighbours(i, sw, sh, (j) => {
        if (inCore[j] && connected[j] && !seen[j]) {
          seen[j] = 1;
          queue[tail++] = j;
        }
      });
    }
    largestCoreBg = Math.max(largestCoreBg, size);
  }
  if (largestCoreBg < f(OBJ_MIN_CORE_BACKGROUND * coreSize)) return null;

  let validCount = 0;
  for (let i = 0; i < n; i++) if (valid[i]) validCount++;
  const minSpeck = Math.max(4, Math.trunc(f(validCount * OBJ_MIN_SPECK)));
  const objects = new Uint8Array(n);
  const label = new Uint8Array(n);
  let objectCount = 0;
  let bestSize = 0;
  let bestSolidity = 0;
  for (let start = 0; start < n; start++) {
    if (!valid[start] || isBg[start] || label[start]) continue;
    head = 0;
    tail = 0;
    label[start] = 1;
    queue[tail++] = start;
    let x0 = sw, x1 = -1, y0 = sh, y1 = -1;
    while (head < tail) {
      const i = queue[head++];
      const x = i % sw;
      const y = (i / sw) | 0;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      forNeighbours(i, sw, sh, (j) => {
        if (valid[j] && !isBg[j] && !label[j]) {
          label[j] = 1;
          queue[tail++] = j;
        }
      });
    }
    const size = tail;
    if (size < minSpeck) continue;
    for (let k = 0; k < size; k++) objects[queue[k]] = 1;
    objectCount += size;
    if (size > bestSize) {
      bestSize = size;
      bestSolidity = f(size / ((x1 - x0 + 1) * (y1 - y0 + 1)));
    }
  }
  if (objectCount < f(OBJ_MIN_REMAINDER * validCount) || bestSolidity < OBJ_MIN_SOLIDITY) return null;
  return objects;
}

function toItemColors(merged: Cluster[], maxColors: number): ItemColor[] {
  let s = 0;
  for (const c of merged) s += c.weight;
  const sum = f(s);
  const sorted = [...merged].sort((a, b) => b.weight - a.weight);
  if (sum <= 0) return sorted.slice(0, 1).map((c) => itemColor(toArgb(c.l, c.a, c.b), 1));
  return sorted
    .filter((c, index) => index === 0 || f(c.weight / sum) >= MIN_PROPORTION)
    .slice(0, maxColors)
    .map((c) => itemColor(toArgb(c.l, c.a, c.b), f(c.weight / sum)));
}

/** Dominant garment colours, dominant first. `pixels` are packed 0xAARRGGBB values. */
export function extractColors(pixels: Uint32Array | number[], width: number, height: number, maxColors: number): ItemColor[] {
  if (maxColors <= 0 || width <= 0 || height <= 0 || pixels.length < width * height) return [];
  const step = Math.max(1, Math.ceil(Math.max(width, height) / MAX_EDGE));
  const sw = Math.trunc((width + step - 1) / step);
  const sh = Math.trunc((height + step - 1) / step);
  const n = sw * sh;
  const lab = new Float32Array(n * 3);
  const valid = new Uint8Array(n);
  let anyOpaque = false;
  for (let i = 0; i < width * height; i++) if (alpha(pixels[i]) >= 128) { anyOpaque = true; break; }
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const p = pixels[y * step * width + x * step];
      const i = y * sw + x;
      if (!anyOpaque || alpha(p) >= 128) {
        valid[i] = 1;
        fromArgb(p, lab, i * 3);
      }
    }
  }
  const inCore = new Uint8Array(n);
  const inCentralBox = new Uint8Array(n);
  const coreR2 = f(CORE_RADIUS * CORE_RADIUS);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      const dx = f(f(f(x + 0.5) / sw) - 0.5);
      const dy = f(f(f(y + 0.5) / sh) - 0.5);
      inCore[i] = f(f(dx * dx) + f(dy * dy)) <= coreR2 ? 1 : 0;
      inCentralBox[i] = dx >= -F025 && dx <= F025 && dy >= -F025 && dy <= F025 ? 1 : 0;
    }
  }
  const ring = Math.max(1, roundF(f(Math.min(sw, sh) * BORDER_FRACTION)));
  const border: number[] = [];
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      if (valid[i] && (x < ring || y < ring || x >= sw - ring || y >= sh - ring)) border.push(i);
    }
  }
  const models = backgroundModels(lab, valid, border, sw, sh);

  const objects = objectsOnBackground(lab, valid, border, inCore, sw, sh);
  if (objects) {
    const ow = new Float32Array(n);
    const os: number[] = [];
    for (let i = 0; i < n; i++) if (objects[i]) { ow[i] = 1; os.push(i); }
    return toItemColors(mergeShading(weightedKMeans(lab, ow, os, CLUSTERS), MERGE_DISTANCE), maxColors);
  }

  const isBg = new Uint8Array(n);
  if (models.length) {
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    for (const i of border) {
      if (!inCore[i] && matchesAny(lab, i, models)) {
        isBg[i] = 1;
        queue[tail++] = i;
      }
    }
    while (head < tail) {
      const i = queue[head++];
      forNeighbours(i, sw, sh, (j) => {
        if (!isBg[j] && valid[j] && !inCore[j] && matchesAny(lab, j, models)) {
          isBg[j] = 1;
          queue[tail++] = j;
        }
      });
    }
  }

  let totalWeight = 0;
  let fgWeight = 0;
  let boxCount = 0;
  let boxRemoved = 0;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      if (!valid[i]) continue;
      const w = centreWeight(x, y, sw, sh, NORMAL_SIGMA, NORMAL_FLOOR);
      totalWeight = f(totalWeight + w);
      if (!isBg[i]) fgWeight = f(fgWeight + w);
      if (inCentralBox[i]) {
        boxCount++;
        if (isBg[i]) boxRemoved++;
      }
    }
  }
  const trusted =
    models.length > 0 && fgWeight >= f(MIN_FOREGROUND_SHARE * totalWeight) && (boxCount === 0 || f(boxRemoved / boxCount) <= MAX_CENTRAL_REMOVAL);

  const weight = new Float32Array(n);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      if (!valid[i]) continue;
      weight[i] = !trusted ? centreWeight(x, y, sw, sh, FALLBACK_SIGMA, FALLBACK_FLOOR) : isBg[i] ? 0 : centreWeight(x, y, sw, sh, NORMAL_SIGMA, NORMAL_FLOOR);
    }
  }
  const samples: number[] = [];
  for (let i = 0; i < n; i++) if (valid[i] && weight[i] > 0) samples.push(i);
  if (samples.length === 0) return [];

  const clusters = weightedKMeans(lab, weight, samples, CLUSTERS);
  const merged = mergeShading(clusters, trusted ? MERGE_DISTANCE : FALLBACK_MERGE_DISTANCE);
  if (trusted && merged.length > 1) {
    const coreMass = new Float32Array(merged.length);
    for (const i of samples) if (inCore[i]) { const k = nearest(lab, i, merged); coreMass[k] = f(coreMass[k] + weight[i]); }
    let coreWinner = -1;
    for (let k = 0; k < merged.length; k++) if (coreWinner < 0 || coreMass[k] > coreMass[coreWinner]) coreWinner = k;
    merged.forEach((c, idx) => {
      if (idx !== coreWinner && models.some((m) => deltaE(c.l, c.a, c.b, m.l, m.a, m.b) <= m.threshold)) c.weight = f(c.weight * BG_CLUSTER_DISCOUNT);
    });
  }
  return toItemColors(merged, maxColors);
}
