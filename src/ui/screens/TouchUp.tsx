// Putting the picture of a piece right by hand. What does not belong there is wiped off (a clip, a hanger, a bit of the
// floor); what the app missed, like a sleeve, is rubbed along on the photo and comes back to its edges. Every pixel is the
// photo's own, and the photo stays.
import { useEffect, useRef, useState, type PointerEventHandler, type ReactNode, type RefObject } from 'react';
import { DEVICE_FULL, cutoutId, getImage, isFull } from '../../data/db';
import { cutAlong, outline } from '../../image/cutoutClient';
import { bringBack, clean, soften, wipeOff, type Stroke, type View } from '../../image/touchup';
import { Confirm, Icon, Sheet } from '../components';
import { line, useRub } from '../rub';
import { keepTouchedUp } from '../shop';
import { toast } from '../store';

type State = 'loading' | 'ready' | 'saving';
const wipe = (c: CanvasRenderingContext2D, stroke: Stroke) => {
  c.globalCompositeOperation = 'destination-out';
  line(c, stroke);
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

/** What both ways have in common: the picture, how wide the finger is, Undo and Save. */
function Editor({ title, text, canvas, label, state, count, rub, onUndo, make, imageId, onClose, onSaved, children }: {
  title: string; text: string; canvas: RefObject<HTMLCanvasElement>; label: string; state: State; count: number; onUndo: () => void;
  rub: { broad: boolean; setBroad: (b: boolean) => void; view: View; touch: Record<'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel', PointerEventHandler> };
  make: () => Promise<Blob | null>; imageId: string; onClose: () => void; onSaved?: () => void; children?: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const busy = saving || state !== 'ready';
  const save = async () => {
    setSaving(true);
    try {
      const blob = await make();
      if (blob) {
        await keepTouchedUp(imageId, blob);
        onSaved?.();
        return onClose();
      }
      toast('Nothing is left of the piece. Undo some of it first.');
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : "Couldn't save the picture. Please try again.");
    }
    setSaving(false);
  };
  const { view } = rub;
  return (
    <>
      <Sheet title={title} onClose={() => { if (!saving) (count ? setLeaving(true) : onClose()); }}>
        <p className="body-m muted">{text}</p>
        {state === 'loading' && <p className="row center-v gap12 body-m muted" role="status"><span className="spinner small" aria-hidden="true" /> Getting the picture ready…</p>}
        <div className="touch-up" hidden={state === 'loading'} {...rub.touch}>
          <canvas ref={canvas} role="img" aria-label={label} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }} />
        </div>
        {children}
        <div className="row gap12 center-v">
          <div className="segmented grow" role="group" aria-label="How wide it rubs">
            <button className={rub.broad ? '' : 'on'} aria-pressed={!rub.broad} onClick={() => rub.setBroad(false)}>Fine</button>
            <button className={rub.broad ? 'on' : ''} aria-pressed={rub.broad} onClick={() => rub.setBroad(true)}>Broad</button>
          </div>
          <button className="btn outlined" onClick={onUndo} disabled={!count || busy}><Icon name="back" size={18} /> Undo</button>
        </div>
        <button className="btn filled" onClick={() => void save()} disabled={!count || busy}>{saving ? 'Saving…' : 'Save'}</button>
      </Sheet>
      {leaving && <Confirm title="Leave without saving?" confirmLabel="Leave" cancelLabel="Keep going" onConfirm={onClose} onCancel={() => setLeaving(false)} />}
    </>
  );
}

