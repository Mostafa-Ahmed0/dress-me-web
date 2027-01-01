import { useEffect, useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import {
  CATEGORY, FORMALITIES, FORMALITY_NAME, PATTERNS, PATTERN_NAME, SEASONS, SEASON_NAME, SLOTS, SLOT_NAME,
  type Formality, type Slot,
} from '../../engine/model';
import { fitImage, toNormalized } from '../../image/skin';
import { Chip, Segmented, Swatch, useDismiss } from '../components';
import { Draft, MAX_COLORS, MAX_NAME, touch, type ItemDraft } from '../draft';
import { kindsIn, warmthLabel } from '../format';
import { calm } from '../motion';
import { toast } from '../store';
import { photoPixels } from '../../image/photo';
import { engine } from '../../worker/client';

/** The colour of [photo] at a spot (0..1), or null after saying that there is none. */
export async function colourAt(photo: Blob | undefined, x: number, y: number): Promise<number | null> {
  try {
    const px = await photoPixels(photo!, 512);
    const c = await engine.samplePatch(px.pixels, px.width, px.height, x, y);
    if (c != null) return c;
  } catch {
    /* said below */
  }
  toast("Couldn't read a colour there. Try another spot.");
  return null;
}

function EditableSwatch({ argb, dominant, onRemove, onMakeDominant }: { argb: number; dominant: boolean; onRemove: () => void; onMakeDominant: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const name = nameOf(argb);
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="edit-swatch" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={`${name}, ${dominant ? 'main colour' : 'secondary colour'}`}>
        <Swatch argb={argb} size={44} selected={dominant} />
        <span className="label-s">{name}</span>
      </button>
      {open && (
        <div className="menu" role="menu">
          {!dominant && <button role="menuitem" onClick={() => (setOpen(false), onMakeDominant())}>Make main colour</button>}
          <button role="menuitem" onClick={() => (setOpen(false), onRemove())}>Remove</button>
        </div>
      )}
    </div>
  );
}

type Change = (fn: (d: ItemDraft) => ItemDraft) => void;
interface Part { draft: ItemDraft; onChange: Change }
export interface FormProps extends Part {
  photoUrl: string | null;
  colorsLoading: boolean;
  colorsFailed: boolean;
  onPickAt: (x: number, y: number) => void;
}

export function GarmentPhoto({ url, picking = false, onPick, alt = 'Garment photo', hint = 'Tap the garment to pick a colour' }: { url: string | null; picking?: boolean; alt?: string; hint?: string | null; onPick?: (x: number, y: number) => void }) {
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (picking) imgRef.current?.closest('.pick-photo')?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  }, [picking]);
  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const img = imgRef.current;
    if (!picking || !img) return;
    const box = e.currentTarget.getBoundingClientRect();
    const n = toNormalized(fitImage(img.naturalWidth, img.naturalHeight, box.width, box.height), e.clientX - box.left, e.clientY - box.top);
    if (n) onPick?.(n[0], n[1]);
  };
  return (
    <div className={'pick-photo' + (picking ? ' picking' : '')} onClick={onClick} data-testid="review-photo">
      {url && <img ref={imgRef} src={url} alt={picking ? `${alt}. Tap a spot to pick its colour.` : alt} draggable={false} />}
      {picking && hint && <span className="pick-hint">{hint}</span>}
    </div>
  );
}

export function ColoursPart({ draft, onChange, loading, failed, picking, setPicking }: Part & { loading: boolean; failed: boolean; picking: boolean; setPicking: (on: boolean) => void }) {
  return (
    <>
      <div className="row gap12 wrap top" data-testid="draft-colours">
        {loading && <span className="spinner" role="status" aria-label="Finding colours" />}
        {draft.colors.map((c, i) => (
          <EditableSwatch
            key={c.argb + '-' + i}
            argb={c.argb}
            dominant={i === 0}
            onRemove={() => onChange((d) => Draft.removeColor(d, i))}
            onMakeDominant={() => onChange((d) => Draft.makeDominant(d, i))}
          />
        ))}
        {draft.colors.length < MAX_COLORS && (
          <Chip selected={picking} onClick={() => setPicking(!picking)} icon="picker">{picking ? 'Cancel' : 'Pick from photo'}</Chip>
        )}
      </div>
      {!loading && draft.colors.length === 0 && (
        <p className="body-s muted">{failed ? "Couldn't detect colours automatically. Pick them from the photo." : 'No colours yet. Pick them from the photo.'}</p>
      )}
    </>
  );
}

export const WarmthPart = ({ draft, onChange }: Part) => (
  <label className="col gap4">
    <span className="body-m">Warmth: {warmthLabel(draft.warmth)}</span>
    <input type="range" min={1} max={5} step={1} value={draft.warmth} aria-valuetext={warmthLabel(draft.warmth)}
      onChange={(e) => onChange((d) => ({ ...d, warmth: Number(e.target.value), touched: touch(d, 'WARMTH') }))} />
  </label>
);

