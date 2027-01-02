// Cutting a garment out of its photo: the pure steps around the U²-Net model (cutout.worker.ts runs it).
import { weightedKMeans } from './garment';
import { fromArgb } from './labColor';

export const MODEL_EDGE = 320;
/** Longest edge of a stored cut-out. */
export const CUTOUT_EDGE = 900;
const MARGIN = 0.02; // the worker adds room for the shadow

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** RGBA pixels of a MODEL_EDGE square to the model's input: planar RGB, scaled by the brightest value. */
export function toModelInput(rgba: Uint8ClampedArray): Float32Array {
  const n = rgba.length / 4;
  let max = 1;
  for (let i = 0; i < n; i++) max = Math.max(max, rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[i * 4 + c] / max - MEAN[c]) / STD[c];
  return out;
}

/** The model's raw answer to an opacity of 0 to 255 per pixel, with firm edges. */
export function toAlpha(raw: ArrayLike<number>): Uint8ClampedArray {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    lo = Math.min(lo, raw[i]);
    hi = Math.max(hi, raw[i]);
  }
  const out = new Uint8ClampedArray(raw.length);
  const range = hi - lo;
  if (!(range > 0)) return out;
  for (let i = 0; i < raw.length; i++) {
    const t = Math.min(1, Math.max(0, ((raw[i] - lo) / range - 0.3) / 0.4));
    out[i] = 255 * t * t * (3 - 2 * t);
  }
  return out;
}

/** The picture as in a mirror; [size] values per pixel. */
export function mirror(pixels: Uint8ClampedArray, size: number, edge = MODEL_EDGE): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels.length);
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) for (let c = 0; c < size; c++) out[(y * edge + x) * size + c] = pixels[(y * edge + edge - 1 - x) * size + c];
  return out;
}

/**
 * Whether both looks at a photo found the same garment. Of 80 real photos of clothes, the 76 good cut-outs shared at
 * least 0.88 of their area, and the 4 bad ones (a rug instead of trousers, half a cardigan) at most 0.83.
 */
export function agree(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] > 127 || b[i] > 127) either++;
    if (a[i] > 127 && b[i] > 127) both++;
  }
  return both > either * 0.86;
}

/** The white that the image model draws on, and most of the soft shadow on it. */
const isWhite = (rgba: Uint8ClampedArray, i: number) => {
  const [r, g, b] = [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]];
  return Math.min(r, g, b) >= 226 && Math.max(r, g, b) - Math.min(r, g, b) <= 8;
};
/**
 * A piece drawn on plain white, found without the model: what the white does not reach from the edge of the picture.
 * Null if it is not on white, or if the white runs into what both looks of the model ([a], [b]) found: a white piece.
 */
export function offWhite(rgba: Uint8ClampedArray, a: Uint8ClampedArray, b: Uint8ClampedArray, edge = MODEL_EDGE): Uint8ClampedArray | null {
  const n = edge * edge;
  const out = new Uint8ClampedArray(n).fill(255);
  const queue: number[] = [];
  let border = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = [i % edge, Math.floor(i / edge)];
    if (x > 0 && y > 0 && x < edge - 1 && y < edge - 1) continue;
    border++;
    if (isWhite(rgba, i)) { out[i] = 0; queue.push(i); }
  }
  if (queue.length < border * 0.97) return null;
  while (queue.length) for (const j of around(queue.pop()!, edge)) if (out[j] && isWhite(rgba, j)) { out[j] = 0; queue.push(j); }
  let sure = 0;
  let lost = 0;
  for (let i = 0; i < n; i++) if (a[i] > 127 && b[i] > 127) { sure++; if (!out[i]) lost++; }
  if (lost > sure * 0.04) return null;
  // Soft edges: each pixel as its neighbourhood.
  return out.map((v, i) => { const near = around(i, edge); return near.reduce((sum, j) => sum + out[j], v * 2) / (near.length + 2); });
}

