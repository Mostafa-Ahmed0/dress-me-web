// An outfit for a day further ahead than the forecast, such as a wedding: what it is for, and what to wear.
import { useState } from 'react';
import { FORMALITIES, FORMALITY_NAME, isComplete, makeOutfit, wearable, type Formality, type Outfit } from '../../engine/model';
import { MAX_DAY_NAME, firstFree, loadWeek, planDay, saveWeek, takenBy, unplanDay } from '../../data/week';
import { engine } from '../../worker/client';
import { Icon, InfoCard, Loading, OutfitCard, PickOutfit, Segmented, Skeleton, TopBar } from '../components';
import { stillNeeded } from '../format';
import { pool, rank } from '../rank';
import { back, go, toast, useAsync, useUnsavedWork, type AppData } from '../store';
import { addDays, localDay, parseDay } from '../wear';

const YEAR = 365;
const SHOWN = 6;
export const longDay = (date: string) => parseDay(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

/** [given]: a day that is planned already, to change it. */
export function DayScreen({ data, given }: { data: AppData; given?: string }) {
  const today = localDay();
  const [first, last] = [addDays(today, 1), addDays(today, YEAR)];
  // As it was when this opened: it may be moved, removed or taken back on another device while this is still on the screen.
  const [[was, planIds, wasCalled]] = useState((): [string | null, number[], string] => {
    const w = loadWeek(), d = given && given >= today ? w.days[given] : undefined;
    return d?.mine ? [given!, d.itemIds, w.names?.[given!] ?? ''] : [null, [], ''];
  });
  const [date, setDate] = useState(() => was ?? firstFree(loadWeek(), addDays(today, 14)));
  const [name, setName] = useState(wasCalled);
  const [occasion, setOccasion] = useState<Formality | null>(null);
  const [choosing, setChoosing] = useState(false);
  const items = data.items;
  const now = planIds.map((id) => items.find((i) => i.id === id)).filter((i) => i != null);
  const ctx = { profile: data.profile, weather: null, targetFormality: occasion };
  const [planned] = useAsync<Outfit>(now.length ? JSON.stringify([data.rev, was]) : null, async () => makeOutfit(now, await engine.scoreOutfit(makeOutfit(now), ctx)), '');
  // What was worn lately does not matter by then, but the time of year does.
  const [ideas, retry] = useAsync<Outfit[]>(data.loaded && items.length ? JSON.stringify([data.rev, date.slice(0, 7), occasion]) : null, async () => {
    const then = { ...data, wears: [] };
    return rank(await pool(then, items, (from, n) => engine.outfitsForWeather(from, ctx, n), null), then, occasion, null, parseDay(date)).filter(isComplete).slice(0, SHOWN);
  }, "Couldn't look for outfits right now.");

  const keep = (itemIds: number[] | null) => {
    let w = loadWeek();
    const ids = itemIds ?? planIds;
    if (!ids.length) return;
    if (was && was !== date) w = unplanDay(w, was);
    saveWeek(planDay(w, date, ids, name), today);
    back('plan'); // where it is listed
  };
  const remove = () => {
    saveWeek(unplanDay(loadWeek(), was!), today);
    const undo = () => saveWeek(planDay(loadWeek(), was!, planIds, wasCalled), today);
    addEventListener('hashchange', () => toast('Removed from your plan.', { label: 'Undo', run: undo }), { once: true }); // a message belongs to the screen it is raised on
    back('plan');
  };
  const changed = was != null && (was !== date || name.trim() !== wasCalled);
  useUnsavedWork(changed || (was == null && name.trim() !== ''), undefined, true);
  const taken = date === was ? null : takenBy(loadWeek(), date);

  return (
    <div className="screen">
      <TopBar title={was ? 'Planned day' : 'Plan a day'} onBack={() => back('plan')} />
      <main className="content col gap16">
        {!data.loaded ? <Loading text="Loading wardrobe…" /> : items.length === 0 ? (
          <InfoCard icon="wardrobe" title="Your wardrobe is empty" message="Add some clothes first; the plan uses your own wardrobe." actionLabel="Go to Wardrobe" onAction={() => go('wardrobe')} />
        ) : (
          <>
            <section className="card col gap12" aria-label="The day">
              <label className="field">
                <span className="label-l">Which day?</span>
                <input type="date" value={date} min={first} max={last} onChange={(e) => e.target.value >= first && e.target.value <= last && setDate(e.target.value)} />
              </label>
              <p className="body-s" role="status" hidden={taken == null}>{taken != null && `Already planned${taken && `: ${taken}`}. An outfit chosen here replaces it.`}</p>
              <label className="field">
                <span className="label-l">What is it for? (optional)</span>
                <input type="text" value={name} maxLength={MAX_DAY_NAME} placeholder="e.g. Anna's wedding" autoCapitalize="sentences" enterKeyHint="done" onChange={(e) => setName(e.target.value)} />
              </label>
              {changed && <button className="btn filled" onClick={() => keep(null)}>Save changes</button>}
            </section>
            {planned.state === 'ready' && (
              <section className="col gap8" aria-labelledby="planned-h">
                <h2 id="planned-h" className="title-l">You will wear</h2>
                <OutfitCard outfit={planned.value} maxCollapsed={1} footer={<button className="btn text small" onClick={remove}><Icon name="trash" size={18} /> Remove from my plan</button>} />
              </section>
            )}
            <section className="col gap12" aria-labelledby="ideas-h">
              <div>
                <h2 id="ideas-h" className="title-l">{was ? 'Or rather' : 'What will you wear?'}</h2>
                <p className="body-s muted">These go by the time of year. The forecast follows a week before, in My week.</p>
              </div>
              <Segmented<Formality | 'ANY'> label="How dressy" options={[['ANY', 'Any'], ...FORMALITIES.map((f): [Formality, string] => [f, FORMALITY_NAME[f]])]} value={occasion ?? 'ANY'} onChange={(f) => setOccasion(f === 'ANY' ? null : f)} />
              <button className="btn outlined" onClick={() => setChoosing(true)}><Icon name="hanger" size={18} /> Choose myself</button>
              {ideas.state === 'loading' ? <Skeleton text="Looking for outfits…" />
                : ideas.state === 'error' ? <InfoCard icon="sparkle" title={ideas.message} message="Your wardrobe is safe. Try again." actionLabel="Try again" onAction={retry} />
                : ideas.value.length === 0 ? <p className="body-m muted">{stillNeeded(wearable(items)) ?? 'Nothing in your wardrobe makes a full outfit for this.'}</p>
                : ideas.value.map((o) => (
                  <OutfitCard key={o.items.map((i) => i.id).join()} outfit={o} maxCollapsed={1}
                    footer={<button className="btn tonal wide" onClick={() => keep(o.items.map((i) => i.id))}>Wear this on that day</button>} />
                ))}
            </section>
          </>
        )}
      </main>
      {choosing && (
        <PickOutfit items={items} saved={data.saved} least={2} onClose={() => setChoosing(false)} onPick={(ids) => keep(ids)} title={`What will you wear on ${longDay(date)}?`}
          action={(n) => (n < 2 ? 'Pick at least 2 pieces' : `Plan these ${n} pieces`)} />
      )}
    </div>
  );
}
