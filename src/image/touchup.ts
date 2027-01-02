// What the finger does on the picture of a piece (see TouchUp.tsx): pure sums, without a canvas.
import type { Mask } from './cutoutClient';

export interface Box { left: number; top: number; right: number; bottom: number }

/** Of the garment, also of thin cloth; its shadow (cutout.worker.ts) is fainter. */
const SOLID = 110;
/** How far from the garment its shadow reaches, for the longer edge. */
const SHADOW = 0.07;

/** Takes the shadow away that lies around nothing any more, in [rgba] itself, and says where the picture is. Null: nothing is left. */
export function clean(rgba: Uint8ClampedArray, w: number, h: number): Box | null {
  const r = Math.ceil(Math.max(w, h) * SHADOW);
  // How many solid pixels there are above and to the left, for the count around each pixel.
  const sums = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) {
    if (rgba[(y * w + x) * 4 + 3] >= SOLID) row++;
    sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
  }
  const near = (x: number, y: number) => {
    const [x0, y0, x1, y1] = [Math.max(0, x - r), Math.max(0, y - r), Math.min(w, x + r + 1), Math.min(h, y + r + 1)];
    return sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0] > 0;
  };
  const box = { left: w, top: h, right: 0, bottom: 0 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = (y * w + x) * 4 + 3;
    if (!rgba[a]) continue;
    if (rgba[a] < SOLID && !near(x, y)) { rgba[a] = 0; continue; }
    box.left = Math.min(box.left, x); box.top = Math.min(box.top, y); box.right = Math.max(box.right, x + 1); box.bottom = Math.max(box.bottom, y + 1);
  }
  return sums[sums.length - 1] ? box : null;
}

/** How the picture is shown: [zoom] times as large, moved by [x] and [y]. */
export interface View { zoom: number; x: number; y: number }
type Point = [number, number];
const MOST_ZOOM = 6;

/** The view after two fingers went from [from] to [to], in a window of [w] × [h] that the picture always fills. */
export function pinch(view: View, from: [Point, Point], to: [Point, Point], w: number, h: number): View {
  const apart = ([a, b]: [Point, Point]) => Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const middle = ([a, b]: [Point, Point]): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const zoom = Math.min(MOST_ZOOM, Math.max(1, (view.zoom * apart(to)) / apart(from)));
  const [m, n] = [middle(from), middle(to)];
  const at = (shift: number, old: number, now: number, size: number) => Math.min(0, Math.max(size - size * zoom, now - ((old - shift) / view.zoom) * zoom)) + 0;
  return { zoom, x: at(view.x, m[0], n[0], w), y: at(view.y, m[1], n[1], h) };
}

/** What a finger did, in pixels of the picture. */
export interface Stroke { width: number; at: Point[] }

/** How far each pixel within [reach] of the stroke is from its middle line; further ones are Infinity. */
function distances({ at }: Stroke, reach: number, w: number, h: number): Float32Array {
  const d = new Float32Array(w * h).fill(Infinity);
  at.forEach(([bx, by], k) => {
    const [ax, ay] = at[Math.max(0, k - 1)];
    const long = (bx - ax) ** 2 + (by - ay) ** 2;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(ax, bx) - reach)), Math.min(w - 1, Math.ceil(Math.max(ax, bx) + reach))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(ay, by) - reach)), Math.min(h - 1, Math.ceil(Math.max(ay, by) + reach))];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = long ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long)) : 0;
      const far = Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
      if (far <= reach && far < d[y * w + x]) d[y * w + x] = far;
    }
  });
  return d;
}

/** [mask] without what the finger went over. */
export function wipeOff(mask: Uint8ClampedArray, w: number, h: number, stroke: Stroke): Uint8ClampedArray {
  const d = distances(stroke, stroke.width / 2, w, h);
  return mask.map((a, i) => (d[i] <= stroke.width / 2 ? 0 : a));
}

/** For the width of the finger: what surely belongs to the garment around its path, and how far its edge may be from there. */
const SURELY = 0.15;
const REACH = 1;
/** The app was sure of it. What it was not sure of is decided again under the finger. */
const WHOLE = 230;
/** What a step costs without any change of colour: the shorter way wins where there is no edge. */
const STEP = 2;

/**
 * [mask] with the part of the garment that the finger rubbed along, up to the edges seen in the photo [rgba]. Each pixel
 * near the path goes to what it is joined to by the smaller changes of colour: the garment, or the ground further away.
 */
