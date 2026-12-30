import { PRIORITIES, gapKey, type GapSuggestion } from '../../engine/model';
import { engine } from '../../worker/client';
import { EmptyState, GapCard, Icon, InfoCard, Loading, TopBar } from '../components';
import { priorityLabel } from '../format';
import { go, useAsync, type AppData } from '../store';

export function SuggestionsScreen({ data }: { data: AppData }) {
  const weather = data.weather.override ?? data.weather.fetched;
  const [state, retry] = useAsync<GapSuggestion[]>(
    data.loaded && data.items.length ? `${data.rev}` : null,
    () => engine.findGaps(data.items, { profile: data.profile, weather, targetFormality: null }),
    "Couldn't work out suggestions right now.",
  );
  let body;
  if (!data.loaded) body = <Loading text="Looking through your wardrobe…" />;
  else if (data.items.length === 0)
    body = <EmptyState icon="wardrobe" title="Add a few items first" message="Photograph some of your clothes. Suggestions for what's missing will appear here." actionLabel="Go to Wardrobe" onAction={() => go('wardrobe')} />;
  else if (state.state === 'loading') body = <Loading text="Looking through your wardrobe…" />;
  else if (state.state === 'error') body = <EmptyState icon="sparkle" title={state.message} message="Your wardrobe is safe. Try again." actionLabel="Try again" onAction={retry} />;
  else {
    const seen = new Set<string>();
    const unique = state.value.filter((g) => (seen.has(gapKey(g)) ? false : (seen.add(gapKey(g)), true)));
    const groups = PRIORITIES.map((p) => [p, unique.filter((g) => g.priority === p)] as const).filter(([, g]) => g.length > 0);
    body =
      groups.length === 0 ? (
        <EmptyState icon="check" title="Nothing missing" message="Your wardrobe covers the basics. Add more pieces and check back for new ideas." />
      ) : (
        <div className="col gap12">
          {state.updating && <div className="progress" role="progressbar" aria-label="Updating suggestions" />}
          <button className="btn outlined" onClick={() => go('whatif')}><Icon name="sparkle" size={18} /> What if I bought…</button>
          <p className="body-m muted">Pieces that would unlock more outfits from what you already own.</p>
          {!weather && (
            <InfoCard icon="cloudOff" title="Weather not included" message="Set a place or temperature on the Today tab to also get suggestions for the weather."
              actionLabel="Go to Today" onAction={() => go('today')} />
          )}
          {groups.map(([p, gaps]) => (
            <section key={p} className="col gap12" aria-label={priorityLabel(p)}>
              <h2 className="title-l section-gap">{priorityLabel(p)}</h2>
              {gaps.map((g) => <GapCard key={gapKey(g)} gap={g} />)}
            </section>
          ))}
        </div>
      );
  }
  return (
    <div className="screen">
      <TopBar title="Suggestions" />
      <main className="content">{body}</main>
    </div>
  );
}
