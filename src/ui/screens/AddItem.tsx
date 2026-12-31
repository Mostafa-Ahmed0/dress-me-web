import { useEffect, useRef, useState } from 'react';
import { addItem, getItem } from '../../data/db';
import { importPhoto, type ImportedPhoto } from '../../image/photo';
import { engine } from '../../worker/client';
import { addPhotos, tidy, useArriving, usePieces } from '../batch';
import { clearByItself } from '../clear';
import { Confirm, Icon, Loading, TopBar } from '../components';
import { Draft, emptyDraft, type ItemDraft } from '../draft';
import { back, go, toast, useUnsavedWork } from '../store';
import { AddManyScreen, PieceScreen } from './AddMany';
import { ReviewForm, colourAt } from './ReviewForm';

const IMPORT_FAILED = "Couldn't open that photo. It may be unavailable or not an image.";

type Stage = 'choose' | 'importing' | 'review' | 'saving';

/** Several photos wait in a grid until they are sorted; [photo] is the one of them that is open. */
export function AddItemScreen({ photo }: { photo?: string }) {
  const pieces = usePieces();
  const arriving = useArriving();
  useEffect(() => void tidy(), []);
  const add = async (files: File[]) => {
    const { unopened, noRoom } = await addPhotos(files);
    const n = unopened + noRoom;
    if (n) toast(`${n === 1 ? '1 photo' : `${n} photos`} couldn't be ${noRoom ? 'stored: this device is full' : 'opened'}.`);
  };
  const open = pieces.find((p) => p.id === photo);
  if (open) return <PieceScreen piece={open} />;
  if (pieces.length || arriving) return <AddManyScreen pieces={pieces} arriving={arriving} onAdd={(f) => void add(f)} />;
  return <AddOne onMany={(f) => void add(f)} />;
}

function AddOne({ onMany }: { onMany: (files: File[]) => void }) {
  const [stage, setStage] = useState<Stage>('choose');
  const [photo, setPhoto] = useState<ImportedPhoto | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<ItemDraft>(emptyDraft());
  const [colorsLoading, setColorsLoading] = useState(false);
  const [colorsFailed, setColorsFailed] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const gone = useRef(false);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  // After leaving the screen nothing may navigate any more.
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);

  // Until the photo is saved, Back asks first.
  useUnsavedWork(stage !== 'choose', () => stage !== 'saving' && setConfirmDiscard(true));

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
    setPhoto(p);
    setUrl(URL.createObjectURL(p.jpeg));
    setStage('review');
    setColorsLoading(true);
    const colors = await engine.extractColors(p.analysis.pixels, p.analysis.width, p.analysis.height).catch(() => []);
    setDraft((d) => Draft.withExtracted(d, colors));
    setColorsFailed(colors.length === 0);
    setColorsLoading(false);
  };

  const pickAt = async (x: number, y: number) => {
    const c = await colourAt(photo?.jpeg, x, y);
    if (c != null) setDraft((d) => Draft.addColor(d, c));
  };

  const save = async () => {
    if (!photo || !draft.category || stage !== 'review') return;
    setStage('saving');
    try {
      const id = await addItem(Draft.toItem(draft), photo.jpeg);
      void getItem(id).then((i) => i && clearByItself([i]));
      if (gone.current) return;
      setStage('choose');
      history.replaceState(null, '', '#/wardrobe');
      go(`item/${id}`);
    } catch {
      setStage('review');
      toast("Couldn't save the item. Please try again.");
    }
  };

  const onBack = () => {
    if (stage === 'saving') return; // finishes in a moment and moves on by itself
    if (stage === 'choose') back('wardrobe');
    else setConfirmDiscard(true);
  };
  const reviewing = stage === 'review' || stage === 'saving';

  return (
    <div className="screen">
      <TopBar title={reviewing ? 'Review item' : 'Add item'} onBack={onBack} />
      <PhotoInputs camera={cameraRef} gallery={galleryRef} onFiles={(f) => void start(f)} />
      <main className="content">
        {stage === 'choose' && (
          <div className="source-chooser">
            <Icon name="camera" size={64} className="primary" />
            <h2 className="headline-s">Add clothes</h2>
            <p className="body-m muted">One piece per photo, laid flat or hung up against a plain background, in good light. The app then takes the background away, right on this device.</p>
            <button className="btn filled wide" onClick={() => cameraRef.current?.click()}><Icon name="camera" /> Take photo</button>
            <button className="btn tonal wide" onClick={() => galleryRef.current?.click()}><Icon name="gallery" /> Choose from gallery</button>
            <p className="body-s muted">Choose as many photos as you like. You then sort them together: all T-shirts at once, all jeans at once.</p>
          </div>
        )}
        {stage === 'importing' && <Loading text="Preparing photo…" />}
        {reviewing && <ReviewForm photoUrl={url} draft={draft} onChange={(fn) => setDraft(fn)} colorsLoading={colorsLoading} colorsFailed={colorsFailed} onPickAt={pickAt} />}
      </main>
      {reviewing && (
        <footer className="bottom-bar">
          {!draft.category && <p className="body-s muted">Choose a category to save</p>}
          <button className="btn filled wide" onClick={save} disabled={!draft.category || stage === 'saving'}>
            {stage === 'saving' && <span className="spinner small" aria-label="Saving" />} Save to wardrobe
          </button>
        </footer>
      )}
      {confirmDiscard && (
        <Confirm
          title="Discard this item?"
          message="The photo won't be added to your wardrobe."
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          onConfirm={() => (setConfirmDiscard(false), setStage('choose'), back('wardrobe'))}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
    </div>
  );
}

export function PhotoInputs({ camera, gallery, onFiles }: { camera: React.Ref<HTMLInputElement>; gallery: React.Ref<HTMLInputElement>; onFiles: (files: File[]) => void }) {
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (files.length) onFiles(files);
  };
  return (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden data-testid="camera-input" onChange={take} />
      <input ref={gallery} type="file" accept="image/*" multiple hidden data-testid="gallery-input" onChange={take} />
    </>
  );
}