/** Wipes something off the picture there is. [onMissing]: to the other way. */
export function TouchUp({ imageId, onClose, onSaved, onMissing }: { imageId: string; onClose: () => void; onSaved?: () => void; onMissing: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const picture = useRef<ImageBitmap | null>(null);
  const strokes = useRef<Stroke[]>([]);
  const [count, setCount] = useState(0);
  const [state, setState] = useState<State>('loading');
  const context = () => canvas.current!.getContext('2d')!;
  const redraw = () => {
    const c = context();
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
  const rub = useRub(canvas, state === 'ready', {
    onRub: (last) => wipe(context(), last),
    onDone: (s) => setCount(strokes.current.push(s)),
    onDrop: redraw,
  });
  const undo = () => {
    strokes.current.pop();
    setCount(strokes.current.length);
    redraw();
  };
  return (
    <Editor title="Touch up the picture" text="Wipe over what doesn't belong there, like a clip or a hanger. Use two fingers to zoom in." label="Your piece without its background"
      canvas={canvas} state={state} count={count} rub={rub} onUndo={undo} make={() => kept(canvas.current!)} imageId={imageId} onClose={onClose} onSaved={onSaved}>
      <button className="btn text self-start" disabled={count > 0} onClick={onMissing}>Is something missing?</button>{/* stays, or the picture would jump under the finger */}
    </Editor>
  );
}

/** The longer edge of the photo while it is worked on: enough to see the edge of a sleeve, and quick on a phone. */
const WORK_EDGE = 640;
/** Steps that can be undone. */
const MOST_STEPS = 20;

/** Brings back on the photo what the app missed. */
export function Missing({ imageId, onClose, onSaved }: { imageId: string; onClose: () => void; onSaved?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const work = useRef<{ photo: Blob; image: ImageData; masks: Uint8ClampedArray[] } | null>(null);
  const [count, setCount] = useState(0);
  const [wiping, setWiping] = useState(false);
  const [state, setState] = useState<State>('loading');
  const mask = () => work.current!.masks[work.current!.masks.length - 1];
  /** The photo, faint where it is left out. */
  const redraw = () => {
    const { image } = work.current!;
    const shown = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
    mask().forEach((a, i) => { shown.data[i * 4 + 3] = 50 + (a * 205) / 255; });
    canvas.current!.getContext('2d')!.putImageData(shown, 0, 0);
  };
  useEffect(() => {
    let live = true;
    const open = async () => {
      const photo = (await getImage(imageId))!;
      const [found, image] = await Promise.all([outline(photo), createImageBitmap(photo)]);
      if (!live) return;
      const scale = Math.min(1, WORK_EDGE / Math.max(image.width, image.height));
      const [w, h] = [Math.round(image.width * scale), Math.round(image.height * scale)];
      canvas.current!.width = w;
      canvas.current!.height = h;
      const c = canvas.current!.getContext('2d', { willReadFrequently: true })!;
      c.imageSmoothingQuality = 'high';
      c.drawImage(image, 0, 0, w, h);
      image.close();
      const pixels = c.getImageData(0, 0, w, h);
      // What was found, as large as the photo here.
      const small = document.createElement('canvas');
      small.width = found.w;
      small.height = found.h;
      const s = small.getContext('2d')!;
      const alpha = s.createImageData(found.w, found.h);
      found.alpha.forEach((a, i) => { alpha.data[i * 4 + 3] = a; });
      s.putImageData(alpha, 0, 0);
      c.clearRect(0, 0, w, h);
      c.drawImage(small, 0, 0, w, h);
      const first = c.getImageData(0, 0, w, h).data.filter((_, i) => i % 4 === 3);
      work.current = { photo, image: pixels, masks: [first] };
      redraw();
      setState('ready');
    };
    void open().catch(() => {
      if (!live) return;
      toast("Couldn't load the tool for this. The first time, it needs an internet connection.");
      onClose();
    });
    return () => { live = false; };
  }, [imageId]);
  const rub = useRub(canvas, state === 'ready', {
    onRub: (last) => {
      const c = canvas.current!.getContext('2d')!;
      c.strokeStyle = wiping ? '#d33' : '#2a7fff';
      line(c, last);
    },
    onDone: (stroke) => {
      const { image, masks } = work.current!;
      masks.push(wiping ? wipeOff(mask(), image.width, image.height, stroke) : bringBack(mask(), image.data, image.width, image.height, stroke));
      if (masks.length > MOST_STEPS + 1) masks.shift();
      setCount(masks.length - 1);
      redraw();
    },
    onDrop: redraw,
  });
  const undo = () => {
    work.current!.masks.pop();
    setCount(work.current!.masks.length - 1);
    redraw();
  };
  const make = () => {
    const { photo, image: { width: w, height: h } } = work.current!;
    return cutAlong(photo, { alpha: soften(mask(), w, h), w, h });
  };
  return (
    <Editor title="What is missing?" text="Rub along what is faint but belongs to it, like a sleeve. The app finds its edges." label="Your photo, faint where it is left out"
      canvas={canvas} state={state} count={count} rub={rub} onUndo={undo} make={make} imageId={imageId} onClose={onClose} onSaved={onSaved}>
      <div className="segmented" role="group" aria-label="What the finger does">
        <button className={wiping ? '' : 'on'} aria-pressed={!wiping} onClick={() => setWiping(false)}>Bring back</button>
        <button className={wiping ? 'on' : ''} aria-pressed={wiping} onClick={() => setWiping(true)}>Wipe off</button>
      </div>
    </Editor>
  );
}