export const FormalityPart = ({ draft, onChange }: Part) => (
  <Segmented label="Formality" options={FORMALITIES.map((f) => [f, FORMALITY_NAME[f]] as [Formality, string])} value={draft.formality}
    onChange={(f) => onChange((d) => ({ ...d, formality: f, touched: touch(d, 'FORMALITY') }))} />
);

export const WaterPart = ({ draft, onChange }: Part) => (
  <label className="switch-row">
    <span className="body-m grow">Water resistant</span>
    <input type="checkbox" role="switch" checked={draft.waterResistant}
      onChange={(e) => onChange((d) => ({ ...d, waterResistant: e.target.checked, touched: touch(d, 'WATER') }))} />
  </label>
);

export const NamePart = ({ draft, onChange }: Part) => (
  <label className="field">
    <span className="label-l">Name (optional)</span>
    <input type="text" value={draft.name} maxLength={MAX_NAME} placeholder={draft.category ? CATEGORY[draft.category].displayName : 'e.g. Grey wool jumper'}
      onChange={(e) => onChange((d) => ({ ...d, name: e.target.value.slice(0, MAX_NAME) }))} autoCapitalize="sentences" enterKeyHint="done" />
  </label>
);

export const SeasonsPart = ({ draft, onChange }: Part) => (
  <div className="row wrap gap8">
    {SEASONS.map((s) => (
      <Chip key={s} selected={draft.seasons.includes(s)}
        onClick={() => onChange((d) => ({ ...d, seasons: d.seasons.includes(s) ? d.seasons.filter((x) => x !== s) : SEASONS.filter((x) => x === s || d.seasons.includes(x)) }))}>
        {SEASON_NAME[s]}
      </Chip>
    ))}
  </div>
);

/** Everything on one page, to change something about a piece that is there already. New ones are asked about in steps (AddSteps). */
export function ReviewForm({ photoUrl, draft, onChange, colorsLoading, colorsFailed, onPickAt }: FormProps) {
  const [picking, setPicking] = useState(false);
  const [slot, setSlot] = useState<Slot | null>(draft.category ? CATEGORY[draft.category].slot : null);
  const part = { draft, onChange };
  return (
    <div className="col gap20 form">
      <GarmentPhoto url={photoUrl} picking={picking} onPick={(x, y) => (setPicking(false), onPickAt(x, y))} />

      <section className="col gap8" aria-labelledby="cat-h">
        <div>
          <h2 id="cat-h" className="title-m">Category</h2>
          <p className="body-s muted">{draft.category ? CATEGORY[draft.category].displayName : 'Required. What kind of garment is it?'}</p>
        </div>
        <div className="chips-row scroll-x" role="group" aria-label="Slot">
          {SLOTS.map((s) => <Chip key={s} selected={s === slot} onClick={() => setSlot(s)}>{SLOT_NAME[s]}</Chip>)}
        </div>
        {slot && (
          <div className="row wrap gap8" role="group" aria-label="Category">
            {kindsIn(slot).map((c) => (
              <Chip key={c} selected={draft.category === c} onClick={() => onChange((d) => Draft.withCategory(d, c))}>{CATEGORY[c].displayName}</Chip>
            ))}
          </div>
        )}
      </section>

      <section className="col gap8" aria-labelledby="colours-h">
        <div>
          <h2 id="colours-h" className="title-m">Colours</h2>
          <p className="body-s muted">Main colour first. Tap a colour to change it.</p>
        </div>
        <ColoursPart {...part} loading={colorsLoading} failed={colorsFailed} picking={picking} setPicking={setPicking} />
      </section>

      <section className="col gap12" aria-labelledby="det-h">
        <h2 id="det-h" className="title-m">Details</h2>
        <WarmthPart {...part} />
        <span className="body-m">Formality</span>
        <FormalityPart {...part} />
        <span className="body-m">Pattern</span>
        <div className="row wrap gap8">
          {PATTERNS.map((p) => <Chip key={p} selected={draft.pattern === p} onClick={() => onChange((d) => ({ ...d, pattern: p }))}>{PATTERN_NAME[p]}</Chip>)}
        </div>
        <WaterPart {...part} />
      </section>

      <NamePart {...part} />
      <section className="col gap8" aria-labelledby="sea-h">
        <div>
          <h2 id="sea-h" className="title-m">Seasons</h2>
          {draft.seasons.length === 0 && <p className="body-s muted">None selected means any season.</p>}
        </div>
        <SeasonsPart {...part} />
      </section>
    </div>
  );
}
