/// <reference lib="webworker" />
// Finds the garment in a photo with U²-Net small (Apache-2.0) on ONNX Runtime Web (MIT), on the device: photos are
// never sent anywhere. The model and the runtime (8 MB together) are fetched on first use and then kept.
import * as ort from 'onnxruntime-web/wasm';
import { CUTOUT_EDGE, MODEL_EDGE, agree, clearGaps, garmentBox, lacksPart, mirror, offWhite, piecesOn, tidy, toAlpha, toModelInput } from '../image/cutout';
import type { Answer, Ask, How } from '../image/cutoutClient';
import { LAYER, guessKind, withLayer, type Guess } from '../image/kind';

const CACHE = 'wm-cutout-1';
const FILES = { model: 'models/u2netp.onnx.gz', runtime: 'models/ort-wasm.gz' };

async function load(path: string): Promise<ArrayBuffer> {
  const url = new URL(import.meta.env.BASE_URL + path, self.location.origin).href;
  const cache = await caches.open(CACHE).catch(() => null);
  let res = await cache?.match(url);
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error('offline');
    await cache?.put(url, res.clone()).catch(() => undefined); // storage full: works, only not offline
  }
  const bytes = await res.arrayBuffer();
  const head = new Uint8Array(bytes, 0, 2);
  // Some servers unpack .gz files on the way.
  if (head[0] !== 0x1f || head[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

let session: Promise<ort.InferenceSession> | null = null;
function getSession() {
  session ??= (async () => {
    const [model, runtime] = await Promise.all([load(FILES.model), load(FILES.runtime)]);
    ort.env.wasm.numThreads = 1; // more would need headers that GitHub Pages cannot send
    ort.env.wasm.wasmBinary = runtime;
    return ort.InferenceSession.create(withLayer(new Uint8Array(model)), { executionProviders: ['wasm'] });
  })();
  session.catch(() => { session = null; }); // try again next time
  return session;
}

/**
 * Puts the garment's soft shadow into its picture, once. Drawn live on every screen (a CSS filter), it froze Safari's
 * engine. The faint light rim keeps black clothes visible in dark mode, and cannot be seen on white.
 */
function lift(garment: OffscreenCanvas): OffscreenCanvas {
  const edge = Math.max(garment.width, garment.height);
  const pad = Math.ceil(edge * 0.05);
  const out = new OffscreenCanvas(garment.width + 2 * pad, garment.height + 2 * pad);
  const c = out.getContext('2d')!;
  for (const [color, blur, down] of [['rgba(0, 0, 0, .28)', 0.045, 0.018], ['rgba(255, 255, 255, .6)', 0.004, 0]] as const) {
    c.shadowColor = color;
    c.shadowBlur = edge * blur;
    c.shadowOffsetY = edge * down;
    c.drawImage(garment, pad, pad);
  }
  return out;
}

/** The photo as the model wants it. */
function shrink(image: ImageBitmap): Uint8ClampedArray {
  const small = new OffscreenCanvas(MODEL_EDGE, MODEL_EDGE).getContext('2d', { willReadFrequently: true })!;
  small.imageSmoothingQuality = 'high';
  small.drawImage(image, 0, 0, MODEL_EDGE, MODEL_EDGE);
  return small.getImageData(0, 0, MODEL_EDGE, MODEL_EDGE).data;
}
async function run(s: ort.InferenceSession, pixels: Uint8ClampedArray, outputs: string[]): Promise<Float32Array[]> {
  const answer = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', toModelInput(pixels), [1, 3, MODEL_EDGE, MODEL_EDGE]) }, outputs);
  return outputs.map((o) => answer[o].data as Float32Array);
}

/** What is on the photo; null where no garment is found. */
async function seeKind(photo: Blob): Promise<Guess | null> {
  const s = await getSession();
  const image = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const rgba = shrink(image);
    const [raw, layer] = await run(s, rgba, [s.outputNames[0], LAYER]);
    const guess = guessKind(layer, raw, image.width / image.height);
    return guess && { ...guess, pieces: piecesOn(tidy(toAlpha(raw)), rgba).length };
  } finally {
    image.close();
  }
}

/** Null where no garment is found or, unless [how] is 'anyway', where it is not sure. 'drawn': a picture on plain white. */
async function cutOut(photo: Blob, how: How): Promise<Blob | null> {
  const s = await getSession();
  const image = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const rgba = shrink(image);
    const look = async (pixels: Uint8ClampedArray) => toAlpha((await run(s, pixels, [s.outputNames[0]]))[0]);
    const seen = await look(rgba);
    // Sleeves that it misses are often found in the mirrored picture.
    const again = mirror(await look(mirror(rgba, 4)), 1);
    const sure = how === 'anyway' || agree(seen, again);
    let found = sure ? clearGaps(seen.map((a, i) => Math.max(a, again[i])), rgba) : null;
    if (how === 'drawn') {
      // The model makes cleaner edges, but may miss a cuff even on plain white.
      const white = offWhite(rgba, seen, again);
      if (white && (!found || lacksPart(found, white))) found = white;
    }
    if (!found) return null;
    const alpha = tidy(found);
    const box = garmentBox(alpha);
    if (!box) return null;

    const mask = new OffscreenCanvas(MODEL_EDGE, MODEL_EDGE);
    const m = mask.getContext('2d')!;
    const pixels = m.createImageData(MODEL_EDGE, MODEL_EDGE);
    for (let i = 0; i < alpha.length; i++) pixels.data[i * 4 + 3] = alpha[i];
    m.putImageData(pixels, 0, 0);

    const [bw, bh] = [(box.right - box.left) * image.width, (box.bottom - box.top) * image.height];
    const scale = Math.min(1, CUTOUT_EDGE / Math.max(bw, bh));
    const [w, h] = [Math.max(1, Math.round(bw * scale)), Math.max(1, Math.round(bh * scale))];
    const out = new OffscreenCanvas(w, h);
    const c = out.getContext('2d')!;
    c.imageSmoothingQuality = 'high';
    c.drawImage(mask, box.left * MODEL_EDGE, box.top * MODEL_EDGE, (box.right - box.left) * MODEL_EDGE, (box.bottom - box.top) * MODEL_EDGE, 0, 0, w, h);
    c.globalCompositeOperation = 'source-in';
    c.drawImage(image, box.left * image.width, box.top * image.height, bw, bh, 0, 0, w, h);
    return await lift(out).convertToBlob({ type: 'image/webp', quality: 0.9 }); // PNG where WebP cannot be written
  } finally {
    image.close();
  }
}

