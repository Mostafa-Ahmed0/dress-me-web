// Plan my week: an outfit for each of the next seven days, from the forecast and the occasion of each weekday.
import { useCallback, useEffect, useRef, useState } from 'react';
import { CONDITION_NAME, FORMALITIES, FORMALITY_NAME, geoLabel, isComplete, makeOutfit, outfitKey, wearable, type ClothingItem, type Formality, type Outfit, type WeatherSnapshot } from '../../engine/model';
import { OfflineError, fetchTripForecast } from '../../data/weather';
import { engine } from '../../worker/client';
import { Icon, InfoCard, Loading, OutfitCard, PickOutfit, Skeleton, TopBar } from '../components';
import { stillNeeded, temperature, titleOf } from '../format';
import { useAccount } from '../../sync/account';
import { thumbs } from '../rank';
import { back, go, toast, updateProfile, useAsync, type AppData } from '../store';
import { WEEK_DAYS, chooseWeek, weatherTurned, wornOutfit, keptFor } from '../week';
import { loadTrip, outfitThere, tripNow } from '../../data/trip';
import { loadWeek, onlyMine, planDay, saveWeek, settleDay, turnDown, type StoredWeek } from '../../data/week';
import { addDays, localDay, parseDay, toggleWornToday, wornOn } from '../wear';
import { CitySheet } from './Today';

const POOL = 40;

interface Planned {
  /** The stored days it was made from. */
  from: string;
  date: string;
  weather: WeatherSnapshot;
  outfit: Outfit | null;
  occasion: Formality | null;
  weatherChanged: boolean;
  worn: boolean;
  /** Where one is that day, on a trip: its outfit is the one packed for it. */
  away: string | null;
}

/** Clothes in the wash are not there today or tomorrow; after that they are expected back. */
const availableOn = (date: string, today: string, items: ClothingItem[]) => (date <= addDays(today, 1) ? wearable(items) : items);

