// Cutting a garment out of its photo: the pure steps around the U²-Net model (cutout.worker.ts runs it).
export const MODEL_EDGE = 320;
/** Longest edge of a stored cut-out. */
export const CUTOUT_EDGE = 900;
const MARGIN = 0.05;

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
