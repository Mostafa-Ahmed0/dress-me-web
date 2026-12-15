import { useState } from 'react';
import { SLOTS, SLOT_NAME, categoryOrdinal, dominantColor, itemSlot, slotOrdinal, type ClothingItem, type Slot } from '../../engine/model';
import { PROMPT_KEY, getFlag, setFlag } from '../../data/db';
import { Chip, EmptyState, Icon, ItemThumb, Loading, TopBar } from '../components';
import { colorSortKey } from '../format';
import { go, type AppData } from '../store';

type Sort = 'NEWEST' | 'CATEGORY' | 'COLOUR';
const SORT_LABEL: Record<Sort, string> = { NEWEST: 'Newest', CATEGORY: 'Category', COLOUR: 'Colour' };

function readUi<T>(key: string, fallback: T): T {
  try {
    const v = sessionStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeUi(key: string, v: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

export function filterAndSort(all: ClothingItem[], slot: Slot | null, fav: boolean, sort: Sort): ClothingItem[] {
  const f = all.filter((i) => (slot == null || itemSlot(i) === slot) && (!fav || i.favorite));
  if (sort === 'NEWEST') return f.sort((a, b) => b.createdAt - a.createdAt);
  if (sort === 'CATEGORY')
    return f.sort((a, b) => slotOrdinal(itemSlot(a)) - slotOrdinal(itemSlot(b)) || categoryOrdinal(a.category) - categoryOrdinal(b.category) || b.createdAt - a.createdAt);
  return f.sort((a, b) => colorSortKey(dominantColor(a)) - colorSortKey(dominantColor(b)) || b.createdAt - a.createdAt);
}

export function WardrobeScreen({ data }: { data: AppData }) {
  const [slot, setSlotS] = useState<Slot | null>(() => readUi('wm.slot', null));
  const [fav, setFavS] = useState<boolean>(() => readUi('wm.fav', false));
  const [sort, setSortS] = useState<Sort>(() => readUi('wm.sort', 'NEWEST'));
  const [sortOpen, setSortOpen] = useState(false);
  const setSlot = (s: Slot | null) => (setSlotS(s), writeUi('wm.slot', s));
  const setFav = (v: boolean) => (setFavS(v), writeUi('wm.fav', v));
  const setSort = (v: Sort) => (setSortS(v), writeUi('wm.sort', v), setSortOpen(false));

  const showPrompt = !data.profile.onboardingComplete && !getFlag(PROMPT_KEY);
  const items = filterAndSort(data.items, slot, fav, sort);
  const present = new Set(data.items.map(itemSlot));
  const total = data.items.length;
  const label = (n: number) => (n === 1 ? '1 item' : `${n} items`);

  const prompt = showPrompt && (
    <section className="card tonal prompt-card">
      <Icon name="palette" />
      <div className="grow">
        <h2 className="title-s">Set your skin tone and favourite colours</h2>
        <p className="body-s">Outfits are matched to them.</p>
        <button className="btn filled" onClick={() => go('profile')}>Set up my colours</button>
      </div>
      <button className="icon-btn" aria-label="Dismiss" onClick={() => setFlag(PROMPT_KEY, true)}><Icon name="close" /></button>
    </section>
  );

  return (
    <div className="screen">
      <TopBar
        title="Wardrobe"
        actions={total > 0 && (
          <>
          <button className="icon-btn" onClick={() => go('history')} aria-label="Wear history"><Icon name="history" /></button>
          <div className="menu-wrap">
            <button className="icon-btn" aria-haspopup="menu" aria-expanded={sortOpen} aria-label={`Sort, currently by ${SORT_LABEL[sort].toLowerCase()}`} onClick={() => setSortOpen(!sortOpen)}>
              <Icon name="sort" />
            </button>
            {sortOpen && (
              <div className="menu" role="menu">
                {(Object.keys(SORT_LABEL) as Sort[]).map((s) => (
                  <button key={s} role="menuitemradio" aria-checked={s === sort} onClick={() => setSort(s)}>
                    Sort by {SORT_LABEL[s].toLowerCase()} {s === sort && <Icon name="check" size={18} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          </>
        )}
      />
      <main className="content">
        {!data.loaded ? (
          <Loading text="Loading wardrobe…" />
        ) : data.error ? (
          <EmptyState icon="warning" title={data.error} />
        ) : total === 0 ? (
          <>
            {prompt}
            <EmptyState
              icon="wardrobe"
              title="Your wardrobe is empty"
              message="Snap your first garment. It takes a few seconds: photo, a quick check, done."
              actionLabel="Add your first item"
              onAction={() => go('add')}
            />
          </>
        ) : (
          <>
            {prompt}
            <div className="chips-row scroll-x" role="group" aria-label="Filters">
              <Chip selected={fav} onClick={() => setFav(!fav)} icon="heart">Favourites</Chip>
              <Chip selected={slot == null} onClick={() => setSlot(null)}>All</Chip>
              {SLOTS.filter((s) => present.has(s) || s === slot).map((s) => (
                <Chip key={s} selected={slot === s} onClick={() => setSlot(slot === s ? null : s)}>{SLOT_NAME[s]}</Chip>
              ))}
            </div>
            <p className="label-l muted" aria-live="polite">{slot || fav ? `${items.length} of ${label(total)}` : label(total)}</p>
            {items.length === 0 ? (
              <EmptyState icon="search" title="Nothing matches these filters" actionLabel="Clear filters" onAction={() => (setSlot(null), setFav(false))} />
            ) : (
              <div className="grid">
                {items.map((i) => <ItemThumb key={i.id} item={i} />)}
              </div>
            )}
          </>
        )}
      </main>
      <button className="fab" onClick={() => go('add')}><Icon name="camera" /> Add item</button>
    </div>
  );
}
