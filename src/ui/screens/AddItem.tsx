import { useEffect, useRef, useState } from 'react';
import { DEVICE_FULL, addItem, addedBefore, getItem, isFull } from '../../data/db';
import type { ClothingItem } from '../../engine/model';
import { importPhoto, type ImportedPhoto } from '../../image/photo';
import { engine } from '../../worker/client';
import { forgetShared, readShared } from '../arrive';
import { addEach, addPhotos, lookAtPhotos, missedText, tidy, useArriving, usePieces } from '../batch';
import { noteAdded } from '../added';
import { clearByItself } from '../clear';
import { Confirm, Icon, Loading, TopBar } from '../components';
import { Draft, emptyDraft, type ItemDraft } from '../draft';
import { titleOf } from '../format';
import { lookAt, type Look } from '../looks';
import { shopOn } from '../shop';
import { useAccount } from '../../sync/account';
import { back, goInstead, toast, useUnsavedWork, type AppData } from '../store';
import { AddManyScreen, PieceScreen, SPLIT_FAILED } from './AddMany';
import { AddSteps, StepsFooter, useSteps } from './AddSteps';
import { CopyLookScreen } from './CopyLook';
import { colourAt, GarmentPhoto } from './ReviewForm';

export const IMPORT_FAILED = "Couldn't open that photo. It may be unavailable or not an image.";

type Stage = 'choose' | 'importing' | 'splitting' | 'review' | 'saving';

/** Several photos wait in a grid until they are sorted; [photo] is the one of them that is open. */
/** [like]: the piece of which there is another one to add, in another colour. */
export function AddItemScreen({ photo, like, data }: { photo?: string; like?: ClothingItem; data: AppData }) {
  const pieces = usePieces();
  const arriving = useArriving();
  useEffect(() => void tidy().then(lookAtPhotos), []);
  const add = async (files: File[]) => {
    const missed = missedText(await addPhotos(files));
    if (missed) toast(missed);
  };
  if (photo === 'shared') return <Shared data={data} onMany={(f) => void add(f)} />;
  if (photo === 'wish') return <AddOne wish onMany={() => undefined} />;
  if (photo === 'like' && !data.loaded) return <Loading text="Opening…" />;
  if (like) return <AddOne key={like.id} like={like} wish={!!like.wanted} onMany={() => undefined} />;
  const open = pieces.find((p) => p.id === photo);
  if (open) return <PieceScreen piece={open} />;
  if (pieces.length || arriving) return <AddManyScreen pieces={pieces} arriving={arriving} onAdd={(f) => void add(f)} />;
  return <AddOne onMany={(f) => void add(f)} />;
}

