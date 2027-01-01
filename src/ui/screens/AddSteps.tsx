import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CATEGORY, PATTERNS, PATTERN_NAME, SLOTS, SLOT_NAME, type Category, type Slot } from '../../engine/model';
import { Draft, type ItemDraft } from '../draft';
import { Icon } from '../components';
import { kindsIn } from '../format';
import { guessOf, looksText, type Look, type Looks } from '../looks';
import { ColoursPart, FormalityPart, GarmentPhoto, NamePart, SeasonsPart, WarmthPart, WaterPart, type FormProps } from './ReviewForm';

export const STEPS = 7;
const EXAMPLES: Record<Slot, string> = {
  TOP: 'T-shirt, pullover', BOTTOM: 'Jeans, skirt', ONE_PIECE: 'All in one', MID_LAYER: 'Pullover, blazer', OUTERWEAR: 'Coat, jacket', SHOES: 'Sneakers, boots', ACCESSORY: 'Bag, hat, scarf',
};
const WHICH: Record<Slot, string> = {
  TOP: 'top', BOTTOM: 'bottoms', ONE_PIECE: 'one-piece', MID_LAYER: 'mid layer', OUTERWEAR: 'outerwear', SHOES: 'shoes', ACCESSORY: 'accessory',
};

/** Where one is among the questions about a new piece, which begin at the [first]. */
export function useSteps(draft: ItemDraft, first = 1) {
  const [step, setStep] = useState(first);
  const [slot, setSlot] = useState<Slot | null>(draft.category ? CATEGORY[draft.category].slot : null);
  const known = !!draft.category && slot != null && kindsIn(slot).includes(draft.category);
  return {
    step, slot, first,
    next: () => setStep((s) => Math.min(STEPS, s + 1)),
    previous: () => setStep((s) => Math.max(1, s - 1)),
    choose: (s: Slot) => (setSlot(s), setStep(2)),
    /** The app's guess was right: on to the first question that it does not answer. */
    accept: (l: Looks) => (setSlot(l.slot), setStep(l.kind ? 3 : 2)),
    /** The question on the screen has its answer. */
    canGoOn: step < STEPS && (step === 1 ? slot != null : known),
    /** From here on everything has an answer already, and one may stop. */
    canStop: step > 2 && known,
  };
}

const Choice = ({ on, onClick, children, hint }: { on: boolean; onClick: () => void; children: ReactNode; hint?: string }) => (
  <button type="button" className={'choice' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick}>
    <span>{children}</span>
    {hint && <span className="choice-hint" aria-hidden="true">{hint}</span>}
  </button>
);

export const whichKind = (slot: Slot | null) => `Which kind of ${slot ? WHICH[slot] : 'garment'}?`;
export const SlotChoices = ({ chosen, onChoose }: { chosen: Slot | null; onChoose: (s: Slot) => void }) => (
  <div className="choices">{SLOTS.map((s) => <Choice key={s} on={s === chosen} hint={EXAMPLES[s]} onClick={() => onChoose(s)}>{SLOT_NAME[s]}</Choice>)}</div>
);
export const KindChoices = ({ slot, chosen, onChoose }: { slot: Slot; chosen: Category | null; onChoose: (c: Category) => void }) => (
  <div className="choices">{kindsIn(slot).map((c) => <Choice key={c} on={c === chosen} onClick={() => onChoose(c)}>{CATEGORY[c].displayName}</Choice>)}</div>
);

