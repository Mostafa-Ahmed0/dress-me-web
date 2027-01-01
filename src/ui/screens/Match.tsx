import { useEffect, useState } from 'react';
import { CATEGORY, CONDITION_NAME, FORMALITY_NAME, dominantColor, isComplete, outfitKey, wearable, type GapSuggestion, type Outfit } from '../../engine/model';
import { toggleSavedOutfit } from '../../data/db';
import { localDay, toggleWornToday, wornOn } from '../wear';
import { pool, rank, thumbs } from '../rank';
import { engine } from '../../worker/client';
import { ColorBar, EmptyState, GapSummary, Icon, InfoCard, ItemThumb, Loading, OutfitCard, Skeleton, TopBar } from '../components';
import { stillNeeded, temperature, titleOf } from '../format';
import { useTint } from '../motion';
import { back, go, toast, useAsync, type AppData } from '../store';

type GapsState = { state: 'loading' } | { state: 'ready'; gaps: GapSuggestion[] } | { state: 'error' };

export function MatchScreen({ id, data }: { id: number; data: AppData }) {
  const anchor = [...data.owned, ...data.wanted].find((i) => i.id === id);
  const owned = !anchor?.wanted; // what is only wished for cannot be worn or saved
  useTint(anchor ? dominantColor(anchor) : null);
  const weather = data.weather.override ?? data.weather.fetched;
  const [choice, setChoice] = useState<boolean | null>(null);
  const consider = weather != null && (choice ?? true);
  const ctx = { profile: data.profile, weather: consider ? weather : null, targetFormality: null };
  const key = data.loaded && anchor ? `${data.rev}|${consider}` : null;
  const [outfits, retry] = useAsync<Outfit[]>(key, () => pool(data, wearable(data.items), (from, n) => engine.outfitsAround(anchor!, from, ctx, n), ctx.weather ?? undefined), "Couldn't build outfits right now.");
  const [gaps, setGaps] = useState<Record<string, GapsState>>({});
  const [gapsKey, setGapsKey] = useState(key);
  if (gapsKey !== key) {
    setGapsKey(key);
    setGaps({});
  }
  const savedKeys = new Set(data.saved.map((s) => [...s.itemIds].sort((a, b) => a - b).join('-')));
  const toggleSave = (o: Outfit) => toggleSavedOutfit(o.items.map((i) => i.id)).catch(() => toast("Couldn't update saved outfits. Please try again."));

  const loadGaps = (o: Outfit) => {
    const k = outfitKey(o);
    if (gaps[k]?.state === 'ready' || gaps[k]?.state === 'loading') return;
    setGaps((g) => ({ ...g, [k]: { state: 'loading' } }));
    engine.gapsForOutfit(o, data.items, ctx).then(
      (r) => setGaps((g) => (k in g ? { ...g, [k]: { state: 'ready', gaps: r } } : g)),
      () => setGaps((g) => (k in g ? { ...g, [k]: { state: 'error' } } : g)),
    );
  };

  return (
    <div className="screen">
      <TopBar title="Match this" onBack={() => back()} />
      <main className="content col gap12">
        {!data.loaded ? (
          <Loading text="Loading item…" />
        ) : !anchor ? (
          <EmptyState icon="search" title="This item is no longer in your wardrobe" message="It may have been deleted." actionLabel="Go back" onAction={() => back()} />
        ) : (
          <>
            <section className="card tonal">
              <div className="row gap12 center-v">
                <div className="anchor-thumb"><ItemThumb item={anchor} /></div>
                <div className="col gap4 grow">
                  <h2 className="title-l">{titleOf(anchor)}</h2>
                  <p className="body-m">{CATEGORY[anchor.category].displayName} · {FORMALITY_NAME[anchor.formality]}</p>
                  {anchor.colors.length > 0 && <ColorBar colors={anchor.colors} height={8} />}
                </div>
              </div>
              <label className={'switch-row' + (weather ? '' : ' disabled')}>
                <span className="col grow">
                  <span className="title-s">Consider today's weather</span>
                  <span className="body-s">
                    {weather
                      ? `${temperature(weather.temperatureC, data.profile.temperatureUnit)}, ${CONDITION_NAME[weather.condition].toLowerCase()}${weather.isManualOverride ? ' (set by you)' : ''}`
                      : 'No weather yet. Set it on the Today tab.'}
                  </span>
                </span>
                <input type="checkbox" role="switch" checked={consider} disabled={!weather} onChange={(e) => setChoice(e.target.checked)} />
              </label>
            </section>
            <h2 className="title-l">Outfits with this piece</h2>
            {outfits.state === 'loading' ? (
              <Skeleton text="Putting outfits together…" />
            ) : outfits.state === 'error' ? (
              <InfoCard icon="sparkle" title={outfits.message} message="Try again in a moment." actionLabel="Try again" onAction={retry} />
            ) : outfits.value.length === 0 ? (
              <InfoCard icon="wardrobe" title="Nothing to pair it with yet" message={stillNeeded([...wearable(data.items), ...(anchor ? [anchor] : [])]) ?? 'Add a few more pieces, or see what would go with it.'}
                actionLabel="Add clothes" onAction={() => go('add')} secondaryLabel="See suggestions" onSecondary={() => go('suggestions')} />
            ) : (
              <>
                {outfits.updating && <div className="progress" role="progressbar" aria-label="Updating outfits" />}
                {!outfits.value.some(isComplete) && (
                  <InfoCard icon="sparkle" title="No complete outfit yet" message="These are the closest combinations. Open “Better with…” to see what's missing." />
                )}
                {rank(outfits.value, data, null, ctx.weather ?? undefined).map((o, i) => (
                  <OutfitCard
                    key={outfitKey(o)}
                    outfit={o}
                    title={i === 0 ? 'Best match' : `Option ${i + 1}`}
                    saved={owned ? savedKeys.has(outfitKey(o)) : undefined}
                    onToggleSave={() => toggleSave(o)}
                    wornToday={owned && isComplete(o) ? wornOn(data.wears, o.items.map((x) => x.id), localDay()) != null : undefined}
                    onToggleWorn={() => toggleWornToday(o, data.wears)}
                    rating={owned && isComplete(o) ? thumbs(o, data, null) : undefined}
                    footer={<BetterWith outfit={o} state={gaps[outfitKey(o)]} onLoad={() => loadGaps(o)} />}
                  />
                ))}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function BetterWith({ outfit, state, onLoad }: { outfit: Outfit; state: GapsState | undefined; onLoad: () => void }) {
  const [open, setOpen] = useState(false);
  // Also reloads when the results were dropped because something was saved or logged meanwhile.
  const needsLoad = open && !state;
  useEffect(() => {
    if (needsLoad) onLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsLoad]);
  return (
    <>
      <button className="btn text small" aria-expanded={open} onClick={() => setOpen(!open)}>
        {isComplete(outfit) ? 'Better with…' : "What's missing"} <Icon name={open ? 'up' : 'down'} size={18} />
      </button>
      {open && (
        !state || state.state === 'loading' ? <Loading text="Looking for what would help…" />
          : state.state === 'error' ? (
            <div className="row center-v"><p className="body-m error-text grow">Couldn't check this outfit.</p><button className="btn text" onClick={onLoad}>Retry</button></div>
          ) : state.gaps.length === 0 ? (
            <p className="body-m muted">Nothing to add. This outfit already works.</p>
          ) : (
            <div className="col gap12">
              <p className="label-l muted">This outfit would be better with…</p>
              {state.gaps.map((g) => <GapSummary key={g.category + g.color.argb} gap={g} swatch={36} />)}
            </div>
          )
      )}
    </>
  );
}
