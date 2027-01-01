// Guesses what is on a photo (a T-shirt, shoes...) from what U²-Net small sees on its way to the cut-out, so without a
// second model: one inner layer is averaged over a 4 x 4 grid on the garment and weighed for each kind. The weights
// were fitted to the 3,800 photos of "Clothing dataset small" (CC0); of its test photos 87 % come out right, and of
// those with a chance of at least 0.8 (two in three) 97 %.
import type { ItemColor } from '../engine/model';
import weights from './kindWeights.json';

/** The output of the model's layer that is used, and its size. */
export const LAYER = '1264';
const CHANNELS = 64, EDGE = 20, GRID = 4, STEPS = 16;
const MASK_EDGE = 80;
const INPUTS = CHANNELS * GRID * GRID + 4;

/** Adds [LAYER] to what the model gives out: one more piece of an ONNX file is merged into what is there. */
export function withLayer(model: Uint8Array): Uint8Array {
  const name = [...LAYER].map((c) => c.charCodeAt(0));
  const output = [0x0a, name.length, ...name]; // ValueInfoProto.name
  const graph = [0x62, output.length, ...output]; // GraphProto.output
  const extra = [0x3a, graph.length, ...graph]; // ModelProto.graph
  const all = new Uint8Array(model.length + extra.length);
  all.set(model);
  all.set(extra, model.length);
  return all;
}

export type Seen = 'dress' | 'hat' | 'longsleeve' | 'outwear' | 'pants' | 'shirt' | 'shoes' | 'shorts' | 'skirt' | 't-shirt';
/** [pieces]: how many lie next to each other on the photo. */
/** [colours]: those of the piece itself, without the floor. */
export interface Guess { is: Seen; chance: number; pieces?: number; colours?: ItemColor[] }

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
let table: { scale: Float32Array; weight: Int8Array } | null = null;
const weighed = () => (table ??= { scale: new Float32Array(bytes(weights.scale).buffer), weight: new Int8Array(bytes(weights.weights).buffer) });

/** [layer]: LAYER's answer; [raw]: the model's mask, 0 to 1 on a square; [aspect]: the photo's width by its height. */
export function guessKind(layer: ArrayLike<number>, raw: ArrayLike<number>, aspect: number): Guess | null {
  const edge = Math.sqrt(raw.length), cell = edge / MASK_EDGE;
  let [top, bottom, left, right, area] = [MASK_EDGE, 0, MASK_EDGE, 0, 0];
  for (let y = 0; y < MASK_EDGE; y++)
    for (let x = 0; x < MASK_EDGE; x++) {
      let sum = 0;
      for (let v = 0; v < cell; v++) for (let u = 0; u < cell; u++) sum += raw[(y * cell + v) * edge + x * cell + u];
      if (sum <= (cell * cell) / 2) continue;
      area++;
      [top, bottom, left, right] = [Math.min(top, y), Math.max(bottom, y + 1), Math.min(left, x), Math.max(right, x + 1)];
    }
  if (!area) return null;

  const at = (from: number, to: number) => Array.from({ length: STEPS }, (_, i) => Math.min(EDGE - 1, Math.floor(((from + ((i + 0.5) / STEPS) * (to - from)) / MASK_EDGE) * EDGE)));
  const ys = at(top, bottom), xs = at(left, right), per = STEPS / GRID;
  const input = new Float32Array(INPUTS);
  for (let c = 0; c < CHANNELS; c++)
    for (let i = 0; i < STEPS; i++)
      for (let j = 0; j < STEPS; j++)
        input[(c * GRID + Math.floor(i / per)) * GRID + Math.floor(j / per)] += layer[(c * EDGE + ys[i]) * EDGE + xs[j]] / (per * per);
  const [w, h] = [right - left, bottom - top];
  input.set([w / MASK_EDGE, h / MASK_EDGE, Math.log(((w + 1) * aspect) / (h + 1)), area / (MASK_EDGE * MASK_EDGE)], INPUTS - 4);

  const { scale, weight } = weighed();
  const points = weights.bias.map((bias, k) => input.reduce((sum, v, i) => sum + v * scale[i] * weight[k * INPUTS + i], bias));
  const most = Math.max(...points);
  const all = points.reduce((sum, p) => sum + Math.exp(p - most), 0);
  return { is: weights.kinds[points.indexOf(most)] as Seen, chance: 1 / all };
}
