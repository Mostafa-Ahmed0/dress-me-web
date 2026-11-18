// Port of image/LabColor.kt (CIE L*a*b*, D65). Float results are rounded with Math.fround like Kotlin Float.
const f32 = Math.fround;

const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255.0;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const XN = 0.95047;
const YN = 1.0;
const ZN = 1.08883;
const EPS = 6.0 / 29.0;

const f = (t: number) => (t > EPS * EPS * EPS ? Math.cbrt(t) : t / (3 * EPS * EPS) + 4.0 / 29.0);
const finv = (t: number) => (t > EPS ? t * t * t : 3 * EPS * EPS * (t - 4.0 / 29.0));

export function argbOf(r: number, g: number, b: number, a = 255): number {
  const c = (v: number) => Math.min(255, Math.max(0, v));
  return ((c(a) << 24) | (c(r) << 16) | (c(g) << 8) | c(b)) >>> 0;
}

/** Writes L, a, b of [argb] into [out] at [offset] (a Float32Array, so values are float-rounded). */
export function fromArgb(argb: number, out: Float32Array, offset = 0): void {
  const r = SRGB_TO_LINEAR[(argb >>> 16) & 0xff];
  const g = SRGB_TO_LINEAR[(argb >>> 8) & 0xff];
  const b = SRGB_TO_LINEAR[argb & 0xff];
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / XN;
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / YN;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / ZN;
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  out[offset] = 116.0 * fy - 16.0;
  out[offset + 1] = 500.0 * (fx - fy);
  out[offset + 2] = 200.0 * (fy - fz);
}

export function labOf(argb: number): Float32Array {
  const o = new Float32Array(3);
  fromArgb(argb, o);
  return o;
}

function gamma(linear: number): number {
  const c = Math.min(1, Math.max(0, linear));
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1.0 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(s * 255.0)));
}

export function toArgb(l: number, a: number, b: number): number {
  const fy = (l + 16.0) / 116.0;
  const fx = fy + a / 500.0;
  const fz = fy - b / 200.0;
  const x = finv(fx) * XN;
  const y = finv(fy) * YN;
  const z = finv(fz) * ZN;
  const rl = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const gl = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const bl = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return argbOf(gamma(rl), gamma(gl), gamma(bl));
}

/** CIE76 difference, in float arithmetic. */
export function deltaE(l1: number, a1: number, b1: number, l2: number, a2: number, b2: number): number {
  const dl = f32(l1 - l2);
  const da = f32(a1 - a2);
  const db = f32(b1 - b2);
  return f32(Math.sqrt(f32(f32(f32(dl * dl) + f32(da * da)) + f32(db * db))));
}

export function deltaEArgb(c1: number, c2: number): number {
  const p = labOf(c1);
  const q = labOf(c2);
  return deltaE(p[0], p[1], p[2], q[0], q[1], q[2]);
}

const F04 = f32(0.4);
const F1E3 = f32(1e-3);

/** Shading-tolerant distance (see LabColor.shadingDistance). */
export function shadingDistance(l1: number, a1: number, b1: number, l2: number, a2: number, b2: number): number {
  const c1 = f32(Math.sqrt(f32(f32(a1 * a1) + f32(b1 * b1))));
  const c2 = f32(Math.sqrt(f32(f32(a2 * a2) + f32(b2 * b2))));
  const neutrality = f32(1 - Math.min(1, Math.max(0, f32(Math.max(c1, c2) / 20))));
  const dl = f32(f32(l1 - l2) * f32(0.5 + f32(F04 * neutrality)));
  const dc = f32(f32(c1 - c2) * 0.5);
  let dh = 0;
  if (!(c1 < F1E3 || c2 < F1E3)) {
    const h1 = f32(Math.atan2(b1, a1));
    const h2 = f32(Math.atan2(b2, a2));
    dh = f32(f32(2 * f32(Math.sqrt(f32(c1 * c2)))) * f32(Math.sin(f32(f32(h1 - h2) / 2))));
  }
  return f32(Math.sqrt(f32(f32(f32(dl * dl) + f32(dc * dc)) + f32(dh * dh))));
}
