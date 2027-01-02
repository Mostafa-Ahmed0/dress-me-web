// What the finger does on the picture of a piece (see TouchUp.tsx): pure sums, without a canvas.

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