/** Each piece that lies on the photo as a photo of its own, without its neighbours; empty if there are not several. */
async function split(photo: Blob): Promise<Blob[]> {
  const s = await getSession();
  const image = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const rgba = shrink(image);
    const look = async (pixels: Uint8ClampedArray) => toAlpha((await run(s, pixels, [s.outputNames[0]]))[0]);
    const seen = await look(rgba);
    const again = mirror(await look(mirror(rgba, 4)), 1);
    const pieces = piecesOn(tidy(seen.map((a, i) => Math.max(a, again[i]))), rgba);
    if (pieces.length < 2) return [];
    const out: Blob[] = [];
    for (const piece of pieces) {
      const own = new Uint8ClampedArray(MODEL_EDGE * MODEL_EDGE);
      for (const i of piece) own[i] = 255;
      const box = garmentBox(own) ?? { left: 0, top: 0, right: 1, bottom: 1 };
      // Room around it, or the model takes the edge of the picture for its edge.
      const [mx, my] = [(box.right - box.left) * 0.08, (box.bottom - box.top) * 0.08];
      const [x0, y0, x1, y1] = [Math.max(0, box.left - mx), Math.max(0, box.top - my), Math.min(1, box.right + mx), Math.min(1, box.bottom + my)];
      const [w, h] = [(x1 - x0) * image.width, (y1 - y0) * image.height];
      const scale = Math.min(1, PIECE_EDGE / Math.max(w, h));
      const canvas = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale));
      const c = canvas.getContext('2d')!;
      c.imageSmoothingQuality = 'high';
      c.drawImage(image, x0 * image.width, y0 * image.height, w, h, 0, 0, canvas.width, canvas.height);
      cover(c, pieces.filter((p) => p !== piece), rgba, [x0, y0, x1, y1]);
      out.push(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
    }
    return out;
  } finally {
    image.close();
  }
}
const PIECE_EDGE = 1600;
/** Paints what reaches into the picture of a piece from its neighbours in the colour next to them. */
function cover(c: OffscreenCanvasRenderingContext2D, others: number[][], rgba: Uint8ClampedArray, [x0, y0, x1, y1]: number[]) {
  const E = MODEL_EDGE;
  const taken = new Set(others.flat());
  const cell = [c.canvas.width / ((x1 - x0) * E), c.canvas.height / ((y1 - y0) * E)];
  const shown = [...taken].filter((i) => (i % E) + 1 > x0 * E && i % E < x1 * E && Math.floor(i / E) + 1 > y0 * E && Math.floor(i / E) < y1 * E);
  if (!shown.length) return;
  // The floor's colour: the corners of the whole photo are seldom a garment.
  const floor = [0, E - 1, E * (E - 1), E * E - 1].filter((i) => !taken.has(i));
  const colour = [0, 1, 2].map((k) => Math.round(floor.reduce((sum, i) => sum + rgba[i * 4 + k], 0) / Math.max(1, floor.length)));
  c.fillStyle = `rgb(${colour.join(',')})`;
  for (const i of shown) c.fillRect(((i % E) - 1.5 - x0 * E) * cell[0], (Math.floor(i / E) - 1.5 - y0 * E) * cell[1], cell[0] * 4, cell[1] * 4);
}

// One photo at a time: several at once would only compete for memory.
let last: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent<{ id: number; photo: Blob; what: Ask }>) => {
  const { id, photo, what } = e.data;
  last = last.then((): Promise<Answer> => (what === 'guess' ? seeKind(photo) : what === 'split' ? split(photo) : cutOut(photo, what))).then(
    (answer) => self.postMessage({ id, answer }),
    (err) => self.postMessage({ id, error: String((err as Error)?.message ?? err) }),
  );
};
