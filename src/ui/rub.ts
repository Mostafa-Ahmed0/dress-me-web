// A finger that rubs over a picture, and two that bring it nearer. The path is given in pixels of the canvas.
import { useRef, useState, type PointerEvent, type RefObject } from 'react';
import { pinch, type Stroke, type View } from '../image/touchup';

type Point = Stroke['at'][number];
/** As wide as on the screen, so that a picture brought nearer is rubbed more finely. */
export const WIDTHS = { Fine: 14, Broad: 36 };

/** [onRub]: a stroke begins or goes on ([last]: its newest part). [onDone]: it has ended. [onDrop]: it was none after all. */
export function useRub(canvas: RefObject<HTMLCanvasElement>, ready: boolean, { onRub, onDone, onDrop }: { onRub: (last: Stroke) => void; onDone: (s: Stroke) => void; onDrop: () => void }) {
  const fingers = useRef(new Map<number, Point>());
  /** None while two fingers move the picture, until both are up. */
  const now = useRef<Stroke | null>(null);
  const [broad, setBroad] = useState(false);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });

  const onPicture = (e: PointerEvent): { at: Point; scale: number } => {
    const r = canvas.current!.getBoundingClientRect();
    const scale = canvas.current!.width / r.width;
    return { at: [(e.clientX - r.left) * scale, (e.clientY - r.top) * scale], scale };
  };
  const inWindow = (e: PointerEvent): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const onPointerDown = (e: PointerEvent) => {
    if (!ready || e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, inWindow(e));
    if (fingers.current.size > 1) {
      if (now.current) onDrop();
      now.current = null;
      return;
    }
    const { at, scale } = onPicture(e);
    now.current = { width: WIDTHS[broad ? 'Broad' : 'Fine'] * scale, at: [at] };
    onRub(now.current);
  };
  const onPointerMove = (e: PointerEvent) => {
    const all = fingers.current;
    if (!all.has(e.pointerId)) return;
    if (now.current) {
      now.current.at.push(onPicture(e).at);
      onRub({ ...now.current, at: now.current.at.slice(-2) });
    } else if (all.size === 2) {
      const ids = [...all.keys()];
      const before = ids.map((id) => all.get(id)!) as [Point, Point];
      const after = ids.map((id, k) => (id === e.pointerId ? inWindow(e) : before[k])) as [Point, Point];
      const { clientWidth: w, clientHeight: h } = e.currentTarget;
      setView((v) => pinch(v, before, after, w, h));
    }
    all.set(e.pointerId, inWindow(e));
  };
  const onPointerUp = (e: PointerEvent) => {
    const stroke = now.current;
    if (!fingers.current.delete(e.pointerId) || !stroke) return;
    now.current = null;
    if (e.type === 'pointercancel') onDrop();
    else onDone(stroke);
  };
  return { broad, setBroad, view, touch: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } };
}

/** Draws [stroke] as it is set up in [c]. */
export function line(c: CanvasRenderingContext2D, { width, at }: Stroke) {
  c.lineCap = c.lineJoin = 'round';
  c.lineWidth = width;
  c.beginPath();
  const [first, ...rest] = at;
  c.moveTo(...first);
  for (const p of rest.length ? rest : [first]) c.lineTo(...p);
  c.stroke();
}
