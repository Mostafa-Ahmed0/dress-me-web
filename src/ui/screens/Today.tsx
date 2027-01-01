import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  CONDITIONS, CONDITION_NAME, FORMALITY_NAME, UNIT_SYMBOL, fromCelsius, geoLabel, isComplete, toCelsius, outfitKey, wearable,
  type Formality, type GeoLocation, type Outfit, type WeatherCondition, type WeatherSnapshot,
} from '../../engine/model';
import { inBag, placeNow, saveTrip, tripNow } from '../../data/trip';
import { loadProfile, loadWeather, saveWeather, toggleSavedOutfit } from '../../data/db';
import { localDay, toggleWornToday, wornFirst, wornOn } from '../wear';
import { seasonAt } from '../season';
import { pool, rank, thumbs } from '../rank';
import { showWash } from './Wardrobe';
import { PlannedToday } from './Week';
import {
  LocationPermissionError, LocationUnavailableError, OfflineError, clearManualOverride, conditionLabel, currentPosition, fetchCurrent,
  rainLabel, searchCities, setManualOverride,
} from '../../data/weather';
import { engine } from '../../worker/client';
import { JustAdded } from './JustAdded';
import { Chip, FilterRow, Icon, InfoCard, InstallCard, Loading, OutfitStage, Sheet, Skeleton, TopBar } from '../components';
import { restoreBackup } from '../restore';
import { accountsConfigured, useAccount } from '../../sync/account';
import { freshness, stillNeeded, temperature } from '../format';
import { roomColour, useTint } from '../motion';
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

