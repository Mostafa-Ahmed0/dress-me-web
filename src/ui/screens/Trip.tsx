// Trip packing planner: destination + dates -> daily forecast -> one outfit per day and a small
// packing list (engine/trip.ts). It is kept until the trip is over (data/trip.ts); the forecast comes from Open-Meteo.
import { useEffect, useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { CONDITION_NAME, FORMALITIES, FORMALITY_NAME, SLOT_NAME, geoLabel, isComplete, itemSlot, makeOutfit, outfitKey, UNSCORED, type ClothingItem, type Formality, type GeoLocation, type Outfit } from '../../engine/model';
import { clash, outOfPlace } from '../../engine/clash';
import { another, rewornTops, type PackingStyle, type TripPlan } from '../../engine/trip';
import { changeDay, dropTrip, inBag, loadTrip, restoreTrip, saveTrip, storedDays, turnedDays, withForecast, type StoredTrip } from '../../data/trip';
import { fetchTripForecast, OfflineError, TRIP_HORIZON_DAYS } from '../../data/weather';
import { engine } from '../../worker/client';
import { inApp, shareText } from '../phone';
import { Icon, InfoCard, Loading, OutfitCard, Photo, PickOutfit, Segmented, TopBar } from '../components';
import { temperature, titleOf } from '../format';
import { back, go, toast, type AppData, useUnsavedWork } from '../store';
import { addDays, daysBetween, localDay, parseDay, toggleWornToday, wornOn } from '../wear';
import { CitySheet } from './Today';

const MAX_DAYS = 14;
const placeOf = (t: StoredTrip) => `${t.place.latitude},${t.place.longitude}`;

type Status = { s: 'idle' } | { s: 'loading' } | { s: 'error'; message: string } | { s: 'nothing' };

export function TripScreen({ data }: { data: AppData }) {
  const today = localDay();
  const lastStart = addDays(today, TRIP_HORIZON_DAYS - 1);
  const [trip, setTrip] = useState(() => loadTrip(today));
  /** The questions; a trip that is planned shows them only when asked. */
  const [asking, setAsking] = useState(!trip);
  useEffect(() => setTrip(loadTrip(localDay())), [data.rev]); // another device may have changed it
  const first = trip?.days[0].date;
  const last = trip?.days[trip.days.length - 1].date;
  const [place, setPlace] = useState<GeoLocation | null>(trip?.place ?? data.profile.location ?? null);
  const [start, setStart] = useState(first && first > today ? first : today);
  const [nights, setNights] = useState(last ? daysBetween(first && first > today ? first : today, last) : 3);
  const [style, setStyle] = useState<PackingStyle>(trip?.style ?? 'LIGHT');
  const [occasion, setOccasion] = useState<Formality | null>(trip?.occasion ?? null);
  const [picking, setPicking] = useState(false);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ s: 'idle' });
  useUnsavedWork(asking && place != null, undefined, true); // what was answered so far
  const packed = new Set(trip?.packed);
  const run = useRef(0);
  const unit = data.profile.temperatureUnit;

  // Days = nights + 1 (travel days included), capped by the forecast horizon.
  const wantedEnd = addDays(start, nights);
  const end = wantedEnd > lastStart ? lastStart : wantedEnd;
  const clipped = end !== wantedEnd;

  const keep = (t: StoredTrip) => (saveTrip(t), setTrip(t));
  // Planned days ago: the forecast is better now. Without a connection the last one stays.
  const ready = data.loaded && trip != null;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void (async () => {
      const t = loadTrip(localDay())!;
      const from = t.days[0].date > localDay() ? t.days[0].date : localDay();
      const days = await fetchTripForecast(t.place, from, t.days[t.days.length - 1].date);
      const planned = restoreTrip(t, data.owned).days;
      const fresh = await Promise.all(days.map(async ({ date, weather }) => {
        const o = planned.find((d) => d.date === date)?.outfit;
        const score = o ? await engine.scoreOutfit(o, { profile: data.profile, weather, targetFormality: t.occasion }) : UNSCORED;
        return { date, weather, itemIds: t.days.find((d) => d.date === date)?.itemIds ?? [], score };
      }));
      const now = loadTrip(localDay());
      if (!live || !now || placeOf(now) !== placeOf(t)) return;
      const next = withForecast(now, fresh);
      if (next !== now) keep(next);
    })().catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on opening
  }, [ready]);
  const makePlan = async () => {
    if (!place) return;
    const id = ++run.current;
    setStatus({ s: 'loading' });
    try {
      const days = await fetchTripForecast(place, start, end);
      const p = await engine.planTrip(begun && start <= last! ? clothes : data.items, data.profile, days, { style, occasion });
      if (id !== run.current) return;
      if (!p.packing.length) return setStatus({ s: 'nothing' });
      // What is in the bag already stays ticked off.
      keep({ place, style, occasion, days: storedDays(p), packed: [...packed].filter((i) => p.packing.some((x) => x.item.id === i)) });
      setAsking(false);
      setStatus({ s: 'idle' });
      scrollTo(0, 0);
    } catch (e) {
      if (id === run.current) setStatus({ s: 'error', message: e instanceof OfflineError ? "You're offline. Connect to get the forecast." : "Couldn't get the forecast. Try again." });
    }
  };
  const share = async (p: TripPlan, g: GeoLocation) => {
    const text = [`Packing for ${geoLabel(g)}, ${dayLabel(p.days[0].date)} to ${dayLabel(p.days[p.days.length - 1].date)}`, ...p.packing.map(({ item }) => `${packed.has(item.id) ? '☑' : '☐'} ${titleOf(item)}${item.colors.length ? ` (${nameOf(item.colors[0].argb)})` : ''}`)].join('\n');
    try {
      if (inApp()) shareText(text);
      else if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast('Packing list copied.');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast("Couldn't share the list."); // Abort: the user closed the share sheet
    }
  };
  const toggle = (id: number) => trip && keep({ ...trip, packed: packed.has(id) ? trip.packed.filter((x) => x !== id) : [...trip.packed, id] });
  /** What can be worn there: once under way, only what is in the bag. */
  const clothes = !trip ? [] : first! < today ? inBag(trip, data.items) : data.items;
  const seen = useRef(new Map<string, string[]>()); // turned down, by day
  /** What suits that day best apart from what was [turnedDown], given the other days; null if there is nothing else. */
  const nextFor = async (date: string, turnedDown: string[]) => {
    const t = loadTrip(localDay())!;
    const p = restoreTrip(t, data.owned);
    const day = p.days.find((d) => d.date === date)!;
    const all = await engine.outfitsForWeather(clothes, { profile: data.profile, weather: day.weather, targetFormality: t.occasion, jumperAlone: true }, 40).catch(() => []);
    return another(all.filter(isComplete), p.days.filter((d) => d !== day).map((d) => d.outfit), turnedDown, (x) => clash(x.items, day.weather) + outOfPlace(x.items, t.occasion));
  };
  const showAnother = async (date: string) => {
    const now = plan?.days.find((d) => d.date === date)?.outfit;
    const turnedDown = [...(seen.current.get(date) ?? []), ...(now ? [outfitKey(now)] : [])];
    const o = await nextFor(date, turnedDown);
    if (!o) {
      seen.current.delete(date); // from the beginning next time
      return toast('That was the last one that suits this day.');
    }
    seen.current.set(date, turnedDown);
    change(date, o);
  };
  const turned = trip ? turnedDays(trip, today) : [];
  const planAgain = async () => {
    for (const date of turned) { // one after the other: each counts on what the others need
      const now = plan?.days.find((d) => d.date === date)?.outfit;
      const next = await nextFor(date, []);
      if (next && (!now || (next.score.weatherFit ?? 0) > (now.score.weatherFit ?? 0))) change(date, next);
      else if (now) change(date, now); // nothing better: it stays, and is not brought up again
    }
  };
  const choose = async (date: string, items: ClothingItem[]) => {
    setChoosing(null);
    const weather = trip!.days.find((d) => d.date === date)!.weather;
    const score = await engine.scoreOutfit(makeOutfit(items), { profile: data.profile, weather, targetFormality: trip!.occasion }).catch(() => makeOutfit(items).score);
    change(date, makeOutfit(items, score));
  };
  const change = (date: string, o: Outfit) => {
    const now = loadTrip(localDay()); // something may have been ticked off meanwhile
    if (now) keep(changeDay(now, date, o));
  };
  const remove = () => {
    const gone = trip!;
    dropTrip();
    setTrip(null);
    setAsking(true);
    toast('Trip removed.', { label: 'Undo', run: () => (keep(gone), setAsking(false)) });
  };
  const dayLabel = (d: string) => parseDay(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

  const plan = trip && data.loaded ? restoreTrip(trip, data.owned) : null;
  const begun = first != null && first < today; // then the outfits matter more than the bag
  const packing = trip && plan && (
      <section className="col gap8" aria-labelledby="pack-h">
        <h2 id="pack-h" className="title-l">Pack {plan.packing.length} {plan.packing.length === 1 ? 'piece' : 'pieces'}</h2>
        <p className="body-s muted">For {plan.days.length} {plan.days.length === 1 ? 'day' : 'days'}. Tick items as they go in the bag.</p>
        {trip.style === 'FRESH' && rewornTops(plan.days.map((d) => d.outfit)) > 0 && (
          <p className="body-m">You don't have enough tops that suit this weather for a fresh one every day, so some are worn twice. Plan a wash, or pack an extra one.</p>
        )}
        <ul className="col gap4">
          {plan.packing.map(({ item, days }) => (
            <li key={item.id}>
              <label className="row gap12 center-v list-row">
                <input type="checkbox" checked={packed.has(item.id)} onChange={() => toggle(item.id)} />
                <Photo imageId={item.imageId} alt="" className="mini-thumb" />
                <span className="col grow">
                  <span className="body-m">{titleOf(item)}</span>
                  <span className="label-s muted">{SLOT_NAME[itemSlot(item)]} · {days.length === plan.days.length ? 'every day' : `${days.length} ${days.length === 1 ? 'day' : 'days'}`}{data.items.find((i) => i.id === item.id)?.away ? ' · in the wash now' : ''}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button className="btn outlined" onClick={() => void share(plan, trip.place)}><Icon name="upload" size={18} /> Share packing list</button>
      </section>
  );
  const byDay = trip && plan && (
    <>
      <h2 className="title-l section-gap">Day by day</h2>
      {plan.days.filter((d) => d.date >= today).map((d) => (
        <section key={d.date} className="col gap8" aria-label={dayLabel(d.date)}>
          <p className="row gap8 center-v label-l">
            <Icon name="calendar" size={18} />
            <span className="grow nowrap">{dayLabel(d.date)}</span>
            <span className="muted">
              {d.weather.dailyMinC != null && d.weather.dailyMaxC != null
                ? `${temperature(d.weather.dailyMinC, unit)}–${temperature(d.weather.dailyMaxC, unit)}`
                : temperature(d.weather.temperatureC, unit)}
              , {CONDITION_NAME[d.weather.condition].toLowerCase()}
              {d.weather.precipitationProbability >= 30 ? `, ${d.weather.precipitationProbability}% chance of rain` : ''}
            </span>
          </p>
          {d.outfit ? <OutfitCard outfit={d.outfit} maxCollapsed={2}
            {...(d.date === today && isComplete(d.outfit) ? { wornToday: wornOn(data.wears, d.outfit.items.map((i) => i.id), today) != null, onToggleWorn: () => void toggleWornToday(d.outfit!, data.wears) } : {})}
            footer={<div className="pair">
              <button className="btn text small" onClick={() => void showAnother(d.date)}><Icon name="refresh" size={18} /> Show another</button>
              <button className="btn text small" onClick={() => setChoosing(d.date)}><Icon name="hanger" size={18} /> Choose myself</button>
            </div>} />
            : <p className="body-m muted">No complete outfit in your wardrobe for this day's weather.</p>}
        </section>
      ))}
    </>
  );

  return (
    <div className="screen">
      <TopBar title="Plan a trip" onBack={() => back('plan')} />
      <main className="content col gap16">
        {data.loaded && data.items.length === 0 ? (
          <InfoCard icon="wardrobe" title="Your wardrobe is empty" message="Add some clothes first; the planner packs from your own wardrobe."
            actionLabel="Go to Wardrobe" onAction={() => go('wardrobe')} />
        ) : trip && !asking ? (
          <section className="card col gap12" aria-label="Your trip">
            <div className="col gap4">
              <h2 className="title-l">{trip.place.name}</h2>
              <p className="body-m muted">{first === last ? dayLabel(first!) : `${dayLabel(first!)} to ${dayLabel(last!)}`}</p>
            </div>
            <div className="row gap8 wrap">
              <button className="btn outlined" onClick={() => setAsking(true)}><Icon name="edit" size={18} /> Change</button>
              <button className="btn text" onClick={remove}>Remove trip</button>
            </div>
          </section>
        ) : (
          <section className="card col gap12" aria-label="Trip details">
            <button className="row gap8 center-v list-row" onClick={() => setPicking(true)}>
              <Icon name="place" />
              <span className="col grow">
                <span className="label-l muted">Destination</span>
                <span className="body-l">{place ? geoLabel(place) : 'Choose a city'}</span>
              </span>
              <Icon name="search" size={20} />
            </button>
            <div className="row gap12 wrap">
              <label className="field grow">
                <span className="label-l">First day</span>
                <input type="date" value={start} min={today} max={lastStart} onChange={(e) => e.target.value && setStart(e.target.value)} />
              </label>
              <div className="field" role="group" aria-label="Nights">
                <span className="label-l">Nights</span>
                <span className="row gap8 center-v">
                  <button className="icon-btn" onClick={() => setNights(Math.max(0, nights - 1))} disabled={nights <= 0} aria-label="One night fewer">−</button>
                  <output className="title-m" aria-live="polite">{nights}</output>
                  <button className="icon-btn" onClick={() => setNights(Math.min(MAX_DAYS - 1, nights + 1))} disabled={nights >= MAX_DAYS - 1} aria-label="One night more">+</button>
                </span>
              </div>
            </div>
            {clipped && <p className="body-s muted">Forecasts only reach {dayLabel(lastStart)}, so the plan covers up to that day.</p>}
            <Segmented<PackingStyle> label="Packing" options={[['LIGHT', 'Pack light'], ['FRESH', 'Fresh tops']]} value={style} onChange={setStyle} />
            <p className="body-s muted">{style === 'LIGHT' ? 'Few pieces; tops and dresses are worn twice.' : 'A different top or dress every day, if you have enough that suit.'}</p>
            <label className="field">
              <span className="label-l">Occasion</span>
              <select className="select" value={occasion ?? ''} onChange={(e) => setOccasion((e.target.value || null) as Formality | null)}>
                <option value="">Any occasion</option>
                {FORMALITIES.map((f) => <option key={f} value={f}>{FORMALITY_NAME[f]}</option>)}
              </select>
            </label>
            <button className="btn filled" disabled={!place || status.s === 'loading'} onClick={makePlan}><Icon name="luggage" size={18} /> {trip ? 'Plan again' : 'Plan outfits'}</button>
            {trip && <button className="btn text" onClick={() => (run.current++, setStatus({ s: 'idle' }), setAsking(false))}>Keep the trip as it is</button>}
          </section>
        )}

        {status.s === 'loading' && <Loading text="Checking the forecast and packing…" />}
        {status.s === 'error' && <InfoCard icon="cloudOff" title={status.message} message="Your wardrobe is safe." actionLabel="Try again" onAction={makePlan} />}
        {status.s === 'nothing' && (
          <InfoCard icon="sparkle" title="No complete outfit for this weather" message="Add a top, a bottom (or a dress) and shoes that suit the forecast."
            actionLabel="See what's missing" onAction={() => go('suggestions')} />
        )}
        {turned.length > 0 && !asking && (
          <InfoCard icon="refresh" title="The forecast has changed" message={`${turned.length === 1 ? `The outfit for ${dayLabel(turned[0])}` : `The outfits for ${turned.length} days`} may not suit the weather any more.`}
            actionLabel={turned.length === 1 ? 'Plan that day again' : 'Plan those days again'} onAction={() => void planAgain()} />
        )}
        {trip && !asking && (begun ? <>{byDay}{packing}</> : <>{packing}{byDay}</>)}
      </main>
      {choosing && (
        <PickOutfit items={clothes} saved={data.saved} least={2} onClose={() => setChoosing(null)} title={`What will you wear on ${dayLabel(choosing)}?`}
          action={(n) => (n < 2 ? 'Pick at least 2 pieces' : `Plan these ${n} pieces`)}
          onPick={(ids) => void choose(choosing, ids.map((id) => clothes.find((i) => i.id === id)).filter((i) => i != null))} />
      )}
      {picking && (
        <CitySheet canUseDevice={false} onClose={() => setPicking(false)} onUseDevice={() => setPicking(false)}
          offlineMessage="You're offline."
          onSelect={(g) => { run.current++; setPlace(g); setPicking(false); setStatus({ s: 'idle' }); }} />
      )}
    </div>
  );
}
