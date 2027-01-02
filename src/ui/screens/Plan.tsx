// Plan: everything that looks further than today. The week, a trip, the user's own outfits, and what was worn.
import { useState } from 'react';
import { isComplete, makeOutfit, type ClothingItem, type Outfit } from '../../engine/model';
import { saveOutfit, toggleSavedOutfit } from '../../data/db';
import { loadTrip, outfitThere, restoreTrip } from '../../data/trip';
import { laterDays, loadWeek } from '../../data/week';
import { engine } from '../../worker/client';
import { EmptyState, Icon, Loading, Look, OutfitCard, Photo, Sheet, Tile, TopBar } from '../components';
import { orderedItems, titleOf } from '../format';
import { outfitName } from '../lay';
import { go, toast, useAsync, type AppData } from '../store';
import { addDays, daysLogged, localDay, parseDay, toggleWornToday, wornOn } from '../wear';
import { WEEK_DAYS, atAGlance, onDay, wornOutfit } from '../week';

export function PlanScreen({ data }: { data: AppData }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const byId = new Map(data.owned.map((i) => [i.id, i]));
  const saved = data.saved.map((s) => ({ id: s.id, name: s.name, items: s.itemIds.map((id) => byId.get(id)).filter((i) => i != null) })).filter((x) => x.items.length > 0);
  const open = saved.find((s) => s.id === openId);
  const today = localDay();
  const trip = loadTrip(today);
  const toPack = trip ? restoreTrip(trip, data.owned).packing.filter((p) => !trip.packed.includes(p.item.id)).length : 0;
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
              {trip ? <Tile icon="luggage" title={`Trip to ${trip.place.name}`} text={trip.days[0].date < today ? 'What to wear there' : toPack ? `${parseDay(trip.days[0].date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${toPack} still to pack` : 'Everything is packed'} onClick={() => go('trip')} />
                : <Tile icon="luggage" title="Plan a trip" text="A small bag for the forecast there" onClick={() => go('trip')} />}
              <Tile icon="history" title="Wear history" text={logged ? `Logged on ${logged} of the last 7 days` : 'What you wear, and what you never do'} onClick={() => go('history')} />
            </div>
            <Later data={data} />
            <h2 className="section-gap">Saved outfits</h2>
            <button className="btn outlined" onClick={() => go('build')}><Icon name="plus" size={20} /> Put your own outfit together</button>
            {saved.length === 0 ? <p className="muted">Nothing saved yet. Tap the bookmark on an outfit you like and it will wait for you here.</p> : (
              <ul className="saved-grid">
                {saved.map(({ id, name, items }) => {
                  const shown = orderedItems(makeOutfit(items));
                  return (
                    <li key={id}>
                      <button aria-haspopup="dialog" aria-label={name ?? outfitName(shown)} onClick={() => setOpenId(id)}>
                        <Look items={shown} plain />
                        <span className="body-m">{name ?? outfitName(shown)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </main>
      {open && <SavedOutfit key={open.id} data={data} id={open.id} name={open.name} items={open.items} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function SavedOutfit({ data, id, name, items, onClose }: { data: AppData; id: number; name: string | null; items: ClothingItem[]; onClose: () => void }) {
  const weather = data.weather.override ?? data.weather.fetched;
  const [scored] = useAsync<Outfit>(`${data.rev}|${id}`, async () =>
    makeOutfit(items, await engine.scoreOutfit(makeOutfit(items), { profile: data.profile, weather, targetFormality: null }).catch(() => makeOutfit(items).score)), '');
  const o = scored.state === 'ready' ? scored.value : makeOutfit(items);
  const ids = o.items.map((i) => i.id);
  const remove = async () => {
    try {
      await toggleSavedOutfit(ids);
      toast('Removed from saved outfits.', { label: 'Undo', run: () => void saveOutfit(ids, name ?? '').catch(() => toast("Couldn't undo that.")) });
    } catch {
      toast("Couldn't update saved outfits. Please try again.");
    }
  };
  return (
    <Sheet title="Saved outfit" onClose={onClose}>
      <OutfitCard outfit={o} title={name ?? outfitName(orderedItems(o))} saved
        onToggleSave={() => void remove()}
        wornToday={isComplete(o) ? wornOn(data.wears, ids, localDay()) != null : undefined} onToggleWorn={() => void toggleWornToday(o, data.wears)}
        footer={<button className="btn text small" onClick={() => go(`build/${id}`)}><Icon name="edit" size={16} /> Edit or name it</button>} />
    </Sheet>
  );
}

/** Days further ahead or with a name that have an outfit already, and the way to plan one. */
function Later({ data }: { data: AppData }) {
  const days = laterDays(loadWeek(), localDay());
  return (
    <section className="col" aria-label="Further ahead">
      {days.map((d) => {
        const items = d.itemIds.map((id) => data.items.find((i) => i.id === id)).filter((i) => i != null);
        const when = parseDay(d.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
        return (
          <button key={d.date} className="row gap12 center-v list-row" onClick={() => go(`day/${d.date}`)}>
            <span className="col grow">
              <span className="title-s">{d.name ?? when}</span>
              <span className="body-s muted">{items.length < d.itemIds.length ? 'A piece is gone. Choose again.' : d.name ? when : outfitName(orderedItems(makeOutfit(items)))}</span>
            </span>
            <span className="row gap4" aria-hidden="true">{atAGlance(items).map((i) => <Photo key={i.id} imageId={i.imageId} alt="" className="mini-thumb" />)}</span>
            <Icon name="next" size={20} />
          </button>
        );
      })}
      <button className="row gap12 center-v list-row" onClick={() => go('day')}>
        <Icon name="plan" />
        <span className="col grow">
          <span className="title-s">Plan a day further ahead</span>
          <span className="body-s muted">A wedding, an interview, a party</span>
        </span>
        <Icon name="next" size={20} />
      </button>
    </section>
  );
}

/** The next seven days at a glance, with the pieces already planned. */
function MyWeek({ data }: { data: AppData }) {
  const today = localDay();
  const { days } = loadWeek();
  const trip = loadTrip(today);
  const week = Array.from({ length: WEEK_DAYS }, (_, n) => {
    const date = addDays(today, n);
    return { date, items: atAGlance(wornOutfit(data.wears, data.owned, date) ?? outfitThere(trip, date, data.owned)?.outfit?.items ?? onDay(date, days, data.wears, data.items, data.owned)) };
  });
  const planned = week.filter((d) => d.items.length).length;
  return (
    <section className="card" aria-labelledby="week-h">
      <div>
        <h2 id="week-h">My week</h2>
        <p className="muted">{planned ? `${planned} of ${WEEK_DAYS} days planned${data.profile.location && !week.some((d) => outfitThere(trip, d.date, data.owned)) ? ` for ${data.profile.location.name}` : ''}` : 'An outfit for each day, from the forecast and your occasions.'}</p>
      </div>
      <ul className="week-strip">
        {week.map((d) => (
          <li key={d.date}>
            <span className={'body-s ' + (d.date === today ? 'now' : 'muted')}>{parseDay(d.date).toLocaleDateString(undefined, { weekday: 'short' })}</span>
            {d.items.length ? d.items.map((i) => <Photo key={i.id} imageId={i.imageId} alt={titleOf(i)} />) : <span className="photo" />}
          </li>
        ))}
      </ul>
      <button className={'btn full ' + (planned ? 'outlined' : 'filled')} onClick={() => go('week')}>{planned ? 'See my week' : 'Plan my week'}</button>
    </section>
  );
}