export function bringBack(mask: Uint8ClampedArray, rgba: Uint8ClampedArray, w: number, h: number, stroke: Stroke): Uint8ClampedArray {
  const d = distances(stroke, stroke.width * REACH, w, h);
  const cost = new Float32Array(w * h).fill(Infinity);
  const ours = new Uint8Array(w * h);
  const queue = new Queue();
  const start = (i: number, garment: boolean) => { cost[i] = 0; ours[i] = garment ? 1 : 0; queue.add(0, i); };
  const open = (i: number) => d[i] < Infinity && mask[i] < WHOLE && d[i] > stroke.width * SURELY;
  const beside = (i: number) => [i % w ? i - 1 : -1, (i + 1) % w ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1].filter((j) => j >= 0);
  const soft = smooth(rgba, w, h); // threads and grain are no edges
  for (let i = 0; i < w * h; i++) {
    if (open(i)) continue;
    if (d[i] <= stroke.width * SURELY || beside(i).some(open)) start(i, d[i] <= stroke.width * SURELY || mask[i] >= WHOLE);
  }
  for (let i = queue.next(); i >= 0; i = queue.next()) {
    for (const j of beside(i)) {
      if (!open(j)) continue;
      const step = cost[i] + STEP + Math.hypot(soft(i, 0) - soft(j, 0), soft(i, 1) - soft(j, 1), soft(i, 2) - soft(j, 2));
      if (step >= cost[j]) continue;
      cost[j] = step;
      ours[j] = ours[i];
      queue.add(step, j);
    }
  }
  return mask.map((a, i) => (ours[i] && d[i] < Infinity ? 255 : a));
}

/** The colours without the finest grain: each the average of the nine pixels around it, worked out when it is asked for. */
function smooth(rgba: Uint8ClampedArray, w: number, h: number): (i: number, c: number) => number {
  const known = new Float32Array(w * h * 3).fill(-1);
  return (i, c) => {
    if (known[i * 3 + c] >= 0) return known[i * 3 + c];
    const [x, y] = [i % w, Math.floor(i / w)];
    let [sum, n] = [0, 0];
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) { sum += rgba[(v * w + u) * 4 + c]; n++; }
    return (known[i * 3 + c] = sum / n);
  };
}

/** Gives back what costs least first (a binary heap); one that got cheaper is in it twice, which does no harm. */
class Queue {
  private costs: number[] = [];
  private ids: number[] = [];
  add(cost: number, id: number) {
    let k = this.ids.length;
    while (k) {
      const up = (k - 1) >> 1;
      if (this.costs[up] <= cost) break;
      this.costs[k] = this.costs[up]; this.ids[k] = this.ids[up];
      k = up;
    }
    this.costs[k] = cost; this.ids[k] = id;
  }
  next(): number {
    if (!this.ids.length) return -1;
    const first = this.ids[0];
    const [cost, id] = [this.costs.pop()!, this.ids.pop()!];
    const n = this.ids.length;
    if (n) {
      let k = 0;
      for (;;) {
        let down = 2 * k + 1;
        if (down >= n) break;
        if (down + 1 < n && this.costs[down + 1] < this.costs[down]) down++;
        if (this.costs[down] >= cost) break;
        this.costs[k] = this.costs[down]; this.ids[k] = this.ids[down];
        k = down;
      }
      this.costs[k] = cost; this.ids[k] = id;
    }
    return first;
  }
}

/** [mask] without hard steps along its edge. */
export function soften(mask: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  return mask.map((_, i) => {
    const [x, y] = [i % w, Math.floor(i / w)];
    let [sum, n] = [0, 0];
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) { sum += mask[v * w + u]; n++; }
    return sum / n;
  });
}

/** Less of a photo than this is no garment. */
const LEAST = 0.003;
/** Where [mask] leaves something, in fractions of the photo, with a little room around it; null for next to nothing. */
export function boxOf({ alpha, w, h }: Mask): Box | null {
  let [left, top, right, bottom, n] = [w, h, 0, 0, 0];
  alpha.forEach((a, i) => {
    if (a < 25) return;
    const [x, y] = [i % w, Math.floor(i / w)];
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
    n++;
  });
  if (n < w * h * LEAST) return null;
  return { left: Math.max(0, left - 1) / w, top: Math.max(0, top - 1) / h, right: Math.min(w, right + 1) / w, bottom: Math.min(h, bottom + 1) / h };
}