export function WeekScreen({ data }: { data: AppData }) {
  const { profile } = data;
  const today = localDay();
  const { user } = useAccount();
  const [week, setWeek] = useState<StoredWeek>(loadWeek);
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const run = useRef(0);
  const store = useCallback((fn: (w: StoredWeek) => StoredWeek) => {
    const next = fn(loadWeek()); // read fresh, so quick changes never undo each other
    saveWeek(next, localDay());
    setWeek(loadWeek());
  }, []);

  useEffect(() => setWeek(loadWeek()), [data.rev]); // a sync may have brought another device's choices

  const place = profile.location;
  const placeKey = place ? `${place.latitude},${place.longitude}` : null;
  const refresh = useCallback(async () => {
    if (!place || !placeKey) return;
    const id = ++run.current;
    setLoading(true);
    setNote(null);
    try {
      const days = await fetchTripForecast(place, today, addDays(today, WEEK_DAYS - 1));
      if (id === run.current) store((w) => ({ ...w, forecast: { place: placeKey, days } }));
    } catch (e) {
      if (id === run.current) setNote(e instanceof OfflineError ? "You're offline. This is the last forecast." : "The weather service didn't answer. This is the last forecast.");
    } finally {
      if (id === run.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey, today, store]);
  useEffect(() => { void refresh(); }, [refresh]);

  const forecast = week.forecast && week.forecast.place === placeKey ? week.forecast.days.filter((d) => d.date >= today) : [];
  const trip = loadTrip(today);
  const key = data.loaded && forecast.length ? JSON.stringify([data.rev, week, trip]) : null;
  const [plan, retry] = useAsync<Planned[]>(key, async () => {
    const from = JSON.stringify(week.days);
    const days = await Promise.all(forecast.map(async ({ date, weather }) => {
      const there = outfitThere(trip, date, data.owned);
      if (there) {
        const worn = wornOutfit(data.wears, data.owned, date);
        const ctx = { profile, weather: there.weather, targetFormality: trip!.occasion };
        const fixed = worn ? makeOutfit(worn, await engine.scoreOutfit(makeOutfit(worn), ctx)) : there.outfit;
        return { date, weather: there.weather, occasion: trip!.occasion, candidates: [], fixed, worn: worn != null, skipped: [], away: trip!.place.name };
      }
      const occasion = week.occasions[parseDay(date).getDay()] ?? null;
      const ctx = { profile, weather, targetFormality: occasion };
      const clothes = availableOn(date, today, data.items);
      const worn = wornOutfit(data.wears, data.owned, date);
      const kept = worn ?? keptFor(week.days[date], clothes, data.items);
      const candidates = kept ? [] : (await engine.outfitsForWeather(clothes, ctx, POOL)).filter(isComplete); // the long part
      const fixed = kept ? makeOutfit(kept, await engine.scoreOutfit(makeOutfit(kept), ctx)) : null;
      return { date, weather, occasion, candidates, fixed, worn: worn != null, skipped: week.days[date]?.skipped ?? [], away: null };
    }));
    const chosen = chooseWeek(days, data);
    return days.map((d, i) => ({
      from, date: d.date, weather: d.weather, occasion: d.occasion, outfit: chosen[i],
      worn: d.worn, away: d.away,
      weatherChanged: d.fixed != null && !d.worn && !d.away && weatherTurned(week.days[d.date]?.fit, d.fixed.score.weatherFit),
    }));
  }, "Couldn't plan the week right now.");

  // A plan once shown stays, whatever the forecast or the wardrobe do later.
  useEffect(() => {
    if (plan.state !== 'ready' || plan.updating) return;
    const now = loadWeek();
    if (plan.value[0]?.from !== JSON.stringify(now.days)) return; // on its way out: a sync or a choice has changed the days since
    const fresh = plan.value.filter((d) => d.outfit && !d.worn && !d.away && !keptFor(now.days[d.date], availableOn(d.date, today, data.items), data.items));
    if (!fresh.length) return;
    store((w) => fresh.reduce((x, d) => settleDay(x, d.date, d.outfit!.items.map((i) => i.id), d.outfit!.score.weatherFit), w));
  }, [plan, data.items, today, store]);

  const another = (d: Planned) => {
    const was = week.days[d.date];
    store((w) => turnDown(w, d.date, outfitKey(d.outfit!)));
    if (was?.mine) toast('Your own choice was replaced.', { label: 'Undo', run: () => store((w) => ({ ...w, days: { ...w.days, [d.date]: was } })) });
  };
  const setOccasion = (d: Planned, f: Formality | null) => {
    const weekday = parseDay(d.date).getDay();
    store((w) => {
      const occasions = { ...w.occasions };
      if (f) occasions[weekday] = f;
      else delete occasions[weekday];
      const days = { ...w.days };
      if (!days[d.date]?.mine) delete days[d.date];
      return { ...w, occasions, days };
    });
  };
  const turned = plan.state === 'ready' && !plan.updating ? plan.value.filter((d) => d.weatherChanged && !week.days[d.date]?.mine).map((d) => d.date) : [];
  const againFor = (dates: string[]) => store((w) => ({ ...w, days: { ...w.days, ...Object.fromEntries(dates.map((d) => [d, { itemIds: [], skipped: w.days[d]?.skipped ?? [] }])) } }));
  const again = () => store((w) => ({ ...w, days: onlyMine(w.days) }));
  const choose = (date: string, itemIds: number[]) => {
    setChoosing(null);
    store((w) => planDay(w, date, itemIds));
  };
  const dayName = (d: string) => (d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : parseDay(d).toLocaleDateString(undefined, { weekday: 'long' }));
  const unit = profile.temperatureUnit;

  let body;
  if (!data.loaded) body = <Loading text="Loading wardrobe…" />;
  else if (data.items.length === 0)
    body = <InfoCard icon="wardrobe" title="Your wardrobe is empty" message="Add some clothes first; the plan uses your own wardrobe." actionLabel="Go to Wardrobe" onAction={() => go('wardrobe')} />;
  else if (!place)
    body = <InfoCard icon="place" title="Where will you be?" message="The plan needs the forecast for a town or city." actionLabel="Choose a place" onAction={() => setPicking(true)} />;
  else if (!forecast.length)
    body = loading ? <Loading text="Checking the forecast…" /> : <InfoCard icon="cloudOff" title="No forecast yet" message="Connect to the internet to plan your week." actionLabel="Try again" onAction={() => void refresh()} />;
  else if (plan.state === 'loading') body = <><Skeleton text="Planning your week…" /><Skeleton text="" /></>;
  else if (plan.state === 'error') body = <InfoCard icon="sparkle" title={plan.message} message="Your wardrobe is safe. Try again." actionLabel="Try again" onAction={retry} />;
  else if (plan.value.every((d) => !d.outfit))
    body = <InfoCard icon="sparkle" title="Not enough for a full outfit yet" message={stillNeeded(wearable(data.items)) ?? 'Add a few more clothes.'} actionLabel="Add clothes" onAction={() => go('add')} />;
  else
    body = (
      <>
        {plan.updating && <div className="progress" role="progressbar" aria-label="Updating the plan" />}
        {turned.length > 0 && (
          <InfoCard icon="refresh" title="The forecast has changed" message={`${turned.length === 1 ? '1 day' : `${turned.length} days`} may not suit the weather any more.${turned.length < plan.value.length ? ' The others stay as they are.' : ''}`}
            actionLabel={turned.length === 1 ? 'Plan that day again' : 'Plan those days again'} onAction={() => againFor(turned)} />
        )}
        {plan.value.map((d) => (
          <section key={d.date} className="col gap8" aria-label={dayName(d.date)} data-testid="week-day">
            <div className="row center-v gap8">
              <div className="grow">
                <h2 className="title-l">{dayName(d.date)}</h2>
                {week.names?.[d.date] && <p className="title-s">{week.names[d.date]}</p>}
                <p className="body-s muted">
                  {d.away ? `In ${d.away}, ` : ''}{temperature(d.weather.dailyMinC ?? d.weather.temperatureC, unit)}–{temperature(d.weather.dailyMaxC ?? d.weather.temperatureC, unit)}, {CONDITION_NAME[d.weather.condition].toLowerCase()}
                  {d.weather.precipitationProbability >= 30 ? `, ${d.weather.precipitationProbability}% chance of rain` : ''}
                </p>
              </div>
              {!d.away && <select className="select" aria-label={`Occasion on ${parseDay(d.date).toLocaleDateString(undefined, { weekday: 'long' })}s`} value={d.occasion ?? ''}
                onChange={(e) => setOccasion(d, (e.target.value || null) as Formality | null)}>
                <option value="">Any occasion</option>
                {FORMALITIES.map((f) => <option key={f} value={f}>{FORMALITY_NAME[f]}</option>)}
              </select>}
            </div>
            {!d.worn && !d.away && d.date <= addDays(today, 1) && d.outfit?.items.some((i) => i.away) && <p className="body-m">In the wash: {d.outfit.items.filter((i) => i.away).map(titleOf).join(', ')}</p>}
            {d.weatherChanged && <p className="body-m error-text">This may not suit the weather any more.</p>}
            {d.outfit ? (
              <OutfitCard outfit={d.outfit} maxCollapsed={1} rating={thumbs(d.outfit, data, d.occasion)}
                wornToday={d.date === today ? wornOn(data.wears, d.outfit.items.map((i) => i.id), today) != null : undefined} onToggleWorn={() => void toggleWornToday(d.outfit!, data.wears)}
                footer={d.worn ? undefined : d.away ? <button className="btn text small" onClick={() => go('trip')}><Icon name="luggage" size={18} /> See my trip</button> : <div className="pair">
                  <button className="btn text small" onClick={() => another(d)}><Icon name="refresh" size={18} /> Show another</button>
                  <button className="btn text small" onClick={() => setChoosing(d.date)}><Icon name="hanger" size={18} /> Choose myself</button>
                </div>} />
            ) : <p className="body-m muted">Nothing in your wardrobe makes a full outfit for this day.</p>}
          </section>
        ))}
        <button className="btn outlined" onClick={again}><Icon name="refresh" size={18} /> Plan the whole week again</button>
        <p className="body-s muted">{Object.values(week.days).some((d) => d.mine) ? 'What you chose yourself stays. ' : ''}{user ? 'Your own choices and the occasions are the same on all your devices.' : 'The plan and the occasions are kept on this device.'}</p>
      </>
    );
  return (
    <div className="screen">
      <TopBar title="My week" onBack={() => back('plan')} />
      <main className="content col gap16">
        {place && data.items.length > 0 && (
          <div className="row center-v gap8">
            <Icon name="place" size={18} />
            <span className="grow" title={geoLabel(place)}>{place.name}</span>
            {loading && <span className="spinner small" role="status" aria-label="Updating the forecast" />}
            <button className="btn text" onClick={() => setPicking(true)}>Change place</button>
          </div>
        )}
        {note && forecast.length > 0 && <p className="body-s error-text" role="status">{note}</p>}
        {body}
      </main>
      {choosing && (
        <PickOutfit items={availableOn(choosing, today, data.items)} saved={data.saved} least={2} onClose={() => setChoosing(null)} onPick={(ids) => choose(choosing, ids)}
          title={choosing === today ? 'What will you wear today?' : `What will you wear on ${parseDay(choosing).toLocaleDateString(undefined, { weekday: 'long' })}?`}
          action={(n) => (n < 2 ? 'Pick at least 2 pieces' : `Plan these ${n} pieces`)} />
      )}
      {picking && (
        <CitySheet canUseDevice={false} onUseDevice={() => setPicking(false)} onClose={() => setPicking(false)} offlineMessage="You're offline."
          onSelect={(g) => { setPicking(false); updateProfile((x) => ({ ...x, location: g })); }} />
      )}
    </div>
  );
}

/** The outfit planned for today, for the Today screen. */
export function PlannedToday({ data, weather }: { data: AppData; weather: WeatherSnapshot | null }) {
  const today = localDay();
  const week = loadWeek();
  const trip = tripNow(today); // what was packed for today then counts, not the week at home
  const planned = trip ? trip.days.find((d) => d.date === today) : week.days[today];
  const items = keptFor(planned && { skipped: [], ...planned }, wearable(data.items), data.items);
  const occasion = trip ? trip.occasion : week.occasions[parseDay(today).getDay()] ?? null;
  const [outfit] = useAsync<Outfit>(items ? JSON.stringify([data.rev, planned!.itemIds, occasion]) : null,
    async () => makeOutfit(items!, await engine.scoreOutfit(makeOutfit(items!), { profile: data.profile, weather, targetFormality: occasion })), '');
  if (!items || outfit.state !== 'ready') return null;
  const worn = wornOutfit(data.wears, data.owned, today);
  if (worn && outfitKey(makeOutfit(worn)) !== outfitKey(outfit.value)) return null; // it turned out otherwise
  const o = outfit.value;
  return (
    <OutfitCard outfit={o} title={(!trip && week.names?.[today]) || 'Planned for today'} maxCollapsed={1} rating={thumbs(o, data, occasion)}
      wornToday={wornOn(data.wears, o.items.map((i) => i.id), today) != null} onToggleWorn={() => void toggleWornToday(o, data.wears)}
      footer={<button className="btn text small" onClick={() => go(trip ? 'trip' : 'week')}>{trip ? 'See my trip' : 'See my week'}</button>} />
  );
}