/** Pictures that came from another app. Of one, such as from a shop, it asks whether the piece is the user's already. */
function Shared({ onMany, data }: { data: AppData; onMany: (files: File[]) => void }) {
  const [files, setFiles] = useState<File[] | null>(null);
  const [wish, setWish] = useState<boolean | 'look' | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const busy = useRef(false); // with the one before; another one then waits
  busy.current = wish === true || wish === false; // a look has nothing to lose
  const many = useRef(onMany);
  many.current = onMany;
  useEffect(() => {
    let live = true;
    const read = () => void readShared().catch(() => []).then((all) => {
      if (!live || busy.current) return;
      if (all.length === 1) return setWish(null), setFiles(all);
      if (all.length) many.current(all);
      void forgetShared();
      goInstead('add');
      if (!all.length) toast('No picture arrived. Please save it to your gallery and add it from there.'); // after moving, which clears it
    });
    read();
    addEventListener('wardrobe-shared', read); // another one, while this is open
    return () => { live = false; removeEventListener('wardrobe-shared', read); };
  }, []);
  useEffect(() => {
    if (!files) return;
    const u = URL.createObjectURL(files[0]);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [files]);
  const leave = () => void (forgetShared(), back('wardrobe'));
  const choose = (w: boolean | 'look') => void (forgetShared(), setWish(w));

  if (files && wish === 'look') return <CopyLookScreen data={data} given={files[0]} />;
  if (files && wish != null) return <AddOne onMany={() => undefined} onSplit={() => goInstead('add')} wish={wish === true} photo={files[0]} />;
  return (
    <div className="screen">
      <TopBar title="Shared picture" onBack={leave} />
      <main className="content">
        {!files ? <Loading text="Opening the picture…" /> : (
          <div className="add-steps">
            <div className="pick-photo shared">{url && <img src={url} alt="The shared picture" />}</div>
            <h2 className="headline-s">Is it yours already?</h2>
            <button className="btn filled wide" onClick={() => choose(false)}><Icon name="wardrobe" size={18} /> Yes, add it to my wardrobe</button>
            <button className="btn tonal wide" onClick={() => choose(true)}><Icon name="bookmarkOutline" size={18} /> Not yet, put it on my wish list</button>
            <button className="btn text wide" onClick={() => choose('look')}><Icon name="sparkle" size={18} /> It's a look: copy it with my clothes</button>
          </div>
        )}
      </main>
    </div>
  );
}

/** [wish]: for the wish list, one at a time. [photo]: there is one already. */
function AddOne({ onMany, onSplit, wish = false, photo: given, like }: { onMany: (files: File[]) => void; onSplit?: () => void; wish?: boolean; photo?: File; like?: ClothingItem }) {
  const [stage, setStage] = useState<Stage>(given ? 'importing' : 'choose');
  const [photo, setPhoto] = useState<ImportedPhoto | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<ItemDraft>(like ? Draft.like(like) : emptyDraft());
  const [colorsLoading, setColorsLoading] = useState(false);
  const [colorsFailed, setColorsFailed] = useState(false);
  const [looks, setLooks] = useState<Look>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** The piece that has this photo already. */
  const [twin, setTwin] = useState<ClothingItem | null>(null);
  const at = useSteps(draft, like ? 3 : 1);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const gone = useRef(false);
  const latest = useRef<ImportedPhoto>(undefined);
  const original = useRef<File>(undefined); // larger than what is kept of it

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  // After leaving the screen nothing may navigate any more.
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);

  const leave = () => back(like ? `item/${like.id}` : wish ? 'wishes' : 'wardrobe');
  // Until the photo is saved, Back leads to the question before, and asks before it drops the photo.
  const goBack = () => {
    if (stage === 'saving') return; // finishes in a moment and moves on by itself
    if (stage === 'splitting') stopSplitting();
    else if (stage === 'choose') leave();
    else if (at.step > at.first) at.previous();
    else setConfirmDiscard(true);
  };
  useUnsavedWork(stage !== 'choose', goBack);

  const start = async (files: File[]) => {
    if (files.length > 1) onMany(files);
    if (files.length !== 1) return;
    setStage('importing');
    let p: ImportedPhoto;
    try {
      p = await importPhoto(files[0]);
    } catch {
      if (gone.current) return;
      setStage('choose');
      toast(IMPORT_FAILED);
      return;
    }
    if (gone.current) return;
    latest.current = p;
    original.current = files[0];
    setPhoto(p);
    setUrl(URL.createObjectURL(p.jpeg));
    setStage('review');
    setLooks(undefined);
    setColorsLoading(true);
    void addedBefore(p.jpeg).then((i) => i && latest.current === p && !gone.current && setTwin(i), () => undefined);
    const colors = await engine.extractColors(p.analysis.pixels, p.analysis.width, p.analysis.height).catch(() => []);
    setDraft((d) => Draft.withExtracted(d, colors));
    setColorsFailed(colors.length === 0);
    setColorsLoading(false);
    const seen = await lookAt(p.jpeg, colors, (better) => {
      if (latest.current !== p) return;
      setDraft((d) => Draft.withExtracted(d, better));
      setColorsFailed(false);
    }).catch(() => null);
    if (latest.current === p) setLooks(seen);
  };

  const begun = useRef(false);
  useEffect(() => {
    if (!given || begun.current) return;
    begun.current = true;
    void start([given]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with the photo it was opened with
  }, []);

  const pickAt = async (x: number, y: number) => {
    const c = await colourAt(photo?.jpeg, x, y);
    if (c != null) setDraft((d) => Draft.addColor(d, c));
  };

  const round = useRef(0);
  const stopSplitting = () => (round.current++, setStage('review'));
  const split = async () => {
    const mine = ++round.current, wanted = () => mine === round.current && !gone.current;
    setStage('splitting');
    try {
      if (await addEach(original.current!, wanted)) return onSplit?.(); // the grid of new photos takes over
      if (!wanted()) return;
      toast("Couldn't tell the pieces apart. Leave some space between them, or take a photo of each.");
      setLooks(null);
    } catch (e) {
      if (!wanted()) return;
      toast(isFull(e) ? DEVICE_FULL : SPLIT_FAILED);
    }
    setStage('review');
  };

  const save = async () => {
    if (!photo || !draft.category || stage !== 'review') return;
    setStage('saving');
    try {
      const id = await addItem({ ...Draft.toItem(draft), ...(wish ? { wanted: true } : {}), ...(like?.note ? { note: like.note } : {}), ...(like?.price ? { price: like.price } : {}) }, photo.jpeg);
      void getItem(id).then((i) => i && clearByItself([i], true));
      if (gone.current) return;
      setStage('choose');
      if (wish) return goInstead(`item/${id}`); // Back leads to the wish list
      noteAdded([id]);
      goInstead('today');
    } catch (e) {
      setStage('review');
      toast(isFull(e) ? DEVICE_FULL : "Couldn't save the item. Please try again.");
    }
  };

  const drawn = useAccount().user != null && shopOn(); // said before, not after
  const reviewing = stage === 'review' || stage === 'saving';

  return (
    <div className="screen">
      <TopBar title={wish ? 'New wish' : reviewing ? 'New item' : 'Add item'} onBack={goBack}
        actions={stage === 'review' && <button className="icon-btn" aria-label="Close" onClick={() => setConfirmDiscard(true)}><Icon name="close" /></button>} />
      <PhotoInputs one={wish || !!like} camera={cameraRef} gallery={galleryRef} onFiles={(f) => void start(f)} />
      <main className="content">
        {stage === 'choose' && (
          <div className="source-chooser">
            <Icon name="camera" size={64} className="primary" />
            <h2 className="headline-s">{like ? 'The same in another colour' : wish ? 'Add to your wish list' : 'Add clothes'}</h2>
            <p className="body-m muted">{like ? `Everything but the colour is filled in from ${titleOf(like)}. Just add a photo of the other one.` : wish ? 'Take a photo in the shop, or choose a picture you saved from an online shop. You then see what it would go with.' : 'Lay it flat or hang it up against a plain background, in good light. The app then takes the background away, right on this device.' + (drawn ? ' An AI then redraws the piece, and only that, as in an online shop.' : '')}</p>
            <button className="btn filled wide" onClick={() => cameraRef.current?.click()}><Icon name="camera" /> Take photo</button>
            <button className="btn tonal wide" onClick={() => galleryRef.current?.click()}><Icon name="gallery" /> Choose from gallery</button>
            {!wish && !like && <p className="body-s muted">Many clothes? Choose as many photos as you like, or lay several pieces next to each other on one photo, with some space between them. You then sort them together.</p>}
            {!wish && !like && <button className="btn text" onClick={() => goInstead('add/wish')}>Not yours yet? Put it on your wish list</button>}
          </div>
        )}
        {stage === 'importing' && <Loading text="Preparing photo…" />}
        {stage === 'splitting' && (
          <div className="add-steps">
            <div className="looking"><GarmentPhoto url={url} /></div>
            <Loading text="Finding the pieces…" />
            <button className="btn text" onClick={stopSplitting}>Cancel</button>
          </div>
        )}
        {reviewing && <AddSteps at={at} looks={looks} onSplit={wish || like ? undefined : () => void split()} photoUrl={url} draft={draft} onChange={(fn) => setDraft(fn)} colorsLoading={colorsLoading} colorsFailed={colorsFailed} onPickAt={pickAt} />}
      </main>
      {reviewing && <StepsFooter at={at} stop={wish ? 'Save to wish list' : 'Save to wardrobe'} onStop={() => void save()} busy={stage === 'saving'} />}
      {twin && stage === 'review' && !confirmDiscard && (
        <Confirm title="You added this photo before" message={`It belongs to this piece: ${titleOf(twin)}.`} confirmLabel="Add again" cancelLabel="Don't add"
          instead={{ label: 'See it', run: () => (setStage('choose'), goInstead(`item/${twin.id}`)) }}
          onConfirm={() => setTwin(null)} onCancel={() => (setTwin(null), setStage('choose'), leave())} />
      )}
      {confirmDiscard && (
        <Confirm
          title="Discard this item?"
          message={`The photo won't be added to your ${wish ? 'wish list' : 'wardrobe'}.`}
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          onConfirm={() => (setConfirmDiscard(false), setStage('choose'), leave())}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
    </div>
  );
}

export function PhotoInputs({ camera, gallery, onFiles, one = false }: { one?: boolean;  camera: React.Ref<HTMLInputElement>; gallery: React.Ref<HTMLInputElement>; onFiles: (files: File[]) => void }) {
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (files.length) onFiles(files);
  };
  return (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden data-testid="camera-input" onChange={take} />
      <input ref={gallery} type="file" accept="image/*" multiple={!one} hidden data-testid="gallery-input" onChange={take} />
    </>
  );
}
