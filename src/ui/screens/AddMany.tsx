import { useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { CATEGORY, SLOTS, SLOT_NAME, categoriesForSlot } from '../../engine/model';
import { getImage } from '../../data/db';
import { changeDraft, removePieces, savePieces, setKind, type Arriving, type Piece } from '../batch';
import { clearByItself } from '../clear';
import { Chip, Confirm, Icon, Photo, Sheet, Swatch, TopBar } from '../components';
import { Draft } from '../draft';
import { back, go, toast, usePhotoUrl, useUnsavedWork } from '../store';
import { PhotoInputs } from './AddItem';
import { AddSteps, StepsFooter, useSteps } from './AddSteps';
import { colourAt } from './ReviewForm';

const photos = (n: number) => (n === 1 ? '1 photo' : `${n} photos`);

/** All new photos together: tap those of one kind, say what they are, and save the lot. */
export function AddManyScreen({ pieces, arriving, onAdd }: { pieces: Piece[]; arriving: Arriving | null; onAdd: (files: File[]) => void }) {
  const [tapped, setTapped] = useState<string[]>([]);
  const [asking, setAsking] = useState<'kind' | 'remove' | null>(null);
  const [saving, setSaving] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const picked = tapped.filter((id) => pieces.some((p) => p.id === id));
  const open = pieces.filter((p) => !p.draft.category);
  const ready = pieces.filter((p) => p.draft.category);
  const allOpen = open.length > 0 && open.every((p) => picked.includes(p.id));

  const save = async () => {
    setSaving(true);
    try {
      const items = await savePieces();
      clearByItself(items);
      const saved = `Saved ${items.length === 1 ? '1 item' : `${items.length} items`}.`;
      if (open.length || arriving) toast(open.length ? `${saved} ${photos(open.length)} left to sort.` : saved);
      else {
        go('wardrobe'); // first, so that the message belongs to the wardrobe
        toast(saved);
      }
    } catch {
      toast("Couldn't save the items. Please try again.");
    }
    setSaving(false);
  };

  const grid = (list: Piece[], label: string) => (
    <ul className="pick-grid sorting" aria-label={label}>
      {list.map((p) => {
        const on = picked.includes(p.id);
        const main = p.draft.colors[0];
        const kind = p.draft.category && (p.draft.name.trim() || CATEGORY[p.draft.category].displayName);
        const colour = main ? nameOf(main.argb) : 'no colour found';
        return (
          <li key={p.id}>
            <button className={'pick-item' + (on ? ' on' : '')} aria-pressed={on} aria-label={[`Photo ${pieces.indexOf(p) + 1}`, kind, colour].filter(Boolean).join(', ')}
              onClick={() => setTapped(on ? picked.filter((id) => id !== p.id) : [...picked, p.id])}>
              <Photo imageId={p.id} alt="" />
              <span className="sort-label label-s">{main && <Swatch argb={main.argb} size={12} />}<span>{kind ?? colour}</span></span>
              {on && <span className="pick-check"><Icon name="check" size={16} /></span>}
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="screen">
      <TopBar title="New clothes" onBack={() => back('wardrobe')} actions={<>
        <button className="icon-btn" aria-label="Take photo" onClick={() => cameraRef.current?.click()}><Icon name="camera" /></button>
        <button className="icon-btn" aria-label="Choose from gallery" onClick={() => galleryRef.current?.click()}><Icon name="gallery" /></button>
      </>} />
      <PhotoInputs camera={cameraRef} gallery={galleryRef} onFiles={onAdd} />
      <main className="content">
        {arriving && <p className="row center-v center gap8 muted" role="status"><span className="spinner small" aria-hidden="true" /> Adding photos, {Math.min(arriving.done + 1, arriving.of)} of {arriving.of}</p>}
        {open.length > 0 && (
          <section className="col gap12" aria-labelledby="open-h">
            <div className="row gap12 center-v">
              <div className="grow">
                <h2 id="open-h" className="title-m">What are these? ({open.length})</h2>
                <p className="body-s muted">Tap everything of one kind, then choose the kind.</p>
              </div>
              <button className="btn text small" onClick={() => setTapped(allOpen ? [] : open.map((p) => p.id))}>{allOpen ? 'Select none' : 'Select all'}</button>
            </div>
            {grid(open, 'Photos to sort')}
          </section>
        )}
        {ready.length > 0 && (
          <section className="col gap12" aria-labelledby="ready-h">
            <div>
              <h2 id="ready-h" className="title-m">Ready to save ({ready.length})</h2>
              <p className="body-s muted">Wrong kind or colour? Tap a photo to change it.</p>
            </div>
            {grid(ready, 'Ready to save')}
          </section>
        )}
      </main>
      {(picked.length > 0 || ready.length > 0) && (
        <footer className="bottom-bar">
          {picked.length > 0 ? (
            <div className="row gap8 center-v">
              <button className="icon-btn round" aria-label={`Remove ${photos(picked.length)}`} onClick={() => setAsking('remove')}><Icon name="trash" /></button>
              {picked.length === 1 && <button className="btn tonal" onClick={() => go(`add/${picked[0]}`)}>Details</button>}
              <button className="btn filled grow" onClick={() => setAsking('kind')}>Choose kind ({picked.length})</button>
            </div>
          ) : (
            <button className="btn filled wide" onClick={() => void save()} disabled={saving}>
              {saving && <span className="spinner small" aria-label="Saving" />} Save {ready.length === 1 ? '1 item' : `${ready.length} items`}
            </button>
          )}
        </footer>
      )}
      {asking === 'kind' && (
        <Sheet title={picked.length === 1 ? 'What is this?' : `What are these ${picked.length}?`} onClose={() => setAsking(null)}>
          {SLOTS.map((s) => (
            <div key={s} className="col gap8" role="group" aria-label={SLOT_NAME[s]}>
              <h3 className="title-s">{SLOT_NAME[s]}</h3>
              <div className="row wrap gap8">
                {categoriesForSlot(s).map((c) => (
                  <Chip key={c} selected={pieces.every((p) => !picked.includes(p.id) || p.draft.category === c)} onClick={() => (setKind(picked, c), setTapped([]), setAsking(null))}>{CATEGORY[c].displayName}</Chip>
                ))}
              </div>
            </div>
          ))}
        </Sheet>
      )}
      {asking === 'remove' && (
        <Confirm title={`Remove ${photos(picked.length)}?`} message="They won't be added to your wardrobe. Your phone's own photos stay as they are." confirmLabel="Remove" cancelLabel="Keep"
          onConfirm={() => (setAsking(null), setTapped([]), void removePieces(picked))} onCancel={() => setAsking(null)} />
      )}
    </div>
  );
}

/** The questions about one of the new photos. Each answer is kept at once. */
export function PieceScreen({ piece }: { piece: Piece }) {
  const url = usePhotoUrl(piece.id);
  const at = useSteps(piece.draft);
  const goBack = () => (at.step > 1 ? at.previous() : back('add'));
  useUnsavedWork(at.step > 1, goBack);
  const pickAt = async (x: number, y: number) => {
    const c = await colourAt(await getImage(piece.id), x, y);
    if (c != null) changeDraft(piece.id, (d) => Draft.addColor(d, c));
  };
  return (
    <div className="screen">
      <TopBar title="Details" onBack={goBack} />
      <main className="content">
        <AddSteps at={at} photoUrl={url} draft={piece.draft} onChange={(fn) => changeDraft(piece.id, fn)} colorsLoading={false} colorsFailed={piece.draft.colors.length === 0} onPickAt={pickAt} />
      </main>
      <StepsFooter at={at} stop="Done" onStop={() => back('add')} />
    </div>
  );
}