/** Whether [found] is without a part of the piece that [all] has, such as a cuff. Not meant: a rim of a few pixels, a shadow. */
export function lacksPart(found: Uint8ClampedArray, all: Uint8ClampedArray, edge = MODEL_EDGE): boolean {
  let missed = Uint8Array.from(all, (a, i) => (a > 127 && found[i] < 128 ? 1 : 0));
  for (let k = 0; k < 3; k++) missed = missed.map((v, i) => (v && around(i, edge).every((j) => missed[j]) ? 1 : 0));
  return missed.reduce((n, v) => n + v, 0) > all.reduce((n, a) => n + (a > 127 ? 1 : 0), 0) * 0.002;
}

export interface Box {
  /** Fractions of the photo's width and height. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The part of the photo that holds the garment, with a small margin; null if the mask cannot be a garment: next
 * to nothing, nearly everything, or no clear answer.
 */
export function garmentBox(alpha: Uint8ClampedArray, edge = MODEL_EDGE): Box | null {
  let [x0, y0, x1, y1] = [edge, edge, -1, -1];
  let solid = 0;
  let unsure = 0;
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      const a = alpha[y * edge + x];
      if (a > 25 && a < 230) unsure++;
      if (a < 128) continue;
      solid++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  const share = solid / (edge * edge);
  if (share < 0.02 || share > 0.95 || unsure > solid / 2) return null;
  const m = MARGIN * edge;
  return { left: Math.max(0, x0 - m) / edge, top: Math.max(0, y0 - m) / edge, right: Math.min(edge, x1 + 1 + m) / edge, bottom: Math.min(edge, y1 + 1 + m) / edge };
}

const SURE = 230;
const NONE = 25;
/** Colours at least this far apart (CIE Lab) are clearly different. */
const DISTINCT = 22;
const LIKE_BACKGROUND = 16;
const MOST_REMOVED = 0.25;

/**
 * Takes background out that the model left inside the mask, such as the floor between trouser legs: areas in the
 * background's colours that are connected to the outside. Does nothing if garment and background look alike.
 */
export function clearGaps(alpha: Uint8ClampedArray, rgba: Uint8ClampedArray, edge = MODEL_EDGE): Uint8ClampedArray {
  const n = edge * edge;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) fromArgb(((255 << 24) | (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]) >>> 0, lab, i * 3);
  const colours = (test: (a: number) => boolean) => {
    const all: number[] = [];
    for (let i = 0; i < n; i++) if (test(alpha[i])) all.push(i);
    const step = Math.max(1, Math.floor(all.length / 1500));
    const samples = all.filter((_, k) => k % step === 0);
    const found = weightedKMeans(lab, new Float32Array(n).fill(1), samples, 5);
    return found.map((c) => ({ at: [c.l, c.a, c.b], share: c.weight / Math.max(1, samples.length) }));
  };
  const far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const outside = colours((a) => a < NONE);
  // What the mask holds, without small parts in the background's colours: those are the gaps looked for.
  const garment = colours((a) => a > SURE).filter((g) => g.share > MOST_REMOVED || !outside.some((o) => far(o.at, g.at) < LIKE_BACKGROUND));
  if (!outside.length || !garment.length || outside.some((o) => garment.some((g) => far(o.at, g.at) < DISTINCT))) return alpha;

  const isBackground = (i: number) => {
    const c = [lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]];
    const o = Math.min(...outside.map((x) => far(x.at, c)));
    return o < LIKE_BACKGROUND && o * 1.5 < Math.min(...garment.map((x) => far(x.at, c)));
  };
  const out = alpha.slice();
  const queue: number[] = [];
  for (let i = 0; i < n; i++) if (alpha[i] < NONE) queue.push(i);
  const seen = new Uint8Array(n);
  let removed = 0;
  while (queue.length) {
    const i = queue.pop()!;
    const x = i % edge;
    for (const j of [x > 0 ? i - 1 : -1, x < edge - 1 ? i + 1 : -1, i - edge, i + edge]) {
      if (j < 0 || j >= n || seen[j] || alpha[j] < NONE) continue;
      seen[j] = 1;
      if (!isBackground(j)) continue;
      if (alpha[j] > SURE) removed++;
      out[j] = 0;
      queue.push(j);
    }
  }
  const solid = alpha.reduce((sum, a) => sum + (a > SURE ? 1 : 0), 0);
  return removed > solid * MOST_REMOVED ? alpha : out; // too much to be a gap: the model knows better
}