const WEATHER_ICON: Record<WeatherCondition, string> = {
  CLEAR: 'sun', PARTLY_CLOUDY: 'partly', CLOUDY: 'cloud', FOG: 'fog', DRIZZLE: 'rain', RAIN: 'rain', SNOW: 'snow', THUNDERSTORM: 'storm',
};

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
  const today = localDay();
  const trip = tripNow(today);
  const here = placeNow(profile.location, today);
  const snapshot: WeatherSnapshot | null = data.weather.override ?? data.weather.fetched;
  const unit = profile.temperatureUnit;
  const [refreshing, setRefreshing] = useState(false);
  const [, force] = useState(0);
  const [sheet, setSheet] = useState<'none' | 'weather' | 'city' | 'manual'>('none');
  const [occasion, setOccasion] = useState<Formality | null>(null);
  const [now, setNow] = useState(Date.now());
  const rerender = () => force((x) => x + 1);

  const refresh = useCallback(async (useDevice = false) => {
    const run = ++session.run;
    const p = loadProfile();
    session.latest = null;
    const at = placeNow(p.location, localDay());
    session.place = placeKey(at);
    setRefreshing(true);
    session.problem = null;
    session.granted = session.granted || (await permissionGranted());
    let problem: Problem | null = null;
    let fetched: WeatherSnapshot | null = null;
    try {
      if (at && !useDevice) {
        fetched = await fetchCurrent(at.latitude, at.longitude, at.name);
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
    const otherPlace = here != null && snapshot?.locationName !== here.name;
    if (!snapshot || snapshot.isManualOverride || otherPlace || age == null || age > AUTO_REFRESH_AFTER_MS) refresh();
    else {
      session.decided = true;
      session.place = placeKey(here);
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
      const old = !shown.override && (shown.fetched ? Date.now() - shown.fetched.fetchedAt > AUTO_REFRESH_AFTER_MS : loadProfile().location != null);
      if (old && Date.now() - session.lastRefresh > AUTO_REFRESH_AFTER_MS) void refresh();
    };
    const t = setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [refresh]);

  // The saved place changed elsewhere (sync from another device, imported backup), or a trip began or ended.
  const place = placeKey(here);
  useEffect(() => {
    if (session.place != null && session.place !== placeKey(placeNow(loadProfile().location, localDay()))) refresh();
  }, [place, refresh]);

  const manual = snapshot?.isManualOverride === true;
  const prompt: 'NONE' | 'ASK' | 'CITY' =
    profile.location != null || manual ? 'NONE'
      : session.granted ? (session.problem && LOCATION_PROBLEMS.includes(session.problem) ? 'CITY' : 'NONE')
        : session.declined ? 'CITY' : 'ASK';
  // Until a newly chosen place has loaded (or if that failed), the cached weather is still the old place's.
  const showsSaved = !snapshot || manual || snapshot.locationName == null || snapshot.locationName === here?.name;
  const placeLabel = here && showsSaved ? geoLabel(here) : snapshot?.locationName ?? null;
  const stale = snapshot && !snapshot.isManualOverride && (session.problem != null || now - snapshot.fetchedAt > STALE_AFTER_MS);

  const leaveTripWeather = () => trip && saveTrip({ ...trip, elsewhere: true });
  const useDeviceLocation = async () => {
    setSheet('none');
    leaveTripWeather();
    await refresh(true);
  };
  const selectCity = async (city: GeoLocation) => {
    setSheet('none');
    if (manual) clearManualOverride();
    leaveTripWeather();
    updateProfile((x) => ({ ...x, location: city }));
    await refresh();
  };
  const useLive = async () => {
    setSheet('none');
    clearManualOverride();
    await refresh();
  };

  const ctx = { profile, weather: snapshot, targetFormality: occasion };
  // On a trip only what is there can be worn, as long as that makes an outfit.
  const bag = trip ? wearable(inBag(trip, data.items)) : [];
  const packed = trip != null && stillNeeded(bag) == null;
  const notThere = () => {
    saveTrip({ ...trip!, home: today });
    rerender();
    toast('Today everything is as at home.', { label: 'Undo', run: () => (saveTrip(trip!), rerender()) });
  };
  const [outfits, retry] = useAsync<Outfit[]>(
    data.loaded ? `${data.rev}|${occasion}|${packed}` : null,
    () => (data.items.length ? pool(data, packed ? bag : wearable(data.items), (from, n) => engine.outfitsForWeather(from, ctx, n), snapshot) : Promise.resolve([])),
    "Couldn't build outfits right now.",
  );
  const savedKeys = new Set(data.saved.map((s) => [...s.itemIds].sort((a, b) => a - b).join('-')));
  const toggleSave = (o: Outfit) => toggleSavedOutfit(o.items.map((i) => i.id)).catch(() => toast("Couldn't update saved outfits. Please try again."));
  const worn = (o: Outfit) => wornOn(data.wears, o.items.map((i) => i.id), today) != null;
  const wear = { worn, toggle: (o: Outfit) => toggleWornToday(o, data.wears) };

  const ask = session.decided && prompt !== 'NONE';
  const problem = session.problem && !manual && (
    <p className="row gap8 center-v body-s error-text" aria-live="polite"><Icon name="cloudOff" size={16} /> {PROBLEM_TEXT[session.problem]}</p>
  );
  // Below the outfits: they are what one came for, with or without weather.
  const noWeather = !snapshot && session.decided && !ask && (
    <section className="card">
      <h2 className="title-m">No weather yet</h2>
      <p>{seasonAt(new Date(), undefined, data.profile.location?.latitude) ? 'Outfits go by colour, style and the time of year for now.' : 'Outfits are ranked on colour and style only for now.'}</p>
      {problem}
      <div className="row wrap gap8">
        <button className="btn tonal" onClick={() => refresh()} disabled={refreshing}>Refresh</button>
        <button className="btn text" onClick={() => setSheet('manual')}>Set manually</button>
        <button className="btn text" onClick={() => setSheet('city')}>Change place</button>
      </div>
    </section>
  );
  const away = data.items.filter((i) => i.away).length;

  return (
    <div className="screen">
      <TopBar title="Today" actions={snapshot && (
        <button className="weather-now" aria-haspopup="dialog" onClick={() => setSheet('weather')}>
          {refreshing ? <span className="spinner small" role="status" aria-label="Updating weather" /> : <Icon name={WEATHER_ICON[snapshot.condition]} />}
          <span className="hidden-text" data-testid="condition">{conditionLabel(snapshot, CONDITION_NAME[snapshot.condition])}</span>{' '}
          <span>{Math.round(fromCelsius(unit, snapshot.temperatureC))}°</span>
        </button>
      )} />
      <main className="content today">
        {snapshot ? (
          <>
            {problem}
            {stale && !problem && <p className="body-s error-text">Saved weather from {freshness(snapshot.fetchedAt, now)}, may be out of date</p>}
          </>
        ) : !session.decided ? <Loading text="Getting the weather…" /> : null}

        {data.loaded && data.items.length === 0 ? (
          <>
            <FirstSteps data={data} hasWeather={snapshot != null} onWeather={() => setSheet('city')} />
            {noWeather}
            <InstallCard hasClothes={false} />
          </>
        ) : (
          <>
            {ask && (
              <section className="card tonal">
                <div className="row gap8 center-v">
                  <Icon name="location" />
                  <h2 className="title-m">{prompt === 'ASK' ? 'Dress for the weather outside' : 'Where are you?'}</h2>
                </div>
                <p>
                  {prompt === 'ASK'
                    ? 'Your approximate location is used only to fetch the local forecast from Open-Meteo.'
                    : 'Search for your town, or set the temperature yourself.'}
                </p>
                {problem}
                <div className="row wrap gap8">
                  {prompt === 'ASK' ? (
                    <>
                      <button className="btn filled" onClick={useDeviceLocation}><Icon name="location" size={20} /> Use my location</button>
                      <button className="btn text" onClick={() => ((session.declined = true), setSheet('city'))}>Search a city</button>
                    </>
                  ) : (
                    <button className="btn filled" onClick={() => setSheet('city')}><Icon name="search" size={20} /> Search a city</button>
                  )}
                  <button className="btn text" onClick={() => setSheet('manual')}>Set temperature</button>
                </div>
              </section>
            )}
            <JustAdded data={data} />
            {trip && (
              <p className="row center-v gap8 muted" data-testid="on-trip">
                <Icon name="luggage" size={18} />
                <span className="grow">{packed ? `In ${trip.place.name}: only what you packed.` : `On your trip to ${trip.place.name}.`}</span>
                <button className="btn text nowrap" onClick={notThere}>I'm not there</button>
              </p>
            )}
            <FilterRow label="Occasion" chosen={occasion}>
              {OCCASIONS.map(([label, f]) => <Chip key={label} selected={occasion === f} onClick={() => setOccasion(f)}>{label}</Chip>)}
            </FilterRow>
            <OutfitsSection data={data} state={outfits} retry={retry} savedKeys={savedKeys} toggleSave={toggleSave} wear={wear} occasion={occasion} />
            {noWeather}
            <PlannedToday data={data} weather={snapshot} />
            {away > 0 && (
              <p className="row center-v gap8 muted">
                <span className="grow">{away === 1 ? '1 piece is in the wash.' : `${away} pieces are in the wash.`}</span>
                <button className="btn text" onClick={() => (showWash(), go('wardrobe'))}>Show</button>
              </p>
            )}
          </>
        )}
      </main>

      {sheet === 'weather' && snapshot && (
        <Sheet title={`${temperature(snapshot.temperatureC, unit)}, ${CONDITION_NAME[snapshot.condition].toLowerCase()}`} onClose={() => setSheet('none')}>
          <div className="weather-more">
                {(() => {
                  const facts: string[] = placeLabel ? [placeLabel] : [];
                  if (!manual) facts.push(`Feels like ${temperature(snapshot.feelsLikeC, unit)}`);
                  const r = rainLabel(snapshot);
                  if (r) facts.push(r);
                  if (snapshot.dailyMinC != null && snapshot.dailyMaxC != null) facts.push(`Low ${temperature(snapshot.dailyMinC, unit)}, high ${temperature(snapshot.dailyMaxC, unit)}`);
                  if (!manual) facts.push(`Wind ${Math.round(snapshot.windKph)} km/h`);
                  return facts.length ? <ul className="col gap4" data-testid="weather-facts">{facts.map((f) => <li key={f}>{f}</li>)}</ul> : null;
                })()}
                <div className="row center-v gap8">
                <p className={'body-s grow ' + (stale ? 'error-text' : 'muted')}>
                  {manual
                    ? `Set by you ${freshness(snapshot.fetchedAt, now)}${data.weather.fetched || profile.location ? ', for today' : ''}`
                    : stale
                      ? `Saved weather from ${freshness(snapshot.fetchedAt, now)}, may be out of date`
                      : `Updated ${freshness(snapshot.fetchedAt, now)}`}
                </p>
                {!manual && <button className="icon-btn" onClick={() => refresh()} disabled={refreshing} aria-label="Refresh weather"><Icon name="refresh" size={20} /></button>}
                </div>
                {problem}
                <div className="row wrap gap8">
                  {manual ? (
                    <>
                      <button className="btn filled" onClick={useLive}><Icon name="refresh" size={20} /> Back to live weather</button>
                      <button className="btn text" onClick={() => setSheet('manual')}>Adjust</button>
                    </>
                  ) : (
                    <>
                      <button className="btn tonal" onClick={() => setSheet('city')}>Change place</button>
                      <button className="btn text" onClick={() => setSheet('manual')}>Set manually</button>
                    </>
                  )}
                </div>
          </div>
        </Sheet>
      )}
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
  if (state.state === 'loading') return <Skeleton hero text="Putting outfits together…" />;
  if (state.state === 'error') return <InfoCard icon="sparkle" title={state.message} message="Your wardrobe is safe. Try again." actionLabel="Try again" onAction={retry} />;
  // Clothes worn in the last two weeks move down the list, those to the user's taste up (scores are unchanged).
  const outfits = wornFirst(rank(state.value, data, occasion, data.weather.override ?? data.weather.fetched), data.wears, localDay(), occasion);
  const updating = state.updating && <div className="progress" role="progressbar" aria-label="Updating outfits" />;
  if (outfits.length === 0)
    return (
      <>
        {updating}
        <InfoCard icon="sparkle" title="Not enough for a full outfit yet" message={stillNeeded(wearable(data.items)) ?? 'Add a few more clothes.'}
          actionLabel="Add clothes" onAction={() => go('add')} secondaryLabel="See what's missing" onSecondary={() => go('suggestions')} />
      </>
    );
  if (!outfits.some(isComplete)) {
    const best = outfits[0];
    return (
      <>
        {updating}
        <InfoCard icon="sparkle" title="Your best partial outfit" message={stillNeeded(wearable(data.items)) ?? "You don't have enough pieces for a complete outfit yet."}
          actionLabel="See what to add" onAction={() => go('suggestions')} />
        <OutfitStage outfit={best} title="Best so far" saved={savedKeys.has(outfitKey(best))} onToggleSave={() => toggleSave(best)} />
      </>
    );
  }
  return (
    <>
      {updating}
      <Carousel key={occasion ?? 'any'} label="Outfits for today" start={outfits.filter(wear.worn).map(outfitKey).join()} tints={outfits.map((o) => roomColour(o.items))}>
        {outfits.map((o, i) => (
          <OutfitStage key={outfitKey(o)} outfit={o} title={wear.worn(o) ? "Today's outfit" : i === 0 ? 'Top pick' : `Option ${i + 1}`} saved={savedKeys.has(outfitKey(o))} onToggleSave={() => toggleSave(o)}
            wornToday={isComplete(o) ? wear.worn(o) : undefined} onToggleWorn={() => wear.toggle(o)} rating={isComplete(o) ? thumbs(o, data, occasion) : undefined} />
        ))}
      </Carousel>
    </>
  );
}

/** One card at a time, swiped sideways. Whenever [start] changes, it goes back to the first card. */
function Carousel({ label, start, tints, children }: { label: string; start: string; /** The colour of the room for each card. */ tints: (number | null)[]; children: ReactNode[] }) {
  const list = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState(0);
  const pos = useRef(0);
  const n = children.length;
  useTint(tints[Math.min(at, n - 1)] ?? null);
  const step = () => {
    const [a, b] = list.current?.children ?? [];
    return a && b ? (b as HTMLElement).offsetLeft - (a as HTMLElement).offsetLeft : 1;
  };
  const show = (i: number, smooth = true) => list.current?.scrollTo({ left: i * step(), behavior: smooth ? 'smooth' : 'auto' });
  const first = useRef(start);
  useEffect(() => {
    if (first.current === start) return;
    first.current = start;
    pos.current = 0; // at once: the scroll event comes later, and the next render keeps this place
    show(0, false);
  }, [start]);
  // When a rating re-orders the outfits, the same place stays in view, not the card that moved away.
  useLayoutEffect(() => {
    const el = list.current;
    const want = Math.min(pos.current, n - 1) * step();
    if (el && Math.abs(el.scrollLeft - want) > step() / 2) show(Math.min(pos.current, n - 1), false);
  }, [children, n]);
  return (
    <section className="stages" aria-label={label}>
      <ul className="carousel" ref={list} onScroll={(e) => {
        const el = e.currentTarget;
        // The last card cannot reach the left edge on a wide screen.
        const i = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 && el.scrollLeft > 0 ? n - 1 : Math.round(el.scrollLeft / step());
        pos.current = i;
        setAt(i);
      }}>
        {children.map((c, i) => <li key={i}>{c}</li>)}
      </ul>
      {n > 1 && (
        <>
          <div className="page-dots">
            <span className="hidden-text">{at + 1} of {n}</span>
            {children.map((_, i) => <i key={i} className={i === at ? 'on' : ''} />)}
          </div>
          <button className="icon-btn round carousel-nav" onClick={() => show(at - 1)} disabled={at === 0} aria-label="Previous outfit"><Icon name="back" /></button>
          <button className="icon-btn round flip carousel-nav" onClick={() => show(at + 1)} disabled={at === n - 1} aria-label="Next outfit"><Icon name="back" /></button>
        </>
      )}
    </section>
  );
}

/** What to do first, for a new user. Finished steps are ticked. */
function FirstSteps({ data, hasWeather, onWeather }: { data: AppData; hasWeather: boolean; onWeather: () => void }) {
  const [bringing, setBringing] = useState(false);
  const close = useCallback(() => setBringing(false), []);
  const steps: [string, string, boolean, () => void][] = [
    ['Photograph some clothes', 'A top, a bottom and shoes make a first outfit', false, () => go('add')],
    ['Set your colours', 'Your skin tone and favourites', data.profile.onboardingComplete, () => go('profile')],
    ['Choose your place', 'So outfits suit the weather', hasWeather, onWeather],
  ];
  return (
    <section className="card" aria-labelledby="first-h">
      <div>
        <h2 id="first-h">Your first outfit in three steps</h2>
        <p className="muted">It takes a couple of minutes. Photos stay on this device unless you sign in to sync.</p>
      </div>
      <ol className="steps" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
        {steps.map(([title, text, done, run], i) => (
          <li key={title}>
            <button className={'step' + (done ? ' done' : '')} onClick={run}>
              <span className="step-num">{done ? <Icon name="check" size={20} /> : i + 1}</span>
              <span className="col grow">
                <span className="title-m">{title}</span>{' '}
                <span className="body-s muted">{done ? 'Done' : text}</span>
              </span>
              <Icon name="next" className="muted" />
            </button>
          </li>
        ))}
      </ol>
      <button className="btn filled full" onClick={() => go('add')}><Icon name="camera" size={20} /> Add your first item</button>
      <button className="btn text full" onClick={() => setBringing(true)}>I already have a wardrobe</button>
      {bringing && <BringBack onClose={close} />}
    </section>
  );
}

/** For a new phone, or after the app was deleted: the clothes are in the account or in a backup file. */
function BringBack({ onClose }: { onClose: () => void }) {
  const signedIn = useAccount().user != null;
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const restore = async (file: File) => {
    setBusy(true);
    toast(await restoreBackup(file)); // with clothes, this screen makes way for the outfits
    setBusy(false);
    onClose();
  };
  return (
    <Sheet title="Get your clothes back" onClose={onClose}>
      {accountsConfigured && (signedIn
        ? <p className="body-m muted">You're signed in, and clothes in your account appear here by themselves. If nothing comes, sign in with the account you used before.</p>
        : (
          <div className="col gap8">
            <p className="body-m muted">If you had an account, sign in and everything comes back.</p>
            <button className="btn filled full" onClick={() => go('account')}><Icon name="account" size={20} /> Sign in</button>
          </div>
        ))}
      <div className="col gap8">
        <p className="body-m muted">If you saved a backup, choose the file. Its name begins with “wardrobe-match-backup”.</p>
        <button className="btn tonal full" onClick={() => input.current?.click()} disabled={busy}><Icon name="upload" size={20} /> {busy ? 'Restoring…' : 'Choose backup file'}</button>
        <input ref={input} type="file" accept="application/json,.json" hidden data-testid="restore-input"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void restore(f); }} />
      </div>
    </Sheet>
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
