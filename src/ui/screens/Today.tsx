import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CONDITIONS, CONDITION_NAME, FORMALITY_NAME, UNIT_SYMBOL, fromCelsius, geoLabel, isComplete, makeOutfit, toCelsius, outfitKey, wearable,
  type Formality, type GeoLocation, type Outfit, type WeatherCondition, type WeatherSnapshot,
} from '../../engine/model';
import { loadProfile, loadWeather, saveWeather, toggleSavedOutfit } from '../../data/db';
import { localDay, toggleWornToday, wornOn } from '../wear';
import { poolSize, rank, thumbs } from '../rank';
import { learned } from '../taste';
import { Taught } from './Taste';
import { showWash } from './Wardrobe';
import { PlannedToday } from './Week';
import {
  LocationPermissionError, LocationUnavailableError, OfflineError, clearManualOverride, conditionLabel, currentPosition, fetchCurrent,
  rainLabel, searchCities, setManualOverride,
} from '../../data/weather';
import { engine } from '../../worker/client';
import { Chip, Icon, InfoCard, Loading, OutfitCard, Sheet, TopBar } from '../components';
import { freshness, temperature } from '../format';
import { go, toast, updateProfile, useAsync, type AppData } from '../store';

type Problem = 'OFFLINE' | 'SERVICE' | 'LOCATION_UNAVAILABLE' | 'PERMISSION_DENIED';
const PROBLEM_TEXT: Record<Problem, string> = {
  OFFLINE: "You're offline, so the weather couldn't be updated.",
  SERVICE: "The weather service didn't answer. Try again in a moment.",
  LOCATION_UNAVAILABLE: "Couldn't find your location right now.",
  PERMISSION_DENIED: "Location permission isn't granted.",
};
const LOCATION_PROBLEMS: Problem[] = ['LOCATION_UNAVAILABLE', 'PERMISSION_DENIED'];
const STALE_AFTER_MS = 3 * 60 * 60 * 1000;
const AUTO_REFRESH_AFTER_MS = 30 * 60 * 1000;
const CURRENT_LOCATION_LABEL = 'Current location';
const OCCASIONS: [string, Formality | null][] = [['Any occasion', null], ...(['CASUAL', 'SMART_CASUAL', 'FORMAL'] as Formality[]).map((f) => [FORMALITY_NAME[f], f] as [string, Formality])];

const toProblem = (e: unknown): Problem =>
  e instanceof LocationPermissionError ? 'PERMISSION_DENIED'
    : e instanceof LocationUnavailableError ? 'LOCATION_UNAVAILABLE'
      : e instanceof OfflineError ? 'OFFLINE'
        : 'SERVICE';

// Survives tab switches within the session (like a ViewModel).
const session = {
  decided: false, problem: null as Problem | null, declined: false, granted: false, lastRefresh: 0,
  /** Refresh counter: only the newest refresh counts, and `latest` is what it fetched. */
  run: 0, latest: null as WeatherSnapshot | null,
  /** The saved place the last refresh was for (see placeKey); null before the first one. */
  place: null as string | null,
};
const placeKey = (g: GeoLocation | null) => (g ? `${g.latitude},${g.longitude}` : '');

async function permissionGranted(): Promise<boolean> {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    return p?.state === 'granted';
  } catch {
    return false;
  }
}

