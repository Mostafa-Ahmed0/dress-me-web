// Wiping off a picture what does not belong to the piece: a clip, a hanger, a bit of the floor. Only the picture without its
// background changes; the photo stays, and so does every pixel that was not wiped.
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { DEVICE_FULL, cutoutId, getImage, isFull } from '../../data/db';
import { clean, pinch, type View } from '../../image/touchup';
import { Confirm, Icon, Sheet } from '../components';
import { keepTouchedUp } from '../shop';
import { toast } from '../store';

type Point = [number, number];
interface Stroke { width: number; at: Point[] }
/** As wide as on the screen, so that a picture brought nearer is wiped more finely. */
const WIDTHS = { Fine: 14, Broad: 36 };

const wipe = (c: CanvasRenderingContext2D, { width, at }: Stroke, from = 0) => {
  c.globalCompositeOperation = 'destination-out';
  c.lineCap = c.lineJoin = 'round';
  c.lineWidth = width;
  c.beginPath();
  const [first, ...rest] = at.slice(from);
  c.moveTo(...first);
  for (const p of rest.length ? rest : [first]) c.lineTo(...p);
  c.stroke();
  c.globalCompositeOperation = 'source-over';
};

/** The picture as it is on the canvas, without what is empty around it; null if nothing is left. */
async function kept(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const { width: w, height: h } = canvas;
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, w, h);
  const box = clean(pixels.data, w, h);
  if (!box) return null;
  const out = document.createElement('canvas');
  out.width = box.right - box.left;
  out.height = box.bottom - box.top;
  out.getContext('2d')!.putImageData(pixels, -box.left, -box.top);
  return new Promise((done) => out.toBlob(done, 'image/webp', 0.95)); // PNG where WebP cannot be written
}

export function TouchUp({ imageId, onClose }: { imageId: string; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const picture = useRef<ImageBitmap | null>(null);
  const strokes = useRef<Stroke[]>([]);
  const fingers = useRef(new Map<number, Point>());
  /** The stroke being made; none while two fingers move the picture, until both are up. */
  const now = useRef<Stroke | null>(null);
  const [count, setCount] = useState(0);
  const [broad, setBroad] = useState(false);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [state, setState] = useState<'loading' | 'ready' | 'saving'>('loading');
  const [leaving, setLeaving] = useState(false);

  const redraw = () => {
    const c = canvas.current!.getContext('2d')!;
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.drawImage(picture.current!, 0, 0);
    for (const s of strokes.current) wipe(c, s);
  };
  useEffect(() => {
    let live = true;
    void getImage(cutoutId(imageId)).then((b) => createImageBitmap(b!)).then((image) => {
      if (!live) return image.close();
      picture.current = image;
      canvas.current!.width = image.width;
      canvas.current!.height = image.height;
      redraw();
      setState('ready');
    }).catch(() => {
      if (!live) return;
      toast("Couldn't open the picture. Please try again.");
      onClose();
    });
    return () => {
      live = false;
      picture.current?.close();
      picture.current = null;
    };
  }, [imageId]);

  const onPicture = (e: PointerEvent): { at: Point; scale: number } => {
    const r = canvas.current!.getBoundingClientRect();
    const scale = canvas.current!.width / r.width;
    return { at: [(e.clientX - r.left) * scale, (e.clientY - r.top) * scale], scale };
  };
  const inWindow = (e: PointerEvent): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const down = (e: PointerEvent) => {
    if (state !== 'ready' || e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, inWindow(e));
    if (fingers.current.size > 1) { // not a stroke after all
      if (now.current) redraw();
      now.current = null;
      return;
    }
    const { at, scale } = onPicture(e);
    now.current = { width: WIDTHS[broad ? 'Broad' : 'Fine'] * scale, at: [at] };
    wipe(canvas.current!.getContext('2d')!, now.current);
  };
  const move = (e: PointerEvent) => {
    const all = fingers.current;
    if (!all.has(e.pointerId)) return;
    if (now.current) {
      now.current.at.push(onPicture(e).at);
      wipe(canvas.current!.getContext('2d')!, now.current, -2);
    } else if (all.size === 2) {
      const ids = [...all.keys()];
      const before = ids.map((id) => all.get(id)!) as [Point, Point];
      const after = ids.map((id, k) => (id === e.pointerId ? inWindow(e) : before[k])) as [Point, Point];
      const { clientWidth: w, clientHeight: h } = e.currentTarget;
      setView((v) => pinch(v, before, after, w, h));
    }
    all.set(e.pointerId, inWindow(e));
  };
  const up = (e: PointerEvent) => {
    if (!fingers.current.delete(e.pointerId) || !now.current) return;
    if (e.type === 'pointercancel') redraw();
    else setCount(strokes.current.push(now.current));
    now.current = null;
  };
  const undo = () => {
    strokes.current.pop();
    setCount(strokes.current.length);
    redraw();
  };
  const save = async () => {
    setState('saving');
    try {
      const blob = await kept(canvas.current!);
      if (blob) {
        await keepTouchedUp(imageId, blob);
        return onClose();
      }
      toast('Nothing is left of the piece. Undo some of it first.');
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : "Couldn't save the picture. Please try again.");
    }
    setState('ready');
  };
  const close = () => {
    if (state === 'saving') return;
    if (count) setLeaving(true);
    else onClose();
  };

  return (
    <>
      <Sheet title="Touch up the picture" onClose={close}>
        <p className="body-m muted">Wipe over what doesn't belong there, like a clip or a hanger. Use two fingers to zoom in.</p>
        <div className="touch-up" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <canvas ref={canvas} role="img" aria-label="Your piece without its background" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }} />
        </div>
        <div className="row gap12 center-v">
          <div className="segmented grow" role="group" aria-label="How wide it wipes">
            <button className={broad ? '' : 'on'} aria-pressed={!broad} onClick={() => setBroad(false)}>Fine</button>
            <button className={broad ? 'on' : ''} aria-pressed={broad} onClick={() => setBroad(true)}>Broad</button>
          </div>
          <button className="btn outlined" onClick={undo} disabled={!count || state !== 'ready'}><Icon name="back" size={18} /> Undo</button>
        </div>
        <button className="btn filled" onClick={() => void save()} disabled={!count || state !== 'ready'}>{state === 'saving' ? 'Saving…' : 'Save'}</button>
      </Sheet>
      {leaving && <Confirm title="Leave without saving?" confirmLabel="Leave" cancelLabel="Keep wiping" onConfirm={onClose} onCancel={() => setLeaving(false)} />}
    </>
  );
}
