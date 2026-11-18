// Port of image/SkinToneAnalysis.kt, ImageFit.kt and PaletteColorExtractor.regionPixels.
import { deltaE, fromArgb, toArgb } from './labColor';

const f = Math.fround;
const RAD_TO_DEG = 57.29577951308232;
const HUE_MIN = -20.0;
const HUE_MAX = 105.0;
const ACHROMATIC = 7;
const LOW_TRIM = f(0.15);
const HIGH_TRIM = f(0.82);
const MIN_PIXELS = 8;
const MIN_PLAUSIBLE_SHARE = f(0.2);

export function isPlausibleSkin(l: number, a: number, b: number): boolean {
  if (l < 3 || l > 98.5) return false;
  const chroma = f(Math.sqrt(f(f(a * a) + f(b * b))));
  if (chroma < ACHROMATIC) return true;
  const hue = f(Math.atan2(b, a)) * RAD_TO_DEG;
  return hue >= HUE_MIN && hue <= HUE_MAX;
}

function collect(pixels: Uint32Array | number[], width: number, height: number, ellipse: boolean): Float32Array | null {
  if (width <= 0 || height <= 0 || pixels.length < width * height) return null;
  const out = new Float32Array(width * height * 3);
  let count = 0;
  const cx = f((width - 1) / 2);
  const cy = f((height - 1) / 2);
  const rx = Math.max(f(width / 2), 0.5);
  const ry = Math.max(f(height / 2), 0.5);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (ellipse) {
        const dx = f(f(x - cx) / rx);
        const dy = f(f(y - cy) / ry);
        if (f(f(dx * dx) + f(dy * dy)) > 1) continue;
      }
      const p = pixels[y * width + x];
      if (p >>> 24 < 128) continue;
      fromArgb(p, out, count * 3);
      count++;
    }
  }
  return out.slice(0, count * 3);
}

function medianLab(lab: Float32Array, indices: number[]): number[] {
  const out = [0, 0, 0];
  const tmp = new Float32Array(indices.length);
  for (let ch = 0; ch < 3; ch++) {
    indices.forEach((i, k) => (tmp[k] = lab[i * 3 + ch]));
    tmp.sort();
    out[ch] = tmp.length === 0 ? 0 : tmp[tmp.length >> 1];
  }
  return out;
}

function robustCentre(lab: Float32Array, indices: number[], lowTrim: number, highTrim: number): number {
  const byL = [...indices].sort((p, q) => lab[p * 3] - lab[q * 3]);
  const from = Math.trunc(f(byL.length * lowTrim));
  const to = Math.max(from + 1, Math.trunc(f(byL.length * highTrim)));
  const kept = byL.slice(from, Math.min(to, byL.length));
  let centre = medianLab(lab, kept);
  const distances = kept.map((i) => deltaE(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], centre[0], centre[1], centre[2]));
  const mad = [...distances].sort((a, b) => a - b)[distances.length >> 1];
  const limit = Math.max(3, f(mad * 2.5));
  const inliers = kept.filter((_, idx) => distances[idx] <= limit);
  if (inliers.length >= 3) centre = medianLab(lab, inliers);
  return toArgb(centre[0], centre[1], centre[2]);
}

/** Representative skin colour of a region, or null when too few pixels look like skin. */
export function sampleSkin(pixels: Uint32Array | number[], width: number, height: number, ellipse = true): number | null {
  const lab = collect(pixels, width, height, ellipse);
  if (!lab) return null;
  const total = lab.length / 3;
  if (total === 0) return null;
  const plausible: number[] = [];
  for (let i = 0; i < total; i++) if (isPlausibleSkin(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2])) plausible.push(i);
  if (plausible.length < MIN_PIXELS || plausible.length < f(MIN_PLAUSIBLE_SHARE * total)) return null;
  return robustCentre(lab, plausible, LOW_TRIM, HIGH_TRIM);
}

/** Robust colour of a patch with no skin assumptions (tap-to-pick on garments). */
export function robustColor(pixels: Uint32Array | number[], width: number, height: number): number | null {
  const lab = collect(pixels, width, height, false);
  if (!lab) return null;
  const total = lab.length / 3;
  if (total === 0) return null;
  return robustCentre(lab, [...Array(total).keys()], f(0.1), f(0.9));
}

// ---------------------------------------------------------------- ImageFit

export interface NormRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ImageFit {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function fitImage(iw: number, ih: number, bw: number, bh: number): ImageFit {
  if (iw <= 0 || ih <= 0 || bw <= 0 || bh <= 0) return { left: 0, top: 0, width: 0, height: 0 };
  const scale = Math.min(bw / iw, bh / ih);
  const w = iw * scale;
  const h = ih * scale;
  return { left: (bw - w) / 2, top: (bh - h) / 2, width: w, height: h };
}

export function toNormalized(fit: ImageFit, x: number, y: number): [number, number] | null {
  if (fit.width <= 0 || fit.height <= 0) return null;
  const nx = (x - fit.left) / fit.width;
  const ny = (y - fit.top) / fit.height;
  return nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1 ? [nx, ny] : null;
}

export function circleToNormRect(fit: ImageFit, x: number, y: number, radius: number): NormRect | null {
  if (fit.width <= 0 || fit.height <= 0) return null;
  const c = (v: number) => Math.min(1, Math.max(0, v));
  const r = {
    left: c((x - radius - fit.left) / fit.width),
    top: c((y - radius - fit.top) / fit.height),
    right: c((x + radius - fit.left) / fit.width),
    bottom: c((y + radius - fit.top) / fit.height),
  };
  return r.right <= r.left || r.bottom <= r.top ? null : r;
}

const MAX_REGION_PIXELS = 160 * 160;

/** Pixels inside a normalised rect of an image, stride-subsampled to a bounded count. */
export function regionPixels(
  pixels: Uint32Array, bw: number, bh: number, left: number, top: number, right: number, bottom: number,
): [Uint32Array, number, number] | null {
  const c = (v: number) => Math.min(1, Math.max(0, v));
  const x0 = Math.min(bw, Math.max(0, Math.trunc(c(left) * bw)));
  const y0 = Math.min(bh, Math.max(0, Math.trunc(c(top) * bh)));
  const x1 = Math.min(bw, Math.max(0, Math.round(c(right) * bw)));
  const y1 = Math.min(bh, Math.max(0, Math.round(c(bottom) * bh)));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  const area = w * h;
  const step = area <= MAX_REGION_PIXELS ? 1 : Math.max(1, Math.ceil(Math.sqrt(area / MAX_REGION_PIXELS)));
  const sw = Math.trunc((w + step - 1) / step);
  const sh = Math.trunc((h + step - 1) / step);
  const out = new Uint32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) out[y * sw + x] = pixels[(y0 + y * step) * bw + x0 + x * step];
  return [out, sw, sh];
}