/** Lines up to this many pixels on each side of their middle are thin. */
const THIN = 2;
/** Shorter ones may be the corner of a collar. */
const LONG = MODEL_EDGE / 26;
/** The second shoe is about as big as the first; a speck is not. */
const SPECK = 0.08;

/** The connected areas of [has], as lists of pixels. */
function areas(has: (i: number) => boolean, edge: number): number[][] {
  const n = edge * edge;
  const seen = new Uint8Array(n);
  const found: number[][] = [];
  for (let start = 0; start < n; start++) {
    if (seen[start] || !has(start)) continue;
    seen[start] = 1;
    const area = [start];
    for (let k = 0; k < area.length; k++) for (const j of around(area[k], edge)) if (!seen[j] && has(j)) { seen[j] = 1; area.push(j); }
    found.push(area);
  }
  return found;
}
function around(i: number, edge: number): number[] {
  const [x, y] = [i % edge, Math.floor(i / edge)];
  const all: number[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if ((dx || dy) && x + dx >= 0 && x + dx < edge && y + dy >= 0 && y + dy < edge) all.push((y + dy) * edge + x + dx);
  }
  return all;
}

/**
 * Takes away what the model kept beside the garment: thin lines that hang on by one end (the hook of a hanger, a crack
 * in the floor) and loose specks. Straps and handles hang on by both ends and stay.
 */
export function tidy(alpha: Uint8ClampedArray, edge = MODEL_EDGE): Uint8ClampedArray {
  const n = edge * edge;
  const out = alpha.slice();
  // The garment without anything thin: what is left after wearing its edge down, grown again.
  let body = Uint8Array.from(alpha, (a) => (a >= 128 ? 1 : 0));
  const step = (from: Uint8Array, grow: boolean) => from.map((v, i) => {
    if (v === (grow ? 1 : 0)) return v;
    return around(i, edge).some((j) => from[j] === (grow ? 1 : 0)) ? (grow ? 1 : 0) : v;
  });
  for (let k = 0; k < THIN; k++) body = step(body, false);
  for (let k = 0; k <= THIN; k++) body = step(body, true);

  for (const line of areas((i) => alpha[i] >= NONE && !body[i], edge)) {
    const xs = line.map((i) => i % edge);
    const ys = line.map((i) => Math.floor(i / edge));
    const span = (v: number[]) => v.reduce((a, b) => Math.max(a, b)) - v.reduce((a, b) => Math.min(a, b));
    const length = Math.max(span(xs), span(ys));
    if (length < LONG * (edge / MODEL_EDGE)) continue;
    const touches = new Set(line.flatMap((i) => around(i, edge).filter((j) => body[j])));
    if (touches.size > length / 2) continue; // lies along the garment: its soft edge
    if (areas((i) => touches.has(i), edge).length < 2) for (const i of line) out[i] = 0;
  }
  const parts = areas((i) => out[i] >= NONE, edge);
  const biggest = Math.max(0, ...parts.map((p) => p.length));
  for (const p of parts) if (p.length < biggest * SPECK) for (const i of p) out[i] = 0;
  for (let i = 0; i < n; i++) if (out[i] < NONE) out[i] = 0;
  return out;
}

/** A hook is at most this wide for the widest part of the garment; just below it, the garment is at least as wide as [COLLAR]. */
const HOOK = 0.16;
const COLLAR = 0.3;
/** The collar begins within this share of the picture below the hook, and there is no more than [HIGH] of hook for the garment. */
const SOON = 0.05;
const HIGH = 0.25;
/** How far apart (Lab) the hook and the garment are in colour; nearer ones may be a strap or loop of its own. */
const OTHER = 25;

