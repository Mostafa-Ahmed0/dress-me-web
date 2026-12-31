// Photo import: decode upright (EXIF orientation), downscale to ~1600 px JPEG, and produce small pixel
// buffers for colour analysis (like ImageStore + PaletteColorExtractor on Android).

export const MAX_PHOTO_EDGE = 1600;
const ANALYSIS_EDGE = 128;

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* fall back to <img>, which also honours EXIF orientation in current browsers */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const dims = (src: ImageBitmap | HTMLImageElement) =>
  'naturalWidth' in src ? [src.naturalWidth, src.naturalHeight] : [src.width, src.height];

function draw(src: CanvasImageSource, sw: number, sh: number, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

/** Packed 0xAARRGGBB pixels of a canvas. */
export function canvasPixels(c: HTMLCanvasElement): Uint32Array {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
  const out = new Uint32Array(c.width * c.height);
  for (let i = 0; i < out.length; i++) out[i] = ((d[i * 4 + 3] << 24) | (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2]) >>> 0;
  return out;
}

const encode = (c: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('JPEG encode failed'))), 'image/jpeg', quality));

/** [photo] as a JPEG of at most [edge] px. */
export async function toJpeg(photo: Blob, edge: number): Promise<Blob> {
  const src = await decode(photo);
  const [w, h] = dims(src);
  const c = draw(src, w, h, edge);
  if ('close' in src) src.close();
  return encode(c, 0.8);
}

export interface ImportedPhoto {
  jpeg: Blob;
  width: number;
  height: number;
  /** Pixels at <= 128 px on the long edge for extraction. */
  analysis: { pixels: Uint32Array; width: number; height: number };
}

export async function importPhoto(file: Blob): Promise<ImportedPhoto> {
  if (file.type && !file.type.startsWith('image/')) throw new Error('Not an image');
  const src = await decode(file);
  const [w0, h0] = dims(src);
  if (!w0 || !h0) throw new Error('Not an image');
  const big = draw(src, w0, h0, MAX_PHOTO_EDGE);
  if ('close' in src) src.close();
  const jpeg = await encode(big, 0.9);
  // Android decodes at <= 384 px, then scales to 128 px with filtering before analysis.
  const mid = draw(big, big.width, big.height, 384);
  const small = draw(mid, mid.width, mid.height, ANALYSIS_EDGE);
  return { jpeg, width: big.width, height: big.height, analysis: { pixels: canvasPixels(small), width: small.width, height: small.height } };
}

/** Pixels of a stored photo at <= maxEdge, for tap-to-pick or skin sampling. */
export async function photoPixels(blob: Blob, maxEdge: number): Promise<{ pixels: Uint32Array; width: number; height: number }> {
  const src = await decode(blob);
  const [w, h] = dims(src);
  const c = draw(src, w, h, maxEdge);
  if ('close' in src) src.close();
  return { pixels: canvasPixels(c), width: c.width, height: c.height };
}
