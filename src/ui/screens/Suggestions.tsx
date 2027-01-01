import { useMemo } from 'react';
import { CATEGORIES, PRIORITIES, gapKey, newItem, type GapSuggestion } from '../../engine/model';
import { engine } from '../../worker/client';
import { EmptyState, GapCard, Icon, InfoCard, Loading, Skeleton, Tile, TopBar } from '../components';
import { priorityLabel } from '../format';
import { go, useAsync, type AppData } from '../store';
import { learned } from '../taste';
import { Taught } from './Taste';
import { addsText, useWorth } from './Wishes';

/** The suggested piece as if it were there; the same suggestion always has the same number. */
const asItem = (g: GapSuggestion) => newItem({ id: CATEGORIES.indexOf(g.category) * 0x1000000 + (g.color.argb & 0xffffff), category: g.category, colors: [{ argb: g.color.argb, proportion: 1 }] });

export function SuggestionsScreen({ data }: { data: AppData }) {
  const weather = data.weather.override ?? data.weather.fetched;
  const [state, retry] = useAsync<GapSuggestion[]>(
    data.loaded && data.items.length ? `${data.rev}` : null,
    () => engine.findGaps(data.items, { profile: data.profile, weather, targetFormality: null }),
    "Couldn't work out suggestions right now.",
  );
  const gaps = state.state === 'ready' ? state.value : null;
  const worth = useWorth(useMemo(() => [...new Map((gaps ?? []).map(asItem).map((i) => [i.id, i])).values()], [gaps]), data);
  const ideas = (
    <>
      <div className="tiles">
        <Tile accent icon="sparkle" title="What if I bought…" text="Count the new outfits before you buy" onClick={() => go('whatif')} />
        <Tile icon="thumbUp" title="Teach it your taste" text={data.ratings.length ? 'Swipe through some more outfits' : 'Swipe yes or no on a few outfits'} onClick={() => go('taste')} />
      </div>
      <button className="row gap12 center-v list-row" onClick={() => go('look')}>
        <Icon name="gallery" />
        <span className="grow title-s">Copy a look from a picture</span>
        <Icon name="next" size={20} />
      </button>
      <button className="row gap12 center-v list-row" onClick={() => go('wishes')}>
        <Icon name="bookmarkOutline" />
        <span className="grow title-s">Wish list</span>
        {data.wanted.length > 0 && <span className="label-l muted">{data.wanted.length}</span>}
        <Icon name="next" size={20} />
      </button>
      <Taught {...learned(data.owned, data.ratings)} />
    </>
  );
  let body;
  if (!data.loaded) body = <Loading text="Looking through your wardrobe…" />;
  else if (data.items.length === 0)
    body = <EmptyState icon="wardrobe" title="Add a few items first" message="Photograph some of your clothes. Suggestions for what's missing will appear here." actionLabel="Go to Wardrobe" onAction={() => go('wardrobe')} />;
  else if (state.state === 'loading') body = <div className="col gap16">{ideas}<Skeleton text="Looking through your wardrobe…" /></div>;
  else if (state.state === 'error') body = <EmptyState icon="sparkle" title={state.message} message="Your wardrobe is safe. Try again." actionLabel="Try again" onAction={retry} />;
  else {
    const seen = new Set<string>();
    const unique = state.value.filter((g) => (seen.has(gapKey(g)) ? false : (seen.add(gapKey(g)), true)));
    const groups = PRIORITIES.map((p) => [p, unique.filter((g) => g.priority === p)] as const).filter(([, g]) => g.length > 0);
    body =
      groups.length === 0 ? (
        <>
          {ideas}
          <EmptyState icon="check" title="Nothing missing" message="Your wardrobe covers the basics. Add more pieces and check back for new ideas." />
        </>
      ) : (
        <div className="col gap16">
          {state.updating && <div className="progress" role="progressbar" aria-label="Updating suggestions" />}
          {ideas}
          <h2 className="section-gap">What's missing</h2>
          <p className="muted">Pieces that would unlock more outfits from what you already own.</p>
          {!weather && (
            <InfoCard icon="cloudOff" title="Weather not included" message="Set a place or temperature on the Today tab to also get suggestions for the weather."
              actionLabel="Go to Today" onAction={() => go('today')} />
          )}
          {groups.map(([p, gaps]) => (
            <section key={p} className="col gap12" aria-label={priorityLabel(p)}>
              {gaps.map((g) => {
                const w = worth.get(asItem(g).id);
                return <GapCard key={gapKey(g)} gap={g} worth={w && addsText(w)} ranked={groups.length > 1} />;
              })}
            </section>
          ))}
        </div>
      );
  }
  return (
    <div className="screen">
      <TopBar title="Ideas" />
      <main className="content">{body}</main>
    </div>
  );
}