export function TodayScreen({ data }: { data: AppData }) {
  const { profile } = data;
  const snapshot: WeatherSnapshot | null = data.weather.override ?? data.weather.fetched;
  const unit = profile.temperatureUnit;
  const [refreshing, setRefreshing] = useState(false);
  const [, force] = useState(0);
  const [sheet, setSheet] = useState<'none' | 'city' | 'manual'>('none');
  const [occasion, setOccasion] = useState<Formality | null>(null);
  const [now, setNow] = useState(Date.now());
  const rerender = () => force((x) => x + 1);

  const refresh = useCallback(async (useDevice = false) => {
    const run = ++session.run;
    const p = loadProfile();
    session.latest = null;
    session.place = placeKey(p.location);
    setRefreshing(true);
    session.problem = null;
    session.granted = session.granted || (await permissionGranted());
    let problem: Problem | null = null;
    let fetched: WeatherSnapshot | null = null;
    try {
      if (p.location && !useDevice) {
        fetched = await fetchCurrent(p.location.latitude, p.location.longitude, p.location.name);
      } else if (session.granted || useDevice) {
        const pos = await currentPosition();
        session.granted = true;
        if (run !== session.run) return;
        if (p.location) {
          // Only now that the position is known: a refusal must not cost the user their saved city.
          session.place = '';
          updateProfile((x) => ({ ...x, location: null }));
        }
        fetched = await fetchCurrent(pos.latitude, pos.longitude, CURRENT_LOCATION_LABEL);
      }
    } catch (e) {
      problem = toProblem(e);
      if (problem === 'PERMISSION_DENIED') session.granted = false;
    }
    if (run !== session.run) {
      // Overtaken by a newer refresh (another place was chosen): its weather is the one to keep.
      if (fetched && session.latest) saveWeather({ ...loadWeather(), fetched: session.latest });
      return;
    }
    session.latest = fetched;
    session.problem = problem;
    session.decided = true;
    session.lastRefresh = Date.now();
    setRefreshing(false);
    rerender();
  }, []);

  useEffect(() => {
    if (session.decided && Date.now() - session.lastRefresh < 60000) return;
    const age = snapshot ? Date.now() - snapshot.fetchedAt : null;
    const otherPlace = profile.location != null && snapshot?.locationName !== profile.location.name;
    if (!snapshot || snapshot.isManualOverride || otherPlace || age == null || age > AUTO_REFRESH_AFTER_MS) refresh();
    else {
      session.decided = true;
      session.place = placeKey(profile.location);
      permissionGranted().then((g) => ((session.granted = session.granted || g), rerender()));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Kept open, or opened again from the home screen: the time moves on, and old weather is fetched again.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      setNow(Date.now());
      const shown = loadWeather();
      const old = !shown.override && shown.fetched && Date.now() - shown.fetched.fetchedAt > AUTO_REFRESH_AFTER_MS;
      if (old && Date.now() - session.lastRefresh > AUTO_REFRESH_AFTER_MS) void refresh();
    };
    const t = setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [refresh]);

  // The saved place changed elsewhere (sync from another device, imported backup).
  const place = placeKey(profile.location);
  useEffect(() => {
    if (session.place != null && session.place !== placeKey(loadProfile().location)) refresh();
  }, [place, refresh]);

  const manual = snapshot?.isManualOverride === true;
  const prompt: 'NONE' | 'ASK' | 'CITY' =
    profile.location != null || manual ? 'NONE'
      : session.granted ? (session.problem && LOCATION_PROBLEMS.includes(session.problem) ? 'CITY' : 'NONE')
        : session.declined ? 'CITY' : 'ASK';
  // Until a newly chosen place has loaded (or if that failed), the cached weather is still the old place's.
  const showsSaved = !snapshot || manual || snapshot.locationName == null || snapshot.locationName === profile.location?.name;
  const placeLabel = profile.location && showsSaved ? geoLabel(profile.location) : snapshot?.locationName ?? null;
  const stale = snapshot && !snapshot.isManualOverride && (session.problem != null || now - snapshot.fetchedAt > STALE_AFTER_MS);

  const useDeviceLocation = async () => {
    setSheet('none');
    await refresh(true);
  };
  const selectCity = async (city: GeoLocation) => {
    setSheet('none');
    if (manual) clearManualOverride();
    updateProfile((x) => ({ ...x, location: city }));
    await refresh();
  };
  const useLive = async () => {
    setSheet('none');
    clearManualOverride();
    await refresh();
  };

  const ctx = { profile, weather: snapshot, targetFormality: occasion };
  const [outfits, retry] = useAsync<Outfit[]>(
    data.loaded ? `${data.rev}|${occasion}` : null,
    () => (data.items.length ? engine.outfitsForWeather(wearable(data.items), ctx, poolSize(data)) : Promise.resolve([])),
    "Couldn't build outfits right now.",
  );
  const [saved] = useAsync<{ id: number; outfit: Outfit }[]>(
    data.loaded ? `${data.rev}|saved` : null,
    async () => {
      const byId = new Map(data.items.map((i) => [i.id, i]));
      const list = data.saved.map((s) => ({ id: s.id, items: s.itemIds.map((id) => byId.get(id)!).filter(Boolean) })).filter((x) => x.items.length > 0);
      const sctx = { profile, weather: snapshot, targetFormality: null };
      return Promise.all(list.map(async ({ id, items }) => ({
        id,
        outfit: makeOutfit(items, await engine.scoreOutfit(makeOutfit(items), sctx).catch(() => makeOutfit(items).score)),
      })));
    },
    "Couldn't load saved outfits.",
  );
  const savedKeys = new Set(data.saved.map((s) => [...s.itemIds].sort((a, b) => a - b).join('-')));
  const toggleSave = (o: Outfit) => toggleSavedOutfit(o.items.map((i) => i.id)).catch(() => toast("Couldn't update saved outfits. Please try again."));
  const today = localDay();
  const worn = (o: Outfit) => wornOn(data.wears, o.items.map((i) => i.id), today) != null;
  const wear = { worn, toggle: (o: Outfit) => toggleWornToday(o, data.wears) };

  return (
    <div className="screen">
      <TopBar
        title="Today"
        actions={!manual && (
          <button className="icon-btn" onClick={() => refresh()} disabled={refreshing} aria-label="Refresh weather"><Icon name="refresh" /></button>
        )}
      />
      <main className="content col gap12">
        <section className="card tonal weather-card" aria-labelledby="wx-h">
          <div className="row center-v gap6">
            <Icon name="place" size={18} />
            <h2 id="wx-h" className="title-m grow">{placeLabel ?? (manual ? 'Weather set by you' : 'Weather')}</h2>
            {refreshing && <span className="spinner small" role="status" aria-label="Updating weather" />}
          </div>
          {snapshot ? (
            <>
              <div className="row center-v gap12 wrap">
                <span className="display-m" aria-label={`Temperature ${temperature(snapshot.temperatureC, unit)}`}>{temperature(snapshot.temperatureC, unit)}</span>
                <div className="col">
                  <span className="title-s" data-testid="condition">{conditionLabel(snapshot, CONDITION_NAME[snapshot.condition])}</span>
                  {!manual && <span className="body-m">Feels like {temperature(snapshot.feelsLikeC, unit)}</span>}
                </div>
              </div>
              {(() => {
                const facts: string[] = [];
                const r = rainLabel(snapshot);
                if (r) facts.push(r);
                if (snapshot.dailyMinC != null && snapshot.dailyMaxC != null) facts.push(`Low ${temperature(snapshot.dailyMinC, unit)} · High ${temperature(snapshot.dailyMaxC, unit)}`);
                if (!manual) facts.push(`Wind ${Math.round(snapshot.windKph)} km/h`);
                return facts.length ? <p className="body-m" data-testid="weather-facts">{facts.join('  ·  ')}</p> : null;
              })()}
              <p className={'label-m' + (stale ? ' error-text' : '')}>
                {manual
                  ? `Set manually ${freshness(snapshot.fetchedAt, now)}`
                  : stale
                    ? `Saved weather from ${freshness(snapshot.fetchedAt, now)} — may be out of date`
                    : `Updated ${freshness(snapshot.fetchedAt, now)}`}
              </p>
            </>
          ) : !session.decided ? (
            <p className="body-m">Getting the weather…</p>
          ) : (
            <>
              <p className="headline-s">No weather yet</p>
              <p className="body-m">Outfits below are ranked on colour and style only. Pick a place or set the temperature yourself.</p>
            </>
          )}
          {session.problem && !manual && (
            <p className="row gap6 center-v body-s error-text" aria-live="polite"><Icon name="cloudOff" size={18} /> {PROBLEM_TEXT[session.problem]}</p>
          )}
          <div className="row wrap gap8">
            {manual ? (
              <>
                <button className="btn filled" onClick={useLive}><Icon name="refresh" size={18} /> Back to live weather</button>
                <button className="btn text" onClick={() => setSheet('manual')}>Adjust</button>
              </>
            ) : (
              <>
                {(profile.location || snapshot) && (
                  <button className="btn text" onClick={() => refresh()} disabled={refreshing}><Icon name="refresh" size={18} /> Refresh</button>
                )}
                <button className="btn text" onClick={() => setSheet('manual')}><Icon name="thermo" size={18} /> Set manually</button>
              </>
            )}
            <button className="btn text" onClick={() => setSheet('city')}><Icon name="search" size={18} /> Change place</button>
          </div>
        </section>

        {session.decided && prompt !== 'NONE' && (
          <section className="card high">
            <div className="row gap8 center-v">
              <Icon name="location" />
              <h2 className="title-m">{prompt === 'ASK' ? 'Dress for the weather outside' : 'Where are you?'}</h2>
            </div>
            <p className="body-m">
              {prompt === 'ASK'
                ? 'Your approximate location is used only to fetch the local forecast from Open-Meteo.'
                : 'Search for your town, or set the temperature yourself.'}
            </p>
            <div className="row wrap gap8">
              {prompt === 'ASK' ? (
                <>
                  <button className="btn filled" onClick={useDeviceLocation}><Icon name="location" size={18} /> Use my location</button>
                  <button className="btn text" onClick={() => ((session.declined = true), setSheet('city'))}>Search a city</button>
                </>
              ) : (
                <button className="btn filled" onClick={() => setSheet('city')}><Icon name="search" size={18} /> Search a city</button>
              )}
              <button className="btn text" onClick={() => setSheet('manual')}>Set temperature</button>
            </div>
          </section>
        )}

        {data.items.length > 0 && (
          <div className="row gap8 wrap">
            <button className="btn outlined grow" onClick={() => go('week')}><Icon name="calendar" size={18} /> Plan my week</button>
            <button className="btn outlined grow" onClick={() => go('trip')}><Icon name="luggage" size={18} /> Plan a trip</button>
          </div>
        )}
        <PlannedToday data={data} weather={snapshot} />
        <h2 className="title-l">Outfits for today</h2>
        <div className="row wrap gap8" role="group" aria-label="Occasion">
          {OCCASIONS.map(([label, f]) => <Chip key={label} selected={occasion === f} onClick={() => setOccasion(f)}>{label}</Chip>)}
        </div>
        {data.items.some((i) => i.away) && (
          <p className="row center-v gap8 body-m muted">
            <span className="grow">{(() => { const n = data.items.filter((i) => i.away).length; return n === 1 ? '1 piece is in the wash.' : `${n} pieces are in the wash.`; })()}</span>
            <button className="btn text" onClick={() => (showWash(), go('wardrobe'))}>Show</button>
          </p>
        )}
        <OutfitsSection data={data} state={outfits} retry={retry} savedKeys={savedKeys} toggleSave={toggleSave} wear={wear} occasion={occasion} />
        {data.items.length > 0 && (
          <>
            <Taught {...learned(data.items, data.ratings)} />
            <button className="btn outlined" onClick={() => go('taste')}><Icon name="thumbUp" size={18} /> {data.ratings.length ? 'Rate more outfits' : 'Teach it your taste'}</button>
          </>
        )}

        {!(data.items.length === 0 && data.saved.length === 0) && (
          <>
            <h2 className="title-l section-gap">Saved outfits</h2>
            {saved.state === 'loading' ? <Loading text="Loading saved outfits…" />
              : saved.state === 'error' ? <p className="body-m error-text">{saved.message}</p>
                : saved.value.length === 0 ? <p className="body-m muted">Tap the bookmark on an outfit to keep it here.</p>
                  : saved.value.map(({ id, outfit: o }) => (
                    <OutfitCard key={`s-${id}`} outfit={o} title={data.saved.find((s) => s.id === id)?.name ?? 'Saved outfit'} saved onToggleSave={() => toggleSave(o)}
                      wornToday={isComplete(o) ? worn(o) : undefined} onToggleWorn={() => wear.toggle(o)}
                      footer={<button className="btn text small" onClick={() => go(`build/${id}`)}><Icon name="edit" size={18} /> Edit or name it</button>} />
                  ))}
            {data.items.length > 0 && <button className="btn outlined" onClick={() => go('build')}><Icon name="plus" size={18} /> Put your own outfit together</button>}
          </>
        )}
      </main>

      {sheet === 'city' && (
        <CitySheet canUseDevice={profile.location != null || prompt !== 'NONE'} onClose={() => setSheet('none')} onSelect={selectCity} onUseDevice={useDeviceLocation} />
      )}
      {sheet === 'manual' && (
        <ManualSheet
          unit={unit}
          initialC={snapshot?.temperatureC ?? 15}
          initialCondition={snapshot?.condition ?? 'CLOUDY'}
          manualActive={manual}
          onClose={() => setSheet('none')}
          onApply={(t, c) => {
            setManualOverride(t, c);
            session.problem = null;
            setSheet('none');
          }}
          onUseLive={useLive}
        />
      )}
    </div>
  );
}

function OutfitsSection({ data, state, retry, savedKeys, toggleSave, wear, occasion }: {
  data: AppData; state: ReturnType<typeof useAsync<Outfit[]>>[0]; retry: () => void; savedKeys: Set<string>; toggleSave: (o: Outfit) => void;
  wear: { worn: (o: Outfit) => boolean; toggle: (o: Outfit) => void }; occasion: Formality | null;
}) {
  if (data.loaded && data.items.length === 0)
    return (
      <InfoCard icon="wardrobe" title="Your wardrobe is empty" message="Photograph a few clothes — a top, a bottom and shoes are enough for a first outfit."
        actionLabel="Go to Wardrobe" onAction={() => go('wardrobe')} />
    );
  if (state.state === 'loading') return <Loading text="Putting outfits together…" />;
  if (state.state === 'error') return <InfoCard icon="sparkle" title={state.message} message="Your wardrobe is safe. Try again." actionLabel="Try again" onAction={retry} />;
  // Clothes worn in the last few days move down the list, those to the user's taste up (scores are unchanged).
  const outfits = rank(state.value, data, occasion);
  const updating = state.updating && <div className="progress" role="progressbar" aria-label="Updating outfits" />;
  if (outfits.length === 0)
    return (
      <>
        {updating}
        <InfoCard icon="sparkle" title="Not enough for a full outfit yet" message="Add a top and a bottom (or a dress) plus shoes."
          actionLabel="Add clothes" onAction={() => go('add')} secondaryLabel="See what's missing" onSecondary={() => go('suggestions')} />
      </>
    );
  if (!outfits.some(isComplete)) {
    const best = outfits[0];
    return (
      <>
        {updating}
        <InfoCard icon="sparkle" title="Your best partial outfit" message="You don't have enough pieces for a complete outfit yet."
          actionLabel="See what to add" onAction={() => go('suggestions')} />
        <OutfitCard outfit={best} title="Best so far" saved={savedKeys.has(outfitKey(best))} onToggleSave={() => toggleSave(best)} />
      </>
    );
  }
  return (
    <>
      {updating}
      {outfits.map((o, i) => (
        <OutfitCard key={outfitKey(o)} outfit={o} title={i === 0 ? 'Top pick' : `Option ${i + 1}`} saved={savedKeys.has(outfitKey(o))} onToggleSave={() => toggleSave(o)}
          wornToday={isComplete(o) ? wear.worn(o) : undefined} onToggleWorn={() => wear.toggle(o)} rating={isComplete(o) ? thumbs(o, data, occasion) : undefined} />
      ))}
    </>
  );
}

export function CitySheet({ canUseDevice, onClose, onSelect, onUseDevice, offlineMessage = "You're offline. Set the temperature manually instead." }: {
  canUseDevice: boolean; onClose: () => void; onSelect: (g: GeoLocation) => void; onUseDevice: () => void; offlineMessage?: string;
}) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<GeoLocation[]>([]);
  const [searched, setSearched] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => {
    const q = query.trim();
    ctrl.current?.abort();
    if (q.length < 2) {
      setSearching(false);
      setResults([]);
      setSearched(null);
      setError(null);
      return;
    }
    setSearching(true);
    const c = new AbortController();
    ctrl.current = c;
    const t = setTimeout(async () => {
      try {
        const r = await searchCities(q, c.signal);
        setResults(r);
        setError(null);
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        setResults([]);
        setError(e instanceof OfflineError ? offlineMessage : 'Search failed. Try again.');
      }
      setSearched(q);
      setSearching(false);
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const status = error ?? (searched != null && !searching && results.length === 0 ? `No places match “${searched}”.` : query.trim().length === 1 ? 'Keep typing…' : null);
  return (
    <Sheet title="Choose a place" onClose={onClose}>
      <label className="field">
        <span className="label-l">City or town</span>
        <span className="input-wrap">
          <Icon name="search" size={20} />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus enterKeyHint="search" autoComplete="off" />
          {searching && <span className="spinner small" aria-label="Searching" />}
        </span>
      </label>
      {canUseDevice && <button className="btn text" onClick={onUseDevice}><Icon name="location" size={18} /> Use my location instead</button>}
      {status && <p className={'body-m ' + (error ? 'error-text' : 'muted')} aria-live="polite">{status}</p>}
      <ul className="list">
        {results.map((p) => (
          <li key={`${p.latitude},${p.longitude},${p.name}`}>
            <button className="list-item" onClick={() => onSelect(p)} aria-label={`Use ${geoLabel(p)}`}>
              <Icon name="place" />
              <span className="col">
                <span className="body-l">{p.name}</span>{' '}
                <span className="body-s muted">{[p.region, p.country].filter(Boolean).join(', ')}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function ManualSheet({ unit, initialC, initialCondition, manualActive, onClose, onApply, onUseLive }: {
  unit: AppData['profile']['temperatureUnit']; initialC: number; initialCondition: WeatherCondition; manualActive: boolean;
  onClose: () => void; onApply: (c: number, cond: WeatherCondition) => void; onUseLive: () => void;
}) {
  const minC = -20;
  const maxC = 40;
  const [celsius, setCelsius] = useState(Math.min(maxC, Math.max(minC, initialC)));
  const [condition, setCondition] = useState<WeatherCondition>(initialCondition);
  const dMin = Math.round(fromCelsius(unit, minC));
  const dMax = Math.round(fromCelsius(unit, maxC));
  const dVal = Math.round(fromCelsius(unit, celsius));
  return (
    <Sheet title="Set the weather" onClose={onClose}>
      <p className="body-m muted">Outfits use this until you switch back to live weather.</p>
      <p className="display-s center-text" aria-hidden="true">{dVal}{UNIT_SYMBOL[unit]}</p>
      <input type="range" min={dMin} max={dMax} step={1} value={dVal} aria-label="Temperature" aria-valuetext={`${dVal} ${UNIT_SYMBOL[unit]}`}
        onChange={(e) => setCelsius(Math.min(maxC, Math.max(minC, toCelsius(unit, Number(e.target.value)))))} />
      <h3 className="title-s">Conditions</h3>
      <div className="row wrap gap8">
        {CONDITIONS.map((c) => <Chip key={c} selected={condition === c} onClick={() => setCondition(c)}>{CONDITION_NAME[c]}</Chip>)}
      </div>
      <div className="row gap8">
        {manualActive && <button className="btn outlined grow" onClick={onUseLive}>Back to live</button>}
        <button className="btn filled grow" onClick={() => onApply(celsius, condition)}>Use this weather</button>
      </div>
    </Sheet>
  );
}
