import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { nameOf } from '../../engine/analyzer';
import { categoryOf, slotOf, type Kind, type Slot } from '../../engine/model';
import { DEVICE_FULL, getImage, isFull } from '../../data/db';
import { changeDraft, removePieces, savePieces, setKind, setKinds, sortable, splitPieces, useLooking, type Arriving, type Piece } from '../batch';
import { noteAdded } from '../added';
import { clearByItself } from '../clear';
import { Chip, Confirm, Icon, Photo, Sheet, Swatch, TopBar } from '../components';
import { Draft, emptyDraft } from '../draft';
import { guessOf, groups, looksLabel } from '../looks';
import { kindLabel } from '../format';
import { back, go, toast, usePhotoUrl, useUnsavedWork } from '../store';
import { PhotoInputs } from './AddItem';
import { AddSteps, KindChoices, SlotChoices, StepsFooter, useSteps, whichKind } from './AddSteps';
import { colourAt } from './ReviewForm';

const photos = (n: number) => (n === 1 ? '1 photo' : `${n} photos`);

export const SPLIT_FAILED = "Couldn't look at the photo. The first time, this needs an internet connection.";

/** All new photos together: tap those of one kind, say what they are, and save the lot. */
export function AddManyScreen({ pieces, arriving, onAdd }: { pieces: Piece[]; arriving: Arriving | null; onAdd: (files: File[]) => void }) {
  const [tapped, setTapped] = useState<string[]>([]);
  const [asking, setAsking] = useState<'kind' | 'remove' | null>(null);
  const [saving, setSaving] = useState(false);
  /** The photos gone through one by one, and how many of them are done. */
  const [round, setRound] = useState<{ ids: string[]; at: number } | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const picked = tapped.filter((id) => pieces.some((p) => p.id === id));
  const open = pieces.filter((p) => !p.draft.category);
  const ready = pieces.filter((p) => p.draft.category);
  const looking = useLooking();
  const known = sortable(open);
  const alike = groups(open);
  const crowded = open.filter((p) => p.looks === 'several').map((p) => p.id);
  const [splitting, setSplitting] = useState(false);
  const split = async () => {
    setSplitting(true);
    setTapped([]);
    try {
      const whole = await splitPieces(crowded);
      if (whole) toast(`Couldn't tell the pieces on ${photos(whole)} apart. It works best with some space between them.`);
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : SPLIT_FAILED);
    }
    setSplitting(false);
  };
  const allOpen = open.length > 0 && open.every((p) => picked.includes(p.id));

  // One that is gone or sorted meanwhile is not asked about.
  const from = (r: { ids: string[]; at: number }) => {
    const at = r.ids.findIndex((id, k) => k >= r.at && open.some((p) => p.id === id));
    return at < 0 ? null : { ids: r.ids, at };
  };
  const turn = round && from(round);
  const onTurn = turn && open.find((p) => p.id === turn.ids[turn.at])!;
  const nextTurn = () => setRound(turn && from({ ...turn, at: turn.at + 1 }));

  const save = async () => {
    setSaving(true);
    try {
      const items = await savePieces();
      clearByItself(items, true);
      const saved = `Saved ${items.length === 1 ? '1 item' : `${items.length} items`}.`;
      if (open.length || arriving) toast(open.length ? `${saved} ${photos(open.length)} left to sort.` : saved);
      else {
        noteAdded(items.map((i) => i.id));
        go('today');
      }
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : "Couldn't save the items. Please try again.");
    }
    setSaving(false);
  };

  const sort = () => {
    setKinds(known);
    setTapped([]);
    toast(`Sorted ${photos(known.size)}. Please check the kinds.`, { label: 'Undo', run: () => setKinds(new Map([...known.keys()].map((id) => [id, null]))) });
  };

  const grid = (list: Piece[], label: string) => (
    <ul className="pick-grid sorting" aria-label={label}>
      {list.map((p) => {
        const on = picked.includes(p.id);
        const main = p.draft.colors[0];
        const is = Draft.kind(p.draft), kind = is && (p.draft.name.trim() || kindLabel(is));
        const guess = kind || !p.looks ? null : p.looks === 'several' ? 'Several?' : looksLabel(p.looks);
        const colour = main ? nameOf(main.argb) : 'no colour found';
        return (
          <li key={p.id}>
            <button className={'pick-item' + (on ? ' on' : '')} aria-pressed={on} aria-label={[`Photo ${pieces.indexOf(p) + 1}`, kind ?? guess, colour].filter(Boolean).join(', ')}
              onClick={() => setTapped(on ? picked.filter((id) => id !== p.id) : [...picked, p.id])}>
              <Photo imageId={p.id} alt="" />
              <span className="sort-label label-s">{main && <Swatch argb={main.argb} size={12} />}<span>{kind ?? guess ?? colour}</span></span>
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
                <p className="body-s muted">Tap everything of one kind and choose it, or go one by one.</p>
              </div>
              <button className="btn text small" onClick={() => setTapped(allOpen ? [] : open.map((p) => p.id))}>{allOpen ? 'Select none' : 'Select all'}</button>
            </div>
            {splitting ? <p className="row center-v gap8 body-s muted" role="status"><span className="spinner small" aria-hidden="true" /> Finding the pieces…</p>
              : crowded.length > 0 && <button className="btn tonal wide" onClick={() => void split()}><Icon name="sparkle" size={18} /> {crowded.length === 1 ? 'Split the photo with several pieces' : `Split ${crowded.length} photos with several pieces`}</button>}
            {known.size > 0
              ? <button className="btn tonal wide" onClick={sort}><Icon name="sparkle" size={18} /> Sort {photos(known.size)} for me</button>
              : looking && <p className="row center-v gap8 body-s muted" role="status"><span className="spinner small" aria-hidden="true" /> Looking at the photos…</p>}
            {alike.length > 0 && (
              <div className="row wrap gap8" role="group" aria-label="Select what looks alike">
                {alike.map(({ name, ids }) => {
                  const on = ids.every((id) => picked.includes(id));
                  return <Chip key={name} selected={on} onClick={() => setTapped(on ? picked.filter((id) => !ids.includes(id)) : ids)}>{`${name} (${ids.length})`}</Chip>;
                })}
              </div>
            )}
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
      {(picked.length > 0 || ready.length > 0 || open.length > 1) && (
        <footer className="bottom-bar">
          {picked.length > 0 ? (
            <div className="row gap8 center-v">
              <button className="icon-btn round" aria-label={`Remove ${photos(picked.length)}`} onClick={() => setAsking('remove')}><Icon name="trash" /></button>
              {picked.length === 1 && <button className="btn tonal" onClick={() => go(`add/${picked[0]}`)}>Details</button>}
              <button className="btn filled grow" onClick={() => setAsking('kind')}>Choose kind ({picked.length})</button>
            </div>
          ) : (
            <div className="row gap8">
              {open.length > 1 && <button className={'btn grow ' + (ready.length ? 'tonal' : 'filled')} disabled={saving} onClick={() => setRound({ ids: open.map((p) => p.id), at: 0 })}>One by one</button>}
              {ready.length > 0 && <button className="btn filled grow" onClick={() => void save()} disabled={saving}>
                {saving && <span className="spinner small" aria-label="Saving" />} Save {ready.length === 1 ? '1 item' : `${ready.length} items`}
              </button>}
            </div>
          )}
        </footer>
      )}
      {asking === 'kind' && (
        <KindSheet count={picked.length} now={Draft.kind(pieces.find((p) => p.id === picked[0])?.draft ?? emptyDraft())} guessed={sameSlot(pieces.filter((p) => picked.includes(p.id)))} onClose={() => setAsking(null)}
          onChoose={(c) => (setKind(picked, c), setTapped([]), setAsking(null))} />
      )}
      {turn && onTurn && (
        <KindSheet count={1} now={null} guessed={sameSlot([onTurn])} turn={{ id: onTurn.id, text: `${turn.at + 1} of ${turn.ids.length}`, skip: nextTurn }} onClose={() => setRound(null)}
          onChoose={(c) => (setKind([onTurn.id], c), nextTurn())} />
      )}
      {asking === 'remove' && (
        <Confirm title={`Remove ${photos(picked.length)}?`} message="They won't be added to your wardrobe. Your phone's own photos stay as they are." confirmLabel="Remove" cancelLabel="Keep"
          onConfirm={() => (setAsking(null), setTapped([]), void removePieces(picked))} onCancel={() => setAsking(null)} />
      )}
    </div>
  );
}

/** The part of the wardrobe all of these look like, if the app is sure of each. */
function sameSlot(chosen: Piece[]): Slot | null {
  const slots = new Set(chosen.map((p) => (!p.draft.category && guessOf(p.looks)?.sure ? guessOf(p.looks)!.slot : null)));
  return slots.size === 1 ? [...slots][0] : null;
}

/** What the chosen photos show, in the same two questions as for a single piece. [now]: what the first of them was said to be. [guessed]: the first question need not be asked. [turn]: one of several that are gone through. */
function KindSheet({ count, now, guessed, turn: by, onClose, onChoose }: { count: number; now: Kind | null; guessed: Slot | null; turn?: { id: string; text: string; skip: () => void }; onClose: () => void; onChoose: (c: Kind) => void }) {
  const [said, setSaid] = useState<{ of?: string; slot: Slot | null }>({ of: by?.id, slot: guessed });
  const slot = said.of === by?.id ? said.slot : guessed; // the next photo starts anew
  const answers = useRef<HTMLDivElement>(null);
  const turn = (s: Slot | null) => {
    flushSync(() => setSaid({ of: by?.id, slot: s }));
    answers.current?.focus({ preventScroll: true }); // the button that had the focus is gone
  };
  const title = slot ? whichKind(slot) : count === 1 ? 'What is this?' : `What are these ${count}?`;
  return (
    <Sheet title={title} onClose={onClose}>
      {by && <div className="row gap12 center-v">
        <div className="ask-photo"><Photo key={by.id} imageId={by.id} alt="The photo" /></div>
        <p className="grow muted" role="status">{by.text}</p>
        <button className="btn text small" onClick={by.skip}>Skip</button>
      </div>}
      <div key={`${by?.id}-${slot}`} ref={answers} tabIndex={-1} role="group" aria-label={title} className={'question' + (slot ? '' : ' back')}>
        {slot ? <KindChoices slot={slot} chosen={now} onChoose={onChoose} /> : <SlotChoices chosen={now && slotOf(categoryOf(now))} onChoose={turn} />}
        {slot && <button className="btn text self-start" onClick={() => turn(null)}>Something else</button>}
      </div>
    </Sheet>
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
        <AddSteps at={at} looks={piece.looks ?? null} photoUrl={url} draft={piece.draft} onChange={(fn) => changeDraft(piece.id, fn)} colorsLoading={false} colorsFailed={piece.draft.colors.length === 0} onPickAt={pickAt} />
      </main>
      <StepsFooter at={at} stop="Done" onStop={() => back('add')} />
    </div>
  );
}
