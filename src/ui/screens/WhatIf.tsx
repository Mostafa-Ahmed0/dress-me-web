// "What if I bought this?": the number of good new outfits a piece would make with the user's own clothes,
// compared across colours.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { distance } from '../../engine/color';
import { CATEGORIES, CATEGORY, SLOTS, SLOT_NAME, categoriesForSlot, displayName, dominantColor, shortName, slotOf, type Category, type Slot } from '../../engine/model';
import { GOOD_FROM, compareWhatIf, type WhatIf } from '../../engine/whatif';
import { engine } from '../../worker/client';
import { Chip, EmptyState, ItemThumb, Loading, Swatch, TopBar } from '../components';
import { cssColor, onColor } from '../format';
import { WEARABLE, knownName } from '../profileColors';
import { back, go, type AppData } from '../store';

const PIECE_SLOTS = SLOTS.filter((s) => s !== 'ACCESSORY');
const COLOURS = ['white', 'ivory', 'beige', 'camel', 'light grey', 'charcoal', 'black', 'navy', 'sky blue', 'denim', 'olive', 'forest green', 'chocolate', 'burgundy', 'blush pink', 'red', 'mustard'];
/** Colours closer than this look like the same piece. */
const SAME_COLOUR = 0.08;

export function WhatIfScreen({ data, category, hex }: { data: AppData; category?: string; hex?: string }) {
  const kind = CATEGORIES.find((c) => c === category && slotOf(c) !== 'ACCESSORY') ?? 'BLAZER';
  const asked = /^[0-9a-f]{6}$/i.test(hex ?? '') ? (0xff000000 | parseInt(hex!, 16)) >>> 0 : null;
  const [slot, setSlot] = useState<Slot>(slotOf(kind));
  const [results, setResults] = useState<Map<number, WhatIf>>(new Map());
  const [failed, setFailed] = useState(false);
  const latest = useRef(data);
  latest.current = data;
  useEffect(() => setSlot(slotOf(kind)), [kind]);
  // The chosen slot is in full view, in the middle where the row allows it.
  const slots = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = slots.current, chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && chip) row.scrollLeft += chip.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - chip.offsetWidth) / 2;
  }, [slot]);

  const palette = WEARABLE.filter((c) => COLOURS.includes(c.name)).map((c) => c.argb >>> 0);
  // A suggested colour that is not on the list comes first.
  const colours = asked != null && !palette.some((c) => c === asked) ? [asked, ...palette.filter((c) => distance(c, asked) >= SAME_COLOUR)] : palette;
  const colour = asked ?? palette.find((c) => knownName(c) === 'navy')!;
  const key = colours.join();

  useEffect(() => {
    if (!data.loaded) return;
    let live = true;
    setResults(new Map());
    setFailed(false);
    void (async () => {
      const { items, profile } = latest.current;
      // The chosen colour first; one at a time, so that leaving the screen stops the work.
      for (const c of [colour, ...colours.filter((x) => x !== colour)]) {
        try {
          const r = await engine.whatIf(items, profile, kind, c);
          if (!live) return;
          setResults((m) => new Map(m).set(c, r));
        } catch {
          if (live) setFailed(true);
          return;
        }
      }
    })();
    return () => { live = false; };
    // The chosen colour only decides what is counted first.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.loaded, data.rev, kind, key]);

  const pick = (c: Category, argb = colour) => {
    // Trying things out should not fill the Back history.
    history.replaceState(null, '', `#/whatif/${c}/${cssColor(argb).slice(1)}`);
    dispatchEvent(new HashChangeEvent('hashchange'));
  };
  const name = (argb: number) => knownName(argb) ?? nameOf(argb);
  const now = results.get(colour);
  // Counted ones first, best on top; the rest keep their place until they are done.
  const done = colours.every((c) => results.has(c));
  const listed = done ? [...colours].sort((a, b) => compareWhatIf(results.get(a)!, results.get(b)!)) : colours;
  // Bars compare the outfits' worth: how many, and how far above "good" they are.
  const worth = (r: WhatIf | undefined) => (r ? r.added * (r.average - GOOD_FROM + 5) : 0);
  const most = Math.max(1, ...[...results.values()].map(worth));
  const owned = data.items.find((i) => i.category === kind && dominantColor(i) != null && distance(dominantColor(i)!, colour) < SAME_COLOUR);
  const partners = (now?.goesWith ?? []).map((id) => data.items.find((i) => i.id === id)).filter((i) => i != null);

  if (data.loaded && data.items.length === 0)
    return (
      <div className="screen">
        <TopBar title="What if I bought…" onBack={() => back('suggestions')} />
        <main className="content"><EmptyState icon="wardrobe" title="Add a few items first" message="The count uses your own clothes." actionLabel="Add clothes" onAction={() => go('add')} /></main>
      </div>
    );
  return (
    <div className="screen">
      <TopBar title="What if I bought…" onBack={() => back('suggestions')} />
      <main className="content col gap16">
        <div className="col gap8">
          <div ref={slots} className="chips-row scroll-x" role="group" aria-label="Slot">
            {PIECE_SLOTS.map((s) => <Chip key={s} selected={s === slot} onClick={() => setSlot(s)}>{SLOT_NAME[s]}</Chip>)}
          </div>
          <div className="row wrap gap8" role="group" aria-label="Kind">
            {categoriesForSlot(slot).map((c) => <Chip key={c} selected={c === kind} onClick={() => pick(c)}>{CATEGORY[c].displayName}</Chip>)}
          </div>
        </div>

        <section className="whatif-panel" style={{ background: cssColor(colour), color: onColor(colour) }} aria-live="polite" data-testid="whatif">
          <p className="title-m">{name(colour)} {shortName(kind)}</p>
          {failed ? <p className="body-l">Couldn't count the outfits. Please try again.</p> : !now ? <p className="body-l">Counting outfits…</p> : (
            <>
              {now.atLeast && now.added > 0 && <p className="body-l">At least</p>}
              <p className="whatif-num">+{now.added}</p>
              <p className="body-l">{now.added === 1 ? 'good new outfit' : 'good new outfits'} with your clothes{now.added > 0 ? `, scoring ${Math.round(now.average)} on average` : ''}</p>
            </>
          )}
        </section>
        {owned && <p className="body-m">You already have something like this: {displayName(owned)}.</p>}
        {now && now.added === 0 && <p className="body-m muted">Nothing you own makes a good outfit with it yet. An outfit needs a top and a bottom (or a dress) plus shoes.</p>}

        {partners.length > 0 && (
          <section className="col gap8" aria-labelledby="with-h">
            <h2 id="with-h" className="title-l">Goes best with</h2>
            <div className="garments">{partners.map((i) => <ItemThumb key={i.id} item={i} />)}</div>
          </section>
        )}

        <section className="col gap8" aria-labelledby="col-h">
          <h2 id="col-h" className="title-l">Compare colours</h2>
          <p className="body-s muted">Outfits that score 80 or more on a cold, cool, mild or hot day, with at most one layer. ø is their average score.</p>
          <ul className="col">
            {listed.map((c) => {
              const r = results.get(c);
              return (
                <li key={c}>
                  <button className={'whatif-row' + (c === colour ? ' on' : '')} aria-pressed={c === colour} onClick={() => pick(kind, c)}>
                    <Swatch argb={c} size={28} />
                    <span className="body-m whatif-name">{name(c)}</span>{' '}
                    <span className="bar grow" aria-hidden="true"><span style={{ width: `${r ? (100 * worth(r)) / most : 0}%` }} /></span>
                    <span className="label-l whatif-count">{r ? `+${r.added}` : '…'}{r && r.added > 0 && <span className="label-s muted"> ø {Math.round(r.average)}</span>}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        {!data.loaded && <Loading text="Loading wardrobe…" />}
      </main>
    </div>
  );
}
