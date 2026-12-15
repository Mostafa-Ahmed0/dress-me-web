// Wear history: a month calendar of logged outfits, the selected day's outfits, most-worn pieces and
// pieces not worn for a month or more (or never).
import { useMemo, useState } from 'react';
import { displayName, type ClothingItem } from '../../engine/model';
import { deleteWear } from '../../data/db';
import { Confirm, EmptyState, Icon, ItemThumb, Loading, Photo, TopBar } from '../components';
import { back, go, toast, type AppData } from '../store';
import { idleItems, localDay, parseDay, relativeDay, wearStats } from '../wear';

const IDLE_DAYS = 30;

export function HistoryScreen({ data }: { data: AppData }) {
  const today = localDay();
  const [month, setMonth] = useState(() => today.slice(0, 7)); // YYYY-MM
  const [selected, setSelected] = useState(today);
  const [remove, setRemove] = useState<number | null>(null);
  const byId = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items]);
  const byDay = useMemo(() => {
    const m = new Map<string, typeof data.wears>();
    for (const w of data.wears) m.set(w.date, [...(m.get(w.date) ?? []), w]);
    return m;
  }, [data.wears]);
  const stats = useMemo(() => wearStats(data.wears), [data.wears]);

  if (!data.loaded) return <div className="screen"><TopBar title="Wear history" onBack={() => back()} /><Loading text="Loading…" /></div>;

  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysIn = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday first
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let d = 1; d <= daysIn; d++) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  const shift = (n: number) => {
    const d = new Date(y, m - 1 + n, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const dayEntries = byDay.get(selected) ?? [];
  const most = [...stats.entries()].filter(([id]) => byId.has(id)).sort((a, b) => b[1].count - a[1].count).slice(0, 6);
  const idle = idleItems(data.items, data.wears, IDLE_DAYS, today);
  const firstThumb = (ids: number[]): ClothingItem | undefined => ids.map((id) => byId.get(id)).find(Boolean);

  return (
    <div className="screen">
      <TopBar title="Wear history" onBack={() => back()} />
      <main className="content col gap16">
        {data.wears.length === 0 && (
          <EmptyState icon="calendar" title="Nothing logged yet"
            message="Tap “Wear today” on an outfit in Today or Match. Suggestions then rotate your clothes, and you'll see what you never wear."
            actionLabel="Go to Today" onAction={() => go('today')} />
        )}
        <section className="card col gap8" aria-label="Calendar">
          <div className="row center-v">
            <button className="icon-btn" onClick={() => shift(-1)} aria-label="Previous month"><Icon name="back" /></button>
            <h2 className="title-m grow center-text">{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
            <button className="icon-btn flip" onClick={() => shift(1)} disabled={month >= today.slice(0, 7)} aria-label="Next month"><Icon name="back" /></button>
          </div>
          <div className="cal" role="grid">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="label-s muted cal-head" aria-hidden>{d}</span>)}
            {cells.map((day, i) => {
              if (!day) return <span key={i} />;
              const entries = byDay.get(day);
              const thumb = entries && firstThumb(entries[0].itemIds);
              const label = parseDay(day).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }) + (entries ? `, ${entries.length} outfit${entries.length > 1 ? 's' : ''}` : '');
              return (
                <button key={day} className={'cal-day' + (day === selected ? ' sel' : '') + (day === today ? ' today' : '')} disabled={day > today}
                  aria-label={label} aria-pressed={day === selected} onClick={() => setSelected(day)}>
                  {thumb ? <Photo imageId={thumb.imageId} alt="" className="cal-thumb" /> : null}
                  <span className="cal-num">{Number(day.slice(8))}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="col gap8" aria-labelledby="day-h">
          <h2 id="day-h" className="title-l">{selected === today ? 'Today' : parseDay(selected).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
          {dayEntries.length === 0 ? <p className="body-m muted">No outfit logged for this day.</p> : dayEntries.map((w) => (
            <article key={w.id} className="card col gap8">
              <div className="garments">
                {w.itemIds.map((id) => byId.get(id)).filter((x): x is ClothingItem => !!x).map((it) => (
                  <div className="garment" key={it.id}><ItemThumb item={it} showDetails={false} /></div>
                ))}
              </div>
              <button className="btn text small start" onClick={() => setRemove(w.id)}><Icon name="trash" size={18} /> Remove from log</button>
            </article>
          ))}
        </section>

        {most.length > 0 && (
          <section className="col gap8" aria-labelledby="most-h">
            <h2 id="most-h" className="title-l">Most worn</h2>
            <ul className="col gap4">
              {most.map(([id, s]) => {
                const it = byId.get(id)!;
                return (
                  <li key={id}>
                    <button className="row gap12 center-v list-row" onClick={() => go(`item/${id}`)}>
                      <Photo imageId={it.imageId} alt="" className="mini-thumb" />
                      <span className="grow body-m">{displayName(it)}</span>
                      <span className="label-l muted">{s.count}×</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {data.items.length > 0 && (
          <section className="col gap8" aria-labelledby="idle-h">
            <h2 id="idle-h" className="title-l">Not worn lately</h2>
            <p className="body-s muted">Not logged in the last {IDLE_DAYS} days. Try “Match this” on one of them.</p>
            {idle.length === 0 ? <p className="body-m muted">You've worn everything recently.</p> : (
              <ul className="col gap4">
                {idle.slice(0, 12).map(({ it, s }) => (
                  <li key={it.id}>
                    <button className="row gap12 center-v list-row" onClick={() => go(`match/${it.id}`)}>
                      <Photo imageId={it.imageId} alt="" className="mini-thumb" />
                      <span className="grow body-m">{displayName(it)}</span>
                      <span className="label-s muted">{s ? `last ${relativeDay(s.last, today)}` : 'never logged'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
      {remove != null && (
        <Confirm title="Remove this entry?" message="The clothes stay in your wardrobe; only this day's log entry is removed." confirmLabel="Remove"
          onCancel={() => setRemove(null)}
          onConfirm={() => {
            const id = remove;
            setRemove(null);
            deleteWear(id).catch(() => toast("Couldn't remove it. Please try again."));
          }} />
      )}
    </div>
  );
}
