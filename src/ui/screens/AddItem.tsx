import { useEffect, useRef, useState } from 'react';
import { newItem } from '../../engine/model';
import { addItem, getItem } from '../../data/db';
import { importPhoto, photoPixels, type ImportedPhoto } from '../../image/photo';
import { engine } from '../../worker/client';
import { clearByItself } from '../clear';
import { Confirm, Icon, Loading, TopBar } from '../components';
import { back, go, toast, useUnsavedWork } from '../store';
import { Draft, ReviewForm, emptyDraft, type ItemDraft } from './ReviewForm';

const MAX_BATCH = 20;
const IMPORT_FAILED = "Couldn't open that photo. It may be unavailable or not an image.";

type Stage = 'choose' | 'importing' | 'review' | 'saving';

export function AddItemScreen() {
  const [stage, setStage] = useState<Stage>('choose');
  const [queue, setQueue] = useState<File[]>([]);
  const [index, setIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const [saved, setSaved] = useState<number[]>([]);
  const [photo, setPhoto] = useState<ImportedPhoto | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<ItemDraft>(emptyDraft());
  const [colorsLoading, setColorsLoading] = useState(false);
  const [colorsFailed, setColorsFailed] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);
  const unopened = useRef(0);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  // Leaving the screen ends the batch: nothing may navigate or open a photo afterwards.
  useEffect(() => () => {
    gen.current++;
  }, []);

  // Until the last photo is saved or skipped, Back asks first.
  useUnsavedWork(stage !== 'choose', () => stage !== 'saving' && setConfirmDiscard(true));

  const startBatch = (files: File[]) => {
    const list = files.slice(0, MAX_BATCH);
    if (list.length === 0) return;
    if (files.length > MAX_BATCH) toast(`Only the first ${MAX_BATCH} of ${files.length} photos were added. Add the rest afterwards.`);
    setSaved([]);
    unopened.current = 0;
    setTotal(list.length);
    setIndex(0);
    importNext(list, 0, []);
  };

  const finish = (savedIds: number[]) => {
    setStage('choose');
    setPhoto(null);
    setUrl(null);
    const n = unopened.current;
    const missed = n ? `${n === 1 ? '1 photo' : `${n} photos`} couldn't be opened.` : '';
    if (savedIds.length > 1) {
      go('wardrobe'); // navigate first so the toast belongs to the wardrobe screen
      toast(`Saved ${savedIds.length} items.${missed && ' ' + missed}`);
    } else if (savedIds.length === 1) {
      history.replaceState(null, '', '#/wardrobe');
      go(`item/${savedIds[0]}`);
      if (missed) toast(`Saved. ${missed}`);
    }
  };

  const importNext = async (pending: File[], idx: number, savedIds: number[]) => {
    if (pending.length === 0) {
      finish(savedIds);
      return;
    }
    const [file, ...rest] = pending;
    setQueue(rest);
    setIndex(idx + 1);
    setStage('importing');
    setDraft(emptyDraft());
    setColorsFailed(false);
    const myGen = ++gen.current;
    let p: ImportedPhoto;
    try {
      p = await importPhoto(file);
    } catch {
      if (myGen !== gen.current) return;
      unopened.current++;
      toast(IMPORT_FAILED);
      importNext(rest, idx + 1, savedIds);
      return;
    }
    if (myGen !== gen.current) return;
    setPhoto(p);
    setUrl(URL.createObjectURL(p.jpeg));
    setStage('review');
    setColorsLoading(true);
    try {
      const colors = await engine.extractColors(p.analysis.pixels, p.analysis.width, p.analysis.height);
      if (myGen !== gen.current) return;
      setDraft((d) => Draft.withExtracted(d, colors));
      setColorsFailed(colors.length === 0);
    } catch {
      if (myGen === gen.current) setColorsFailed(true);
    } finally {
      if (myGen === gen.current) setColorsLoading(false);
    }
  };

  const pickAt = async (x: number, y: number) => {
    if (!photo) return;
    const myGen = gen.current;
    try {
      const px = await photoPixels(photo.jpeg, 512);
      const c = await engine.samplePatch(px.pixels, px.width, px.height, x, y);
      if (myGen !== gen.current) return; // saved or skipped meanwhile
      if (c == null) toast("Couldn't read a colour there. Try another spot.");
      else setDraft((d) => Draft.addColor(d, c));
    } catch {
      toast("Couldn't read a colour there. Try another spot.");
    }
  };

  const save = async () => {
    if (!photo || stage !== 'review') return;
    if (!draft.category) {
      toast('Choose a category first.');
      return;
    }
    setStage('saving');
    const myGen = gen.current;
    try {
      const id = await addItem(
        newItem({
          category: draft.category,
          name: draft.name.trim() || null,
          colors: Draft.normalizedColors(draft),
          warmth: draft.warmth,
          formality: draft.formality,
          pattern: draft.pattern,
          waterResistant: draft.waterResistant,
          seasons: draft.seasons,
          createdAt: Date.now(),
        }),
        photo.jpeg,
      );
      void getItem(id).then((i) => i && clearByItself(i));
      if (myGen !== gen.current) return;
      const ids = [...saved, id];
      setSaved(ids);
      if (queue.length) toast('Saved. Next photo…');
      importNext(queue, index, ids);
    } catch {
      setStage('review');
      toast("Couldn't save the item. Please try again.");
    }
  };

  const skip = () => importNext(queue, index, saved);

  const abandon = () => {
    gen.current++;
    setConfirmDiscard(false);
    setStage('choose');
    back('wardrobe');
  };

  const onBack = () => {
    if (stage === 'saving') return; // finishes in a moment and moves on by itself
    if (stage === 'choose') back('wardrobe');
    else setConfirmDiscard(true);
  };
  const isBatch = total > 1;
  const remaining = Math.max(0, total - index);

  return (
    <div className="screen">
      <TopBar title={stage === 'review' || stage === 'saving' ? (isBatch ? `Photo ${index} of ${total}` : 'Review item') : 'Add item'} onBack={onBack} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden data-testid="camera-input"
        onChange={(e) => { startBatch([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <input ref={galleryRef} type="file" accept="image/*" multiple hidden data-testid="gallery-input"
        onChange={(e) => { startBatch([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <main className="content">
        {stage === 'choose' && (
          <div className="source-chooser">
            <Icon name="camera" size={64} className="primary" />
            <h2 className="headline-s">Add a garment</h2>
            <p className="body-m muted">Lay it flat or hang it up against a plain background, in good light. The app then takes the background away, right on this device.</p>
            <button className="btn filled wide" onClick={() => cameraRef.current?.click()}><Icon name="camera" /> Take photo</button>
            <button className="btn tonal wide" onClick={() => galleryRef.current?.click()}><Icon name="gallery" /> Choose from gallery</button>
            <p className="body-s muted">You can pick up to {MAX_BATCH} photos and review them one by one.</p>
          </div>
        )}
        {stage === 'importing' && <Loading text={isBatch ? `Preparing photo ${index} of ${total}…` : 'Preparing photo…'} />}
        {(stage === 'review' || stage === 'saving') && (
          <ReviewForm photoUrl={url} draft={draft} onChange={(fn) => setDraft(fn)} colorsLoading={colorsLoading} colorsFailed={colorsFailed} onPickAt={pickAt} />
        )}
      </main>
      {(stage === 'review' || stage === 'saving') && (
        <footer className="bottom-bar">
          {!draft.category && <p className="body-s muted">Choose a category to save</p>}
          <div className="row gap12 end center-v">
            {isBatch && <button className="btn text" onClick={skip} disabled={stage === 'saving'}>Skip photo</button>}
            <button className="btn filled grow" onClick={save} disabled={!draft.category || stage === 'saving'}>
              {stage === 'saving' && <span className="spinner small" aria-label="Saving" />} Save to wardrobe
            </button>
          </div>
        </footer>
      )}
      {confirmDiscard && (
        <Confirm
          title="Discard this item?"
          message={
            "The photo won't be added to your wardrobe." +
            (remaining > 0 ? ` The other ${remaining} selected photo${remaining === 1 ? '' : 's'} will be skipped too.` : '') +
            (saved.length > 0 ? ' Items you already saved stay saved.' : '')
          }
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          onConfirm={abandon}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
    </div>
  );
}