/** One question about a new piece on each screen. A tap on an answer goes on by itself where there is only one to give. [looks]: the app's guess; undefined while it looks. */
export function AddSteps({ at, photoUrl, draft, onChange, colorsLoading, colorsFailed, onPickAt, looks: seen, onSplit }: FormProps & { at: ReturnType<typeof useSteps>; looks: Look | undefined; /** Makes an item of each piece on the photo. */ onSplit?: () => void }) {
  const looks = seen === undefined ? undefined : guessOf(seen);
  const [picking, setPicking] = useState(false);
  const { step, slot } = at;
  const heading = useRef<HTMLHeadingElement>(null);
  const before = useRef(step);
  const back = step < before.current;
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    setPicking(false);
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true }); // a screen reader says the new question
  }, [step]);
  const part = { draft, onChange };

  const [question, hint, answers]: [string, string | null, ReactNode] = [
    ['What is it?', null, <>
      {slot == null && ( // as high while it looks and when it has no guess, so that the answers below do not move
        <div className="guess" role="status">
          {seen === 'several' && onSplit ? <button type="button" className="btn tonal wide" onClick={onSplit}><Icon name="sparkle" size={18} /> Several pieces? Make an item of each</button>
            : looks ? <button type="button" className="btn tonal wide" onClick={() => (looks.kind && onChange((d) => Draft.withCategory(d, looks.kind!)), at.accept(looks))}><Icon name="sparkle" size={18} /> {looksText(looks)}</button>
            : <span className="row center-v gap8 body-s muted">{looks === undefined ? <><span className="spinner small" aria-hidden="true" /> Looking at the photo…</> : 'Choose the one that fits best.'}</span>}
        </div>
      )}
      <SlotChoices chosen={slot} onChoose={at.choose} />
    </>],
    [whichKind(slot), null, slot && <KindChoices slot={slot} chosen={draft.category} onChoose={(c) => (onChange((d) => Draft.withCategory(d, c)), at.next())} />],
    ['Are these the colours?', 'Main colour first. Tap a colour to change it.',
      <ColoursPart {...part} loading={colorsLoading} failed={colorsFailed} picking={picking} setPicking={setPicking} />],
    ['Does it have a pattern?', null,
      <div className="choices">
        {PATTERNS.map((p) => <Choice key={p} on={draft.pattern === p} onClick={() => (onChange((d) => ({ ...d, pattern: p })), at.next())}>{PATTERN_NAME[p]}</Choice>)}
      </div>],
    ['How warm is it?', null, <><WarmthPart {...part} /><WaterPart {...part} /></>],
    ['When do you wear it?', 'Choose none for any season.', <SeasonsPart {...part} />],
    ['How dressy is it?', null, <><FormalityPart {...part} /><NamePart {...part} /></>],
  ][step - 1] as [string, string | null, ReactNode];

  return (
    <div className="add-steps">
      <div className="steps-bar" role="progressbar" aria-label={`Step ${step} of ${STEPS}`} aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={step}>
        {Array.from({ length: STEPS }, (_, i) => <span key={i} className={i < step ? 'on' : ''} />)}
      </div>
      <GarmentPhoto url={photoUrl} picking={picking} onPick={(x, y) => (setPicking(false), onPickAt(x, y))} />
      <div key={step} className={'question' + (back ? ' back' : '')}>
        <div>
          <h2 ref={heading} tabIndex={-1} className="headline-s">{question}</h2>
          {hint && <p className="body-s muted">{hint}</p>}
        </div>
        {answers}
      </div>
    </div>
  );
}

/** [stop] ends the questions; whatever was not asked yet keeps the answer the app gave. */
export function StepsFooter({ at, stop, onStop, busy = false }: { at: ReturnType<typeof useSteps>; stop: string; onStop: () => void; busy?: boolean }) {
  if (!at.canGoOn && !at.canStop) return null;
  return (
    <footer className="bottom-bar">
      <div className="row gap8">
        {at.canStop && (
          <button className={'btn grow ' + (at.canGoOn ? 'tonal' : 'filled')} onClick={onStop} disabled={busy}>
            {busy && <span className="spinner small" aria-label="Saving" />} {stop}
          </button>
        )}
        {at.canGoOn && <button className="btn filled grow" onClick={at.next} disabled={busy}>Next</button>}
      </div>
    </footer>
  );
}
