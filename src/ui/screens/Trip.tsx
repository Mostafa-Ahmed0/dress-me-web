// Trip packing planner: destination + dates -> daily forecast -> one outfit per day and a small
// packing list (engine/trip.ts). Nothing is stored; the forecast comes from Open-Meteo.
import { useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { CONDITION_NAME, FORMALITIES, FORMALITY_NAME, SLOT_NAME, displayName, geoLabel, itemSlot, type Formality, type GeoLocation } from '../../engine/model';
import { rewornTops, type PackingStyle, type TripPlan } from '../../engine/trip';
import { fetchTripForecast, OfflineError, TRIP_HORIZON_DAYS } from '../../data/weather';
import { engine } from '../../worker/client';
import { inApp, shareText } from '../phone';
import { Icon, InfoCard, Loading, OutfitCard, Photo, Segmented, TopBar } from '../components';
import { temperature } from '../format';
import { back, go, toast, type AppData } from '../store';
import { addDays, localDay, parseDay } from '../wear';
import { CitySheet } from './Today';

const MAX_DAYS = 14;

type Status = { s: 'idle' } | { s: 'loading' } | { s: 'error'; message: string } | { s: 'done'; plan: TripPlan; place: GeoLocation; fresh: boolean };

export function TripScreen({ data }: { data: AppData }) {
  const today = localDay();
  const lastStart = addDays(today, TRIP_HORIZON_DAYS - 1);
  const [place, setPlace] = useState<GeoLocation | null>(data.profile.location ?? null);
  const [start, setStart] = useState(today);
  const [nights, setNights] = useState(3);
  const [style, setStyle] = useState<PackingStyle>('LIGHT');
  const [occasion, setOccasion] = useState<Formality | null>(null);
  const [picking, setPicking] = useState(false);
  const [status, setStatus] = useState<Status>({ s: 'idle' });
  const [packed, setPacked] = useState<Set<number>>(new Set());
  const run = useRef(0);
  const unit = data.profile.temperatureUnit;

  // Days = nights + 1 (travel days included), capped by the forecast horizon.
  const wantedEnd = addDays(start, nights);
  const end = wantedEnd > lastStart ? lastStart : wantedEnd;
  const clipped = end !== wantedEnd;

  const plan = async () => {
    if (!place) return;
    const id = ++run.current;
    setStatus({ s: 'loading' });
    setPacked(new Set());
    try {
      const days = await fetchTripForecast(place, start, end);
      const p = await engine.planTrip(data.items, data.profile, days, { style, occasion });
      if (id === run.current) setStatus({ s: 'done', plan: p, place, fresh: style === 'FRESH' });
    } catch (e) {
      if (id === run.current) setStatus({ s: 'error', message: e instanceof OfflineError ? "You're offline. Connect to get the forecast." : "Couldn't get the forecast. Try again." });
    }
  };
  const share = async (p: TripPlan, g: GeoLocation) => {
    const text = [`Packing for ${geoLabel(g)}, ${dayLabel(p.days[0].date)} to ${dayLabel(p.days[p.days.length - 1].date)}`, ...p.packing.map(({ item }) => `${packed.has(item.id) ? '☑' : '☐'} ${displayName(item)}${item.colors.length ? ` (${nameOf(item.colors[0].argb)})` : ''}`)].join('\n');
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
  const toggle = (id: number) => setPacked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const dayLabel = (d: string) => parseDay(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <div className="screen">
      <TopBar title="Plan a trip" onBack={() => back('plan')} />
      <main className="content col gap16">
        {data.loaded && data.items.length === 0 ? (
          <InfoCard icon="wardrobe" title="Your wardrobe is empty" message="Add some clothes first; the planner packs from your own wardrobe."
            actionLabel="Go to Wardrobe" onAction={() => go('wardrobe')} />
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
            <p className="body-s muted">{style === 'LIGHT' ? 'As few pieces as possible; tops may be worn twice.' : 'A different top or dress every day, if you have enough that suit.'}</p>
            <label className="field">
              <span className="label-l">Occasion</span>
              <select className="select" value={occasion ?? ''} onChange={(e) => setOccasion((e.target.value || null) as Formality | null)}>
                <option value="">Any occasion</option>
                {FORMALITIES.map((f) => <option key={f} value={f}>{FORMALITY_NAME[f]}</option>)}
              </select>
            </label>
            <button className="btn filled" disabled={!place || status.s === 'loading'} onClick={plan}><Icon name="luggage" size={18} /> Plan outfits</button>
          </section>
        )}

        {status.s === 'loading' && <Loading text="Checking the forecast and packing…" />}
        {status.s === 'error' && <InfoCard icon="cloudOff" title={status.message} message="Your wardrobe is safe." actionLabel="Try again" onAction={plan} />}
        {status.s === 'done' && (
          status.plan.packing.length === 0 ? (
            <InfoCard icon="sparkle" title="No complete outfit for this weather" message="Add a top, a bottom (or a dress) and shoes that suit the forecast."
              actionLabel="See what's missing" onAction={() => go('suggestions')} />
          ) : (
            <>
              <section className="col gap8" aria-labelledby="pack-h">
                <h2 id="pack-h" className="title-l">Pack {status.plan.packing.length} {status.plan.packing.length === 1 ? 'piece' : 'pieces'}</h2>
                <p className="body-s muted">For {status.plan.days.length} {status.plan.days.length === 1 ? 'day' : 'days'} in {geoLabel(status.place)}. Tick items as they go in the bag.</p>
                {status.fresh && rewornTops(status.plan.days.map((d) => d.outfit)) > 0 && (
                  <p className="body-m">You don't have enough tops that suit this weather for a fresh one every day, so some are worn twice. Plan a wash, or pack an extra one.</p>
                )}
                <ul className="col gap4">
                  {status.plan.packing.map(({ item, days }) => (
                    <li key={item.id}>
                      <label className="row gap12 center-v list-row">
                        <input type="checkbox" checked={packed.has(item.id)} onChange={() => toggle(item.id)} />
                        <Photo imageId={item.imageId} alt="" className="mini-thumb" />
                        <span className="col grow">
                          <span className="body-m">{displayName(item)}</span>
                          <span className="label-s muted">{SLOT_NAME[itemSlot(item)]} · {days.length === status.plan.days.length ? 'every day' : `${days.length} ${days.length === 1 ? 'day' : 'days'}`}{data.items.find((i) => i.id === item.id)?.away ? ' · in the wash now' : ''}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <button className="btn outlined" onClick={() => void share(status.plan, status.place)}><Icon name="upload" size={18} /> Share packing list</button>
              </section>
              <h2 className="title-l section-gap">Day by day</h2>
              {status.plan.days.map((d) => (
                <section key={d.date} className="col gap8" aria-label={dayLabel(d.date)}>
                  <p className="row gap8 center-v label-l">
                    <Icon name="calendar" size={18} />
                    <span className="grow">{dayLabel(d.date)}</span>
                    <span className="muted">
                      {d.weather.dailyMinC != null && d.weather.dailyMaxC != null
                        ? `${temperature(d.weather.dailyMinC, unit)}–${temperature(d.weather.dailyMaxC, unit)}`
                        : temperature(d.weather.temperatureC, unit)}
                      , {CONDITION_NAME[d.weather.condition].toLowerCase()}
                      {d.weather.precipitationProbability >= 30 ? `, ${d.weather.precipitationProbability}% chance of rain` : ''}
                    </span>
                  </p>
                  {d.outfit ? <OutfitCard outfit={d.outfit} maxCollapsed={2} />
                    : <p className="body-m muted">No complete outfit in your wardrobe for this day's weather.</p>}
                </section>
              ))}
            </>
          )
        )}
      </main>
      {picking && (
        <CitySheet canUseDevice={false} onClose={() => setPicking(false)} onUseDevice={() => setPicking(false)}
          offlineMessage="You're offline."
          onSelect={(g) => { run.current++; setPlace(g); setPicking(false); setStatus({ s: 'idle' }); }} />
      )}
    </div>
  );
}
