// Plan: everything that looks further than today. The week, a trip, the user's own outfits, and what was worn.
import { displayName, isComplete, makeOutfit, type Outfit } from '../../engine/model';
import { toggleSavedOutfit } from '../../data/db';
import { engine } from '../../worker/client';
import { EmptyState, Icon, Loading, OutfitCard, Photo, Skeleton, Tile, TopBar } from '../components';
import { orderedItems } from '../format';
import { go, toast, useAsync, type AppData } from '../store';
import { addDays, daysLogged, localDay, parseDay, toggleWornToday, wornOn } from '../wear';
import { WEEK_DAYS, loadWeek } from '../week';

export function PlanScreen({ data }: { data: AppData }) {
  const weather = data.weather.override ?? data.weather.fetched;
  const [saved] = useAsync<{ id: number; outfit: Outfit }[]>(
    data.loaded ? `${data.rev}|saved` : null,
    async () => {
      const byId = new Map(data.items.map((i) => [i.id, i]));
      const list = data.saved.map((s) => ({ id: s.id, items: s.itemIds.map((id) => byId.get(id)!).filter(Boolean) })).filter((x) => x.items.length > 0);
      const ctx = { profile: data.profile, weather, targetFormality: null };
      return Promise.all(list.map(async ({ id, items }) => ({
        id,
        outfit: makeOutfit(items, await engine.scoreOutfit(makeOutfit(items), ctx).catch(() => makeOutfit(items).score)),
      })));
    },
    "Couldn't load saved outfits.",
  );
  const today = localDay();
  const logged = daysLogged(data.wears, today);
  return (
    <div className="screen">
      <TopBar title="Plan" />
      <main className="content">
        {!data.loaded ? <Loading text="Loading…" /> : data.items.length === 0 ? (
          <EmptyState icon="plan" title="Plan ahead once you have clothes" message="Add a few pieces first. Then the app can plan your week, pack for a trip and keep the outfits you like."
            actionLabel="Add clothes" onAction={() => go('add')} />
        ) : (
          <>
            <MyWeek data={data} />
            <div className="tiles">
              <Tile icon="luggage" title="Plan a trip" text="A small bag for the forecast there" onClick={() => go('trip')} />
              <Tile icon="history" title="Wear history" text={logged ? `Logged on ${logged} of the last 7 days` : 'What you wear, and what you never do'} onClick={() => go('history')} />
            </div>
            <h2 className="section-gap">Saved outfits</h2>
            <button className="btn outlined" onClick={() => go('build')}><Icon name="plus" size={20} /> Put your own outfit together</button>
            {saved.state === 'loading' ? <Skeleton text="Loading saved outfits…" />
              : saved.state === 'error' ? <p className="error-text">{saved.message}</p>
                : saved.value.length === 0 ? <p className="muted">Nothing saved yet. Tap the bookmark on an outfit you like and it will wait for you here.</p>
                  : saved.value.map(({ id, outfit: o }) => (
                    <OutfitCard key={id} outfit={o} maxCollapsed={1} title={data.saved.find((s) => s.id === id)?.name ?? 'Saved outfit'} saved
                      onToggleSave={() => toggleSavedOutfit(o.items.map((i) => i.id)).catch(() => toast("Couldn't update saved outfits. Please try again."))}
                      wornToday={isComplete(o) ? wornOn(data.wears, o.items.map((i) => i.id), today) != null : undefined} onToggleWorn={() => void toggleWornToday(o, data.wears)}
                      footer={<button className="btn text small" onClick={() => go(`build/${id}`)}><Icon name="edit" size={16} /> Edit or name it</button>} />
                  ))}
          </>
        )}
      </main>
    </div>
  );
}

/** The next seven days at a glance, with the pieces already planned. */
function MyWeek({ data }: { data: AppData }) {
  const today = localDay();
  const { days } = loadWeek();
  const byId = new Map(data.items.map((i) => [i.id, i]));
  const week = Array.from({ length: WEEK_DAYS }, (_, n) => {
    const date = addDays(today, n);
    const items = (days[date]?.itemIds ?? []).map((id) => byId.get(id)).filter((i) => i != null);
    return { date, items: items.length ? orderedItems(makeOutfit(items)).slice(0, 2) : [] };
  });
  const planned = week.filter((d) => d.items.length).length;
  return (
    <section className="card" aria-labelledby="week-h">
      <div>
        <h2 id="week-h">My week</h2>
        <p className="muted">{planned ? `${planned} of ${WEEK_DAYS} days planned${data.profile.location ? ` for ${data.profile.location.name}` : ''}` : 'An outfit for each day, from the forecast and your occasions.'}</p>
      </div>
      <ul className="week-strip">
        {week.map((d) => (
          <li key={d.date}>
            <span className={'body-s ' + (d.date === today ? 'now' : 'muted')}>{parseDay(d.date).toLocaleDateString(undefined, { weekday: 'short' })}</span>
            {d.items.length ? d.items.map((i) => <Photo key={i.id} imageId={i.imageId} alt={displayName(i)} />) : <span className="photo" />}
          </li>
        ))}
      </ul>
      <button className={'btn full ' + (planned ? 'outlined' : 'filled')} onClick={() => go('week')}>{planned ? 'See my week' : 'Plan my week'}</button>
    </section>
  );
}