/** Takes away the hook of a hanger above the collar where [tidy] finds it too thick for a line. */
export function unhook(alpha: Uint8ClampedArray, rgba: Uint8ClampedArray, edge = MODEL_EDGE): Uint8ClampedArray {
  const rows = Array.from({ length: edge }, (_, y) => {
    const xs: number[] = [];
    for (let x = 0; x < edge; x++) if (alpha[y * edge + x] >= 128) xs.push(x);
    return { span: xs.length ? xs[xs.length - 1] - xs[0] + 1 : 0, filled: xs.length };
  });
  const widest = Math.max(...rows.map((r) => r.span));
  const top = rows.findIndex((r) => r.span);
  if (top < 0) return alpha;
  let end = top;
  while (end < edge && rows[end].span <= widest * HOOK) end++;
  const bottom = edge - [...rows].reverse().findIndex((r) => r.span);
  if (end - top < LONG * (edge / MODEL_EDGE) || end - top > (bottom - top) * HIGH) return alpha;
  // A collar comes at once and is solid; a chain or a cone opens bit by bit.
  const collar = rows[Math.min(edge - 1, end + Math.round(edge * SOON))];
  if (collar.span < widest * COLLAR || collar.filled < collar.span * 0.7) return alpha;
  const colour = (from: number, to: number) => {
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = from * edge; i < to * edge; i++) if (alpha[i] >= 128) { n++; for (let c = 0; c < 3; c++) sum[c] += rgba[i * 4 + c]; }
    const [r, g, b] = sum.map((v) => Math.round(v / n));
    const lab = new Float32Array(3);
    fromArgb(((255 << 24) | (r << 16) | (g << 8) | b) >>> 0, lab, 0);
    return lab;
  };
  const [hook, garment] = [colour(top, end), colour(end, bottom)];
  if (Math.hypot(...[0, 1, 2].map((c) => hook[c] - garment[c])) < OTHER) return alpha;
  const out = alpha.slice();
  out.fill(0, 0, end * edge);
  return out;
}

/** A part of the picture smaller than this, or than this share of the biggest piece, is no piece of its own. */
const LEAST_PIECE = 0.006;
const LEAST_SHARE = 0.12;
/** More on one photo would each be too small. */
export const MOST_PIECES = 12;

/** A shoe is at least this much longer than wide. */
const LONG_SHOE = 1.3;

interface Area { at: number[]; box: [number, number, number, number]; colour: number[] }

/**
 * The pieces that lie next to each other on one photo, each as its pixels, in reading order. A pair of shoes is one:
 * two long ones of about the same size and colour, side by side with little between them. [aspect]: the photo's width by its height.
 */
