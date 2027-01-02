// "Copy a look": tap the clothes on a picture, such as one saved from Pinterest, and get one's own pieces nearest to them.
// The picture stays on the device and is not kept.
import { useEffect, useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { SLOT_NAME, slotOrdinal, type Slot } from '../../engine/model';
import { DEVICE_FULL, isFull, saveOutfit } from '../../data/db';
import { importPhoto } from '../../image/photo';
import { Chip, EmptyState, FilterRow, Icon, ItemThumb, Loading, Swatch, TopBar } from '../components';
import { closest, findParts, nextPart, piecesOf, slotsOf, withFound, withPart, type Part } from '../copyLook';
import { useUnsavedWork, back, go, goInstead, toast, type AppData } from '../store';
import { IMPORT_FAILED, PhotoInputs } from './AddItem';
import { GarmentPhoto, colourAt } from './ReviewForm';

const SHOWN = 8;

/** [given]: a picture shared from another app. */
export function CopyLookScreen({ data, given }: { data: AppData; given?: File }) {
  const [photo, setPhoto] = useState<{ jpeg: Blob; url: string } | null>(null);
  const [opening, setOpening] = useState(given != null);
  const [look, setLook] = useState<Part[]>([]);
  /** The kind chosen by hand; otherwise the next one an outfit needs. */
  const [asked, setAsked] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const url = photo?.url;
  const items = data.items;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  useUnsavedWork(photo != null || opening, undefined, true);

  /** Which picture is looked at: an answer about an earlier one is of no use. */
  const turn = useRef(0);
  useEffect(() => () => void turn.current++, []);
  const [looking, setLooking] = useState(false);
  /** When something was last found, and when that last changed what is to be tapped. */
  const foundAt = useRef(-Infinity);
  const moved = useRef(-Infinity);
  const fill = async (jpeg: Blob) => {
    const mine = ++turn.current;
    foundAt.current = moved.current = -Infinity;
    setLooking(true);
    await findParts(jpeg, (found) => {
      if (mine !== turn.current) return false;
      foundAt.current = performance.now();
      setLook((l) => withFound(l, [found], items));
      return true;
    }).catch(() => {}); // then it is tapped
    if (mine === turn.current) setLooking(false);
  };
  const open = async (file: File) => {
    setOpening(true);
    try {
      const { jpeg } = await importPhoto(file);
      setPhoto({ jpeg, url: URL.createObjectURL(jpeg) });
      setLook([]);
      setAsked(null);
      void fill(jpeg);
    } catch {
      toast(IMPORT_FAILED);
    }
    setOpening(false);
  };
  const begun = useRef(false);
  useEffect(() => {
    if (!given || begun.current) return;
    begun.current = true;
    void open(given);
  }, [given]);

  const part = asked ?? nextPart(look, items);
  useEffect(() => {
    const now = performance.now();
    if (now - foundAt.current < 200) moved.current = now;
  }, [part]);
  const tap = async (x: number, y: number) => {
    if (!part || performance.now() - moved.current < 700) return; // that tap was meant for the piece asked for before
    const argb = await colourAt(photo?.jpeg, x, y);
    if (argb == null) return;
    setLook((l) => withPart(l, part, argb, items));
    setAsked(null);
  };
  const choose = (slot: Slot, id: number) => setLook((l) => l.map((p) => (p.slot === slot ? { ...p, id: p.id === id ? null : id } : p)));
  const pieces = piecesOf(look, items);
  const save = async () => {
    setBusy(true);
    try {
      await saveOutfit(pieces.map((i) => i.id), '');
      go('plan');
      toast('Outfit saved.');
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : "Couldn't save the outfit. Please try again.");
      setBusy(false);
    }
  };

  const bar = <TopBar title="Copy a look" onBack={() => back('suggestions')} actions={photo && <button className="icon-btn" aria-label="Another picture" onClick={() => gallery.current?.click()}><Icon name="gallery" /></button>} />;
  if (!data.loaded || opening) return <div className="screen">{bar}<Loading text="Opening the picture…" /></div>;
  if (!items.length)
    return <div className="screen">{bar}<main className="content"><EmptyState icon="wardrobe" title="Your wardrobe is empty" message="A look is put together from your own clothes." actionLabel="Add clothes" onAction={() => goInstead('add')} /></main></div>;
  return (
    <div className="screen">
      {bar}
      <PhotoInputs one camera={camera} gallery={gallery} onFiles={(f) => void open(f[0])} />
      <main className="content">
        {!photo ? (
          <div className="source-chooser">
            <Icon name="gallery" size={64} className="primary" />
            <h2 className="headline-s">A look you like, from your own clothes</h2>
            <p className="body-m muted">Choose a picture of someone's outfit, such as a screenshot. The app finds your own clothes that come closest. What it can't make out, you tap. The picture stays on this device.</p>
            <button className="btn filled wide" onClick={() => gallery.current?.click()}><Icon name="gallery" /> Choose a picture</button>
            <button className="btn tonal wide" onClick={() => camera.current?.click()}><Icon name="camera" /> Take a photo</button>
          </div>
        ) : (
          <>
            <div className="look-photo"><GarmentPhoto url={photo.url} alt="The look" hint={null} picking={part != null} onPick={(x, y) => void tap(x, y)} /></div>
            <h2 className="title-m" aria-live="polite">{part ? `Tap the ${NAME[part]}` : 'More in the picture? Choose it here, then tap it.'}</h2>
            {looking && <p className="row gap8 center-v body-s muted" role="status"><span className="spinner small" aria-hidden="true" /> Looking for the clothes by itself…</p>}
            <FilterRow label="What you tap" chosen={part}>
              {slotsOf(items).map((s) => <Chip key={s} icon={look.some((p) => p.slot === s) ? 'check' : undefined} selected={part === s} onClick={() => setAsked(s)}>{SLOT_NAME[s]}</Chip>)}
            </FilterRow>
            {[...look].sort((a, b) => slotOrdinal(a.slot) - slotOrdinal(b.slot)).map((p) => {
              const found = closest(p.slot, p.argb, items).slice(0, SHOWN);
              return (
                <section key={p.slot} aria-labelledby={`look-${p.slot}`}>
                  <h2 id={`look-${p.slot}`} className="title-m row gap8 center-v"><Swatch argb={p.argb} size={20} /> {SLOT_NAME[p.slot]}, {nameOf(p.argb)}</h2>
                  {!found[0]?.near && <p className="body-s muted">You have nothing in this colour. The closest:</p>}
                  <div className="shelf scroll-x">{found.map(({ item }) => <ItemThumb key={item.id} item={item} picked={item.id === p.id} onClick={() => choose(p.slot, item.id)} />)}</div>
                </section>
              );
            })}
          </>
        )}
      </main>
      {look.length > 0 && (
        <footer className="bottom-bar">
          <button className="btn filled" disabled={pieces.length < 2 || busy} onClick={() => void save()}>{pieces.length < 2 ? 'Tap one more piece' : 'Save outfit'}</button>
        </footer>
      )}
    </div>
  );
}

const NAME: Record<Slot, string> = { TOP: 'top', BOTTOM: 'trousers or skirt', ONE_PIECE: 'dress', MID_LAYER: 'jumper or blazer', OUTERWEAR: 'jacket or coat', SHOES: 'shoes', ACCESSORY: 'accessory' };
