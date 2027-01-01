// Wear history: a month calendar of logged outfits, the selected day's outfits, most-worn pieces and
// pieces not worn for a month or more (or never).
import { useMemo, useState } from 'react';
import { type ClothingItem } from '../../engine/model';
import { deleteWear, logWear, setAway } from '../../data/db';
import { Confirm, EmptyState, Icon, ItemThumb, Loading, Photo, PickGrid, Sheet, Swatch, TopBar } from '../components';
import { back, go, toast, type AppData } from '../store';
import { titleOf } from '../format';
import { bestValue, showMoney } from '../worth';
import { USED_DAYS, usage, type Share } from '../used';
import { idleItems, localDay, parseDay, relativeDay, wearStats } from '../wear';

const IDLE_DAYS = 30;

export function HistoryScreen({ data }: { data: AppData }) {
  const today = localDay();
  const [month, setMonth] = useState(() => today.slice(0, 7)); // YYYY-MM
  const [selected, setSelected] = useState(today);
  const [shownToday, setShownToday] = useState(today);
  const [remove, setRemove] = useState<number | null>(null);
  const [logging, setLogging] = useState(false);
  if (today !== shownToday && !logging) {
    // A new day has begun: whoever was looking at today still is.
    setShownToday(today);
    if (selected === shownToday) (setSelected(today), setMonth(today.slice(0, 7)));
  }
  const byId = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items]);
  const byDay = useMemo(() => {
    const m = new Map<string, typeof data.wears>();
    for (const w of data.wears) m.set(w.date, [...(m.get(w.date) ?? []), w]);
    return m;
  }, [data.wears]);
  const stats = useMemo(() => wearStats(data.wears), [data.wears]);

  if (!data.loaded) return <div className="screen"><TopBar title="Wear history" onBack={() => back('plan')} /><Loading text="Loading…" /></div>;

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
  const value = bestValue(data.items, stats);
  const used = usage(data.items, data.wears, today);
  const idle = idleItems(data.items, data.wears, IDLE_DAYS, today);
  const firstThumb = (ids: number[]): ClothingItem | undefined => ids.map((id) => byId.get(id)).find(Boolean);

  return (
    <div className="screen">
      <TopBar title="Wear history" onBack={() => back('plan')} />
      <main className="content col gap16">
        {data.wears.length === 0 && (
          <EmptyState icon="calendar" title="Nothing logged yet"
            message="Tap “Wear this” on an outfit in Today or Match. Suggestions then rotate your clothes, and you'll see what you never wear."
            actionLabel="Go to Today" onAction={() => go('today')} />
        )}
        <section className="card col gap8" aria-label="Calendar">
          <div className="row center-v">
            <button className="icon-btn" onClick={() => shift(-1)} aria-label="Previous month"><Icon name="back" /></button>
            <h2 className="title-m grow center-text">{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
            <button className="icon-btn flip" onClick={() => shift(1)} disabled={month >= today.slice(0, 7)} aria-label="Next month"><Icon name="back" /></button>
          </div>
          <div className="cal">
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
                  <div className="garment" key={it.id}><ItemThumb item={it} /></div>
                ))}
              </div>
              <div className="row wrap">
                {w.itemIds.some((id) => byId.get(id) && !byId.get(id)!.away) && (
                  <button className="btn text small" onClick={() => setAway(w.itemIds, true).then(() => toast('In the wash.', { label: 'Undo', run: () => void setAway(w.itemIds, false) }), () => toast("Couldn't save that. Please try again."))}><Icon name="refresh" size={18} /> Put in the wash</button>
                )}
                <button className="btn text small" onClick={() => setRemove(w.id)}><Icon name="trash" size={18} /> Remove from log</button>
              </div>
            </article>
          ))}
          {data.items.length > 0 && <button className="btn outlined self-start" onClick={() => setLogging(true)}><Icon name="plus" size={18} /> Log what you wore</button>}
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
                      <span className="grow body-m">{titleOf(it)}</span>
                      <span className="label-l muted">{s.count}×</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {used.worn > 0 && (
          <section className="card" aria-labelledby="used-h">
            <div>
              <h2 id="used-h" className="title-l">{used.worn} of {used.of} {used.of === 1 ? 'piece' : 'pieces'} worn</h2>
              <p className="body-s muted">In the last {USED_DAYS} days, as far as you logged it.</p>
            </div>
            <Shares label="By kind" shares={used.kinds} />
            <Shares label="By colour" shares={used.colours} />
          </section>
        )}

        {value.length > 0 && (
          <section className="col gap8" aria-labelledby="value-h">
            <div>
              <h2 id="value-h" className="title-l">Best value</h2>
              <p className="body-s muted">What each costs every time you wear it.</p>
            </div>
            <ul className="col gap4">
              {value.slice(0, 5).map(({ item, each }) => (
                <li key={item.id}>
                  <button className="row gap12 center-v list-row" onClick={() => go(`item/${item.id}`)}>
                    <Photo imageId={item.imageId} alt="" className="mini-thumb" />
                    <span className="grow body-m">{titleOf(item)}</span>
                    <span className="label-l muted">{showMoney(each)}</span>
                  </button>
                </li>
              ))}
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
                      <span className="grow body-m">{titleOf(it)}</span>
                      <span className="label-s muted">{s ? `last ${relativeDay(s.last, today)}` : 'never logged'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
      {logging && (
        <LogSheet data={data} title={selected === today ? 'What did you wear today?' : `What did you wear on ${parseDay(selected).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}?`}
          onClose={() => setLogging(false)}
          onLog={(ids) => {
            setLogging(false);
            logWear(ids, selected).then(() => toast('Logged.'), () => toast("Couldn't log it. Please try again."));
          }} />
      )}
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

/** Picks the pieces worn on a day: one by one, or a saved outfit at once. */
function LogSheet({ data, title, onClose, onLog }: { data: AppData; title: string; onClose: () => void; onLog: (ids: number[]) => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const known = new Map(data.items.map((i) => [i.id, i]));
  const saved = data.saved.map((s) => s.itemIds.filter((id) => known.has(id))).filter((ids) => ids.length > 0);
  return (
    <Sheet title={title} onClose={onClose}>
      {saved.length > 0 && (
        <div className="col gap8">
          <h3 className="title-s">Saved outfits</h3>
          <div className="row gap8 scroll-x">
            {saved.map((ids, i) => (
              <button key={i} className="pick-outfit" onClick={() => setPicked(ids)} aria-label={`Pick ${ids.map((id) => titleOf(known.get(id)!)).join(', ')}`}>
                {ids.map((id) => <Photo key={id} imageId={known.get(id)!.imageId} alt="" className="mini-thumb" />)}
              </button>
            ))}
          </div>
        </div>
      )}
      <h3 className="title-s">Your clothes</h3>
      <PickGrid items={data.items} picked={picked} onPick={(i) => setPicked(picked.includes(i.id) ? picked.filter((x) => x !== i.id) : [...picked, i.id])} />
      <div className="sheet-actions">
        <button className="btn filled wide" disabled={picked.length === 0} onClick={() => onLog(picked)}>{picked.length === 0 ? 'Pick what you wore' : `Log ${picked.length} ${picked.length === 1 ? 'piece' : 'pieces'}`}</button>
      </div>
    </Sheet>
  );
}

/** How much is worn of each, as bars. */
function Shares({ label, shares }: { label: string; shares: Share[] }) {
  if (!shares.length) return null;
  return (
    <div className="shares">
      <h3 className="title-s">{label}</h3>
      <ul>
        {shares.map((s) => (
          <li key={s.name}>
            {s.argb != null && <Swatch argb={s.argb} size={20} />}
            <span className="body-m share-name">{s.name}</span>{' '}
            <span className="bar grow" aria-hidden="true"><span style={{ width: `${(100 * s.worn) / s.of}%` }} /></span>{' '}
            <span className="label-l muted share-count">{s.worn} of {s.of}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