export function piecesOn(alpha: Uint8ClampedArray, rgba: Uint8ClampedArray, edge = MODEL_EDGE, aspect = 1): number[][] {
  const seen = (at: number[]): Area => {
    const box: Area['box'] = [edge, edge, 0, 0];
    const sum = [0, 0, 0];
    for (const i of at) {
      const [x, y] = [i % edge, Math.floor(i / edge)];
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (let c = 0; c < 3; c++) sum[c] += rgba[i * 4 + c];
    }
    const lab = new Float32Array(3);
    const [r, g, b] = sum.map((v) => Math.round(v / at.length));
    fromArgb(((255 << 24) | (r << 16) | (g << 8) | b) >>> 0, lab, 0);
    return { at, box, colour: [...lab] };
  };
  const alike = (a: Area, b: Area) => Math.hypot(...a.colour.map((v, k) => v - b.colour[k]));
  const between = (a: Area, b: Area) => [Math.max(a.box[0], b.box[0]) - Math.min(a.box[2], b.box[2]), Math.max(a.box[1], b.box[1]) - Math.min(a.box[3], b.box[3])];
  const isPair = (a: Area, b: Area) => {
    const [dx, dy] = between(a, b);
    const [small, big] = [Math.min(a.at.length, b.at.length), Math.max(a.at.length, b.at.length)];
    const wide = Math.min(a.box[2] - a.box[0], b.box[2] - b.box[0]) * aspect;
    const high = Math.min(a.box[3] - a.box[1], b.box[3] - b.box[1]);
    const beside = high > wide * LONG_SHOE ? dx * aspect < wide * 0.35 && -dy > high * 0.7 : wide > high * LONG_SHOE && dy < high * 0.35 && -dx * aspect > wide * 0.7;
    return beside && small > big * 0.6 && alike(a, b) < 10;
  };
  let found = areas((i) => alpha[i] > 127, edge).flatMap((at) => {
    const parts = apart(at, edge).map(seen);
    return parts.length === 2 && alike(parts[0], parts[1]) < 15 && inside(parts[0], parts[1], 0.15) ? [seen(at)] : parts; // one, with a stripe that the model missed
  });
  const biggest = Math.max(0, ...found.map((a) => a.at.length));
  found = found.filter((a) => a.at.length >= Math.max(edge * edge * LEAST_PIECE, biggest * LEAST_SHARE));
  for (let joined = true; joined;) {
    joined = false;
    for (let i = 0; i < found.length && !joined; i++) for (let j = i + 1; j < found.length && !joined; j++) {
      const [dx, dy] = between(found[i], found[j]);
      if (!(isPair(found[i], found[j]) || (dx < 0 && dy < 0 && inside(found[i], found[j])))) continue;
      found[i] = seen([...found[i].at, ...found[j].at]);
      found.splice(j, 1);
      joined = true;
    }
  }
  const row = edge / 4;
  return found.sort((a, b) => Math.round((a.box[1] - b.box[1]) / row) || a.box[0] - b.box[0]).slice(0, MOST_PIECES).map((a) => a.at);
}
/** Whether the first look surely has all of [piece]: of a much smaller one it may have seen only a part. */
export const isWhole = (piece: number[], all: number[][]) => piece.length > Math.max(...all.map((p) => p.length)) * 0.5;
/** What a second look found, with those that were [whole] covered, added to the first. */
export function bothLooks(first: Uint8ClampedArray, second: Uint8ClampedArray, whole: number[][]): Uint8ClampedArray {
  const taken = new Set(whole.flat());
  return first.map((a, i) => (taken.has(i) ? a : Math.max(a, second[i])));
}
/** A bridge up to this wide (at MODEL_EDGE, and for the size of the whole) is where two pieces touch, no waist. */
const BRIDGE = 10;
const BRIDGE_SHARE = 0.06;
/** Less than this share on one side of a bridge is a sleeve or a strap. */
const LEAST_HALF = 0.2;
/** What the model gave as one area, in two or more where it hangs together by a narrow bridge only. */
function apart(at: number[], edge: number): number[][] {
  let core = new Set(at);
  const rounds = Math.max(1, Math.round(Math.min((BRIDGE / 2) * (edge / MODEL_EDGE), (Math.sqrt(at.length) * BRIDGE_SHARE) / 2)));
  for (let k = 0; k < rounds; k++) core = new Set([...core].filter((i) => { const near = around(i, edge); return near.length === 8 && near.every((j) => core.has(j)); }));
  const parts = areas((i) => core.has(i), edge).filter((p) => p.length > core.size * LEAST_HALF);
  if (parts.length < 2) return [at];
  // Each part grows back to its edge, all at the same speed.
  const owner = new Map<number, number>();
  parts.forEach((p, n) => p.forEach((i) => owner.set(i, n)));
  const whole = new Set(at);
  for (let rim = parts.flat(); rim.length;) {
    const next: number[] = [];
    for (const i of rim) for (const j of around(i, edge)) if (whole.has(j) && !owner.has(j)) { owner.set(j, owner.get(i)!); next.push(j); }
    rim = next;
  }
  const out: number[][] = parts.map(() => []);
  for (const [i, n] of owner) out[n].push(i);
  return out;
}
/** The part of the photo with this piece and some room around it, or the model takes the edge of the picture for its edge. */
export function frameOf(piece: number[], edge = MODEL_EDGE): Box {
  const box = { left: 1, top: 1, right: 0, bottom: 0 };
  for (const i of piece) {
    const [x, y] = [(i % edge) / edge, Math.floor(i / edge) / edge];
    box.left = Math.min(box.left, x); box.top = Math.min(box.top, y); box.right = Math.max(box.right, x + 1 / edge); box.bottom = Math.max(box.bottom, y + 1 / edge);
  }
  const room = 0.02 + 0.1 * Math.max(box.right - box.left, box.bottom - box.top);
  return { left: Math.max(0, box.left - room), top: Math.max(0, box.top - room), right: Math.min(1, box.right + room), bottom: Math.min(1, box.bottom + room) };
}
/** One lies mostly within the frame of the other, such as a belt or a part of it that the model saw apart. */
function inside(a: Area, b: Area, share = 0.6): boolean {
  const size = ({ box: [x0, y0, x1, y1] }: Area) => (x1 - x0) * (y1 - y0);
  const w = Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]), h = Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]);
  return w * h > Math.min(size(a), size(b)) * share;
}
