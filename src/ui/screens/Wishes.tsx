// The wish list: pieces the user would like to have. They are kept apart from the wardrobe, so they change no number and
// are never suggested to wear. Each says how many good new outfits it would make with the clothes already owned.
import { useEffect, useRef, useState } from 'react';
import { dominantColor, itemSlot, kindOf, type ClothingItem } from '../../engine/model';
import { compareWhatIf, type WhatIf } from '../../engine/whatif';
import { engine } from '../../worker/client';
import { EmptyState, Icon, Loading, Photo, TopBar } from '../components';
import { titleOf } from '../format';
import { alike, alikeText } from '../like';
import { back, go, type AppData } from '../store';
import { showMoney } from '../worth';

/** What each would add to the wardrobe, counted one after the other. Accessories are left out: they make no new outfit. */
export function useWorth(items: ClothingItem[], data: AppData): Map<number, WhatIf> {
  const [found, setFound] = useState<Map<number, WhatIf>>(new Map());
  const latest = useRef({ items, data });
  latest.current = { items, data };
  const key = items.map((i) => `${i.id}:${i.category}:${dominantColor(i)}`).join();
  useEffect(() => {
    let live = true;
    void (async () => {
      const { items, data } = latest.current;
      for (const i of items) {
        const colour = dominantColor(i);
        if (colour == null || itemSlot(i) === 'ACCESSORY' || !data.items.length) continue;
        const r = await engine.whatIf(data.items, data.profile, kindOf(i), colour).catch(() => null);
        if (!live) return;
        if (r) setFound((m) => new Map(m).set(i.id, r));
      }
    })();
    return () => { live = false; };
  }, [key, data.rev]);
  return found;
}
export const worthText = (w: WhatIf) =>
  w.added === 0 ? 'No good new outfit with your clothes yet' : `${w.atLeast ? 'At least ' : ''}${w.added} good new ${w.added === 1 ? 'outfit' : 'outfits'} with your clothes`;

/** The same, short enough for one line of a card. */
export const addsText = (w: WhatIf) => (w.added === 0 ? 'No good new outfit yet' : `Adds ${w.atLeast ? 'at least ' : ''}${w.added} good ${w.added === 1 ? 'outfit' : 'outfits'}`);

export function WishesScreen({ data }: { data: AppData }) {
  const worth = useWorth(data.wanted, data);
  const counted = data.wanted.every((i) => worth.has(i.id) || itemSlot(i) === 'ACCESSORY' || dominantColor(i) == null);
  const none: WhatIf = { added: 0, atLeast: false, average: 0, goesWith: [] };
  // Once all are counted, the most useful first.
  const listed = counted ? [...data.wanted].sort((a, b) => compareWhatIf(worth.get(a.id) ?? none, worth.get(b.id) ?? none)) : data.wanted;
  const total = data.wanted.reduce((sum, i) => sum + (i.price ?? 0), 0);
  return (
    <div className="screen">
      <TopBar title="Wish list" onBack={() => back('suggestions')}
        actions={data.wanted.length > 0 && <button className="icon-btn" aria-label="Add a wish" onClick={() => go('add/wish')}><Icon name="plus" /></button>} />
      <main className="content col gap16">
        {!data.loaded ? <Loading text="Loading…" /> : !data.wanted.length ? (
          <EmptyState icon="bookmarkOutline" title="Nothing on your wish list" message="Add a piece you would like to buy. You see what it goes with and how many new outfits it makes, before you pay for it."
            actionLabel="Add a wish" onAction={() => go('add/wish')} />
        ) : (
          <>
            <p className="muted">{data.wanted.length === 1 ? '1 piece' : `${data.wanted.length} pieces`}{total > 0 ? `, ${showMoney(total)} together` : ''}. They don't count as your clothes until you have bought them.</p>
            <ul className="col gap4">
              {listed.map((i) => {
                const w = worth.get(i.id);
                return (
                  <li key={i.id}>
                    <button className="row gap12 center-v list-row" onClick={() => go(`item/${i.id}`)}>
                      <Photo imageId={i.imageId} alt="" className="mini-thumb" />
                      <span className="grow col">
                        <span className="title-s">{titleOf(i)}</span>{' '}
                        <span className="body-s muted">{[alikeText(alike(i, data.owned).length), w && worthText(w)].filter(Boolean).join('. ')}</span>
                      </span>{' '}
                      {i.price ? <span className="label-l muted">{showMoney(i.price)}</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}
