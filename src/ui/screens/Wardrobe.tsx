import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { FORMALITIES, FORMALITY_NAME, SEASONS, SEASON_NAME, SLOTS, SLOT_NAME, categoryOrdinal, dominantColor, itemSlot, slotOrdinal, type ClothingItem, type Slot, type WearEntry } from '../../engine/model';
import { DEVICE_FULL, PROMPT_KEY, changeItems, deleteItems, getFlag, setAway, setStored, setFavorite, setFlag, type Change } from '../../data/db';
import { Chip, Confirm, EmptyState, FilterRow, Icon, ItemThumb, Loading, Sheet, TopBar, useDismiss } from '../components';
import { CUT_FAILED } from './ItemDetail';
import { colorSortKey, matchesSearch, warmthLabel } from '../format';
import { go, toast, useUnsavedWork, type AppData } from '../store';
import { clearBackgrounds, keepPhotos, noRoom, openPhotos, setByItself, useClearing } from '../clear';
import { useArriving, usePieces } from '../batch';
import { canCutOut } from '../../image/cutoutClient';
import { inApp } from '../phone';
import { notKeptNow, remindLater, saveBackupFile } from '../keep';
import { wearStats } from '../wear';
import { accountsConfigured, useAccount } from '../../sync/account';

type Sort = 'NEWEST' | 'CATEGORY' | 'COLOUR' | 'MOST' | 'LEAST';
/** From this many items on, a search field is shown. */
const SEARCH_FROM = 8;
const SORT_LABEL: Record<Sort, string> = { NEWEST: 'Newest', CATEGORY: 'Category', COLOUR: 'Colour', MOST: 'Most worn', LEAST: 'Least worn' };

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

/** Opens the wardrobe on the clothes in the wash. */
export const showWash = () => writeUi('wm.wash', true);

export function filterAndSort(all: ClothingItem[], slot: Slot | null, fav: boolean, sort: Sort, wears: WearEntry[] = []): ClothingItem[] {
  const f = all.filter((i) => (slot == null || itemSlot(i) === slot) && (!fav || i.favorite));
  return inOrder(f, sort, wears).sort((a, b) => Number(!!a.stored) - Number(!!b.stored)); // what is put away comes last
}

function inOrder(f: ClothingItem[], sort: Sort, wears: WearEntry[]): ClothingItem[] {
  if (sort === 'MOST' || sort === 'LEAST') {
    const stats = wearStats(wears);
    const [count, last] = [(i: ClothingItem) => stats.get(i.id)?.count ?? 0, (i: ClothingItem) => stats.get(i.id)?.last ?? ''];
    const less = (a: ClothingItem, b: ClothingItem) => count(a) - count(b) || last(a).localeCompare(last(b)) || a.createdAt - b.createdAt;
    return f.sort((a, b) => (sort === 'LEAST' ? less(a, b) : less(b, a)));
  }
  if (sort === 'NEWEST') return f.sort((a, b) => b.createdAt - a.createdAt);
  if (sort === 'CATEGORY')
    return f.sort((a, b) => slotOrdinal(itemSlot(a)) - slotOrdinal(itemSlot(b)) || categoryOrdinal(a.category) - categoryOrdinal(b.category) || b.createdAt - a.createdAt);
  return f.sort((a, b) => colorSortKey(dominantColor(a)) - colorSortKey(dominantColor(b)) || b.createdAt - a.createdAt);
}

export function WardrobeScreen({ data }: { data: AppData }) {
  const [slot, setSlotS] = useState<Slot | null>(() => readUi('wm.slot', null));
  const [fav, setFavS] = useState<boolean>(() => readUi('wm.fav', false));
  const [washS, setWashS] = useState<boolean>(() => readUi('wm.wash', false));
  const [putS, setPutS] = useState<boolean>(() => readUi('wm.put', false));
  const [sort, setSortS] = useState<Sort>(() => readUi('wm.sort', 'NEWEST'));
  const [sortOpen, setSortOpen] = useState(false);
  const sortRef = useDismiss<HTMLDivElement>(sortOpen, () => setSortOpen(false));
  const [query, setQueryS] = useState<string>(() => readUi('wm.query', ''));
  const [searching, setSearching] = useState(query !== '');
  const setQuery = (q: string) => (setQueryS(q), writeUi('wm.query', q));
  const setSlot = (s: Slot | null) => (setSlotS(s), writeUi('wm.slot', s));
  const setFav = (v: boolean) => (setFavS(v), writeUi('wm.fav', v));
  const setWash = (v: boolean) => (setWashS(v), writeUi('wm.wash', v));
  const setPut = (v: boolean) => (setPutS(v), writeUi('wm.put', v));
  const setSort = (v: Sort) => (setSortS(v), writeUi('wm.sort', v), setSortOpen(false));

  // null: nothing is being selected.
  const [chosen, setChosen] = useState<number[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [changing, setChanging] = useState(false);
  const stop = () => (setChosen(null), setDeleting(false), setChanging(false));
  useUnsavedWork(chosen != null, stop, true);
  const picked = chosen && data.owned.filter((i) => chosen.includes(i.id)); // some may have gone in a sync
  const hold = useHold(chosen == null, (id) => setChosen([id]));

  const showPrompt = !data.profile.onboardingComplete && !getFlag(PROMPT_KEY);
  const putAway = data.owned.filter((i) => i.stored);
  // If everything is put away, that is what there is to see.
  const put = putAway.length > 0 && (putS || !data.items.length);
  const searchable = data.owned.length >= SEARCH_FROM;
  const search = searchable ? query.trim() : '';
  const total = (search ? data.owned : data.items).length;
  const inWash = data.items.filter((i) => i.away);
  const wash = washS && !put && inWash.length > 0;
  // A list that ran empty is left for good: the next piece to go there must not open it again.
  useEffect(() => {
    if (!data.loaded) return;
    if (putS && !putAway.length) setPut(false);
    if (washS && !inWash.length) setWash(false);
  });
  const items = filterAndSort((put ? putAway : search ? data.owned : data.items).filter((i) => !search || matchesSearch(i, search)).filter((i) => !wash || i.away), slot, fav, sort, data.wears);
  const present = new Set((put ? putAway : data.items).map(itemSlot));
  const label = (n: number) => (n === 1 ? '1 item' : `${n} items`);

  const allAway = !!picked?.length && picked.every((i) => i.away);
  const allPut = !!picked?.length && picked.every((i) => i.stored);
  const allFav = !!picked?.length && picked.every((i) => i.favorite);
  const change = async (set: typeof setAway, of: 'away' | 'stored' | 'favorite', on: boolean, done: string) => {
    const before = picked!.filter((i) => !!i[of] !== on).map((i) => i.id);
    stop();
    try {
      await set(before, on);
      toast(done, { label: 'Undo', run: () => void set(before, !on).catch(() => toast("Couldn't undo that.")) });
    } catch {
      toast("Couldn't save that. Please try again.");
    }
  };
  const changeAll = async (c: Change) => {
    const before = picked!;
    stop();
    try {
      await changeItems(before.map((i) => i.id), c);
      const undo = async () => {
        for (const i of before) await changeItems([i.id], { warmth: i.warmth, formality: i.formality, seasons: i.seasons });
      };
      toast('Changes saved.', { label: 'Undo', run: () => void undo().catch(() => toast("Couldn't undo that.")) });
    } catch {
      toast("Couldn't save changes.");
    }
  };
  const remove = async () => {
    const ids = picked!.map((i) => i.id);
    stop();
    try {
      await deleteItems(ids);
    } catch {
      toast("Couldn't delete all of them. Please try again.");
    }
  };

  const prompt = showPrompt && (
    <section className="card tonal prompt-card" aria-label="Your colours">
      <Icon name="palette" />
      <div className="grow">
        <p>Get colours that suit you.</p>
        <button className="btn text small" onClick={() => go('profile')}>Set up my colours <Icon name="next" size={20} /></button>
      </div>
      <button className="icon-btn" aria-label="Dismiss" onClick={() => setFlag(PROMPT_KEY, true)}><Icon name="close" /></button>
    </section>
  );

  return (
    <div className="screen">
      {picked ? (
        <TopBar title={picked.length ? `${picked.length} selected` : 'Select clothes'} onBack={stop} actions={
          items.length > 0 && <button className="btn text small" onClick={() => setChosen(items.every((i) => chosen!.includes(i.id)) ? [] : [...new Set([...chosen!, ...items.map((i) => i.id)])])}>{items.every((i) => chosen!.includes(i.id)) ? 'Select none' : 'Select all'}</button>
        } />
      ) : <TopBar
        title="Wardrobe"
        actions={data.owned.length > 0 && (<>
          {searchable && <button className="icon-btn" aria-label="Search" aria-expanded={searching} onClick={() => (setSearching(!searching), searching && setQuery(''))}><Icon name={searching ? 'close' : 'search'} /></button>}
          <div className="menu-wrap" ref={sortRef}>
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
                <button role="menuitem" onClick={() => (setSortOpen(false), setChosen([]))}>Select several</button>
              </div>
            )}
          </div>
          <button className="icon-btn" aria-label="Add item" onClick={() => go('add')}><Icon name="plus" /></button>
        </>)}
      />}
      <main className="content">
        {!data.loaded ? (
          <Loading text="Loading wardrobe…" />
        ) : data.error ? (
          <EmptyState icon="warning" title={data.error} />
        ) : data.owned.length === 0 ? (
          <>
            {prompt}
            <WaitingCard />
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
            {!picked && <>
              {prompt || <BackupReminder items={data.owned} />}
              <WaitingCard />
              <ClearCard items={data.owned} />
            </>}
            {searchable && searching && (
              <label className="input-wrap">
                <Icon name="search" size={20} />
                <input type="search" autoFocus={!query} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your wardrobe" aria-label="Search your wardrobe" enterKeyHint="search" autoComplete="off" />
              </label>
            )}
            <FilterRow label="Filters" chosen={`${slot}|${wash}|${fav}|${put}`}>
              <Chip selected={slot == null && !wash && !fav && !put} onClick={() => (setSlot(null), setWash(false), setFav(false), setPut(false))}>All</Chip>
              {inWash.length > 0 && <Chip selected={wash} onClick={() => (setWash(!wash), setPut(false))}>In the wash ({inWash.length})</Chip>}
              {SLOTS.filter((s) => present.has(s) || s === slot).map((s) => (
                <Chip key={s} selected={slot === s} onClick={() => setSlot(slot === s ? null : s)}>{SLOT_NAME[s]}</Chip>
              ))}
              <Chip selected={fav} onClick={() => setFav(!fav)} >Favourites</Chip>
              {putAway.length > 0 && <Chip selected={put} onClick={() => (setPut(!put), setWash(false), setSlot(null))}>Put away ({putAway.length})</Chip>}
            </FilterRow>
            {wash && !picked && <button className="btn outlined" onClick={() => void setAway(inWash.map((i) => i.id), false)}><Icon name="check" size={18} /> Everything is back from the wash</button>}
            {items.length === 0 ? (
              <EmptyState icon="search" title={search ? `Nothing matches “${search}”` : 'Nothing matches these filters'} actionLabel="Show everything" onAction={() => (setSlot(null), setFav(false), setWash(false), setPut(false), setQuery(''), setSearching(false))} />
            ) : (
              <div className="grid" {...hold}>
                {items.map((i) => (picked
                  ? <ItemThumb key={i.id} item={i} picked={chosen!.includes(i.id)} onClick={() => setChosen((c) => (c!.includes(i.id) ? c!.filter((id) => id !== i.id) : [...c!, i.id]))} />
                  : <ItemThumb key={i.id} item={i} />))}
              </div>
            )}
            <p className="muted center-text" aria-live="polite">{put ? `${label(items.length)} put away` : slot || fav || search || wash ? `${items.length} of ${label(total)}` : label(total)}</p>
          </>
        )}
      </main>
      {picked && (
        <footer className="bottom-bar select-bar">
          <div className="row gap8 center-v">
            <button className="icon-btn round" disabled={!picked.length} aria-label={`Delete ${label(picked.length)}`} onClick={() => setDeleting(true)}><Icon name="trash" /></button>
            <button className="icon-btn round" disabled={!picked.length} aria-label={allFav ? 'Remove from favourites' : 'Add to favourites'}
              onClick={() => void change(setFavorite, 'favorite', !allFav, allFav ? 'No longer favourites.' : 'Added to your favourites.')}><Icon name={allFav ? 'heart' : 'heartOutline'} /></button>
            <button className="icon-btn round" disabled={!picked.length} aria-label={`Change ${label(picked.length)}`} onClick={() => setChanging(true)}><Icon name="edit" /></button>
            {allPut || put
              ? <button className="btn filled grow" disabled={!picked.length} onClick={() => void change(setStored, 'stored', false, 'Back in the wardrobe.')}>Back in the wardrobe</button>
              : <button className="btn filled grow" disabled={!picked.length} onClick={() => void change(setAway, 'away', !allAway, allAway ? 'Back from the wash.' : 'In the wash.')}>{allAway ? 'Wash is done' : 'Put in the wash'}</button>}
          </div>
        </footer>
      )}
      {changing && picked && <ChangeSheet title={`Change ${label(picked.length)}`} items={picked} onSave={(c) => void changeAll(c)} onPutAway={allPut ? undefined : () => void change(setStored, 'stored', true, 'Put away.')} onClose={() => setChanging(false)} />}
      {deleting && picked && (
        <Confirm title={`Delete ${label(picked.length)}?`} message="They will be removed from your wardrobe and from any saved outfits. This can't be undone." instead={allPut ? undefined : { label: picked.length === 1 ? 'Put it away' : 'Put them away', run: () => (setDeleting(false), void change(setStored, 'stored', true, 'Put away.')) }} confirmLabel="Delete"
          onConfirm={() => void remove()} onCancel={() => setDeleting(false)} />
      )}
    </div>
  );
}

/** What all of these have in common is chosen at first; what is not touched stays as it is with each piece. */
function ChangeSheet({ title, items, onSave, onPutAway, onClose }: { title: string; items: ClothingItem[]; onSave: (c: Change) => void; onPutAway?: () => void; onClose: () => void }) {
  const [change, setChange] = useState<Change>({});
  const same = <K extends 'warmth' | 'formality' | 'seasons'>(k: K): ClothingItem[K] | undefined =>
    items.every((i) => String(i[k]) === String(items[0][k])) ? items[0][k] : undefined;
  const now = { warmth: same('warmth'), formality: same('formality'), seasons: same('seasons'), ...change };
  const seasons = now.seasons;
  const set = (c: Change) => setChange({ ...change, ...c });
  const group = (name: string, chips: ReactNode) => (
    <div className="col gap8" role="group" aria-label={name}>
      <h3 className="title-s">{name}</h3>
      <div className="row wrap gap8">{chips}</div>
    </div>
  );
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="body-m muted">What you don't touch stays as it is.</p>
      {group('When do you wear them?', <>
        <Chip selected={seasons?.length === 0} onClick={() => set({ seasons: [] })}>Any season</Chip>
        {SEASONS.map((s) => (
          <Chip key={s} selected={!!seasons?.includes(s)} onClick={() => set({ seasons: SEASONS.filter((x) => (x === s ? !seasons?.includes(s) : seasons?.includes(x))) })}>{SEASON_NAME[s]}</Chip>
        ))}
      </>)}
      {group('How dressy are they?', FORMALITIES.map((f) => <Chip key={f} selected={now.formality === f} onClick={() => set({ formality: f })}>{FORMALITY_NAME[f]}</Chip>))}
      {group('How warm are they?', [1, 2, 3, 4, 5].map((w) => <Chip key={w} selected={now.warmth === w} onClick={() => set({ warmth: w })}>{warmthLabel(w).replace(/^./, (c) => c.toUpperCase())}</Chip>))}
      <button className="btn filled" disabled={!Object.keys(change).length} onClick={() => onSave(change)}>Save</button>
      {onPutAway && (
        <div className="col gap8">
          <button className="btn outlined" onClick={onPutAway}><Icon name="box" size={18} /> {items.length === 1 ? 'Put it away' : 'Put them away'}</button>
          <p className="body-s muted">For what is in storage, lent or no longer worn. It keeps its history, but isn't suggested.</p>
        </div>
      )}
    </Sheet>
  );
}

/** While [on], calls [start] with the piece that is held down. The click at the end of that touch then does nothing. */
function useHold(on: boolean, start: (id: number) => void) {
  const timer = useRef(0);
  const from = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const end = () => clearTimeout(timer.current);
  return {
    onPointerDown: (e: PointerEvent) => {
      end();
      held.current = false;
      const id = Number((e.target as Element).closest<HTMLElement>('[data-item]')?.dataset.item);
      if (!on || !id || !e.isPrimary || e.button !== 0) return;
      from.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => ((held.current = true), start(id)), 450);
    },
    onPointerMove: (e: PointerEvent) => Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 10 && end(),
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: end,
    onContextMenu: (e: { preventDefault(): void }) => (held.current || matchMedia('(pointer: coarse)').matches) && e.preventDefault(),
    onClickCapture: (e: { stopPropagation(): void }) => {
      if (held.current) e.stopPropagation();
      held.current = false;
    },
  };
}

/** Photos added together that still have to be saved. */
function WaitingCard() {
  const n = usePieces().length;
  const arriving = useArriving();
  if (!n && !arriving) return null;
  return (
    <section className="card tonal" aria-label="New photos">
      <p><strong>{n === 1 ? '1 new photo is' : `${n} new photos are`} waiting.</strong> Say what they are to add them to your wardrobe.</p>
      <button className="btn filled self-start" onClick={() => go('add')}>Continue</button>
    </section>
  );
}

/** Clothes look best without the floor they were photographed on. */
function ClearCard({ items }: { items: ClothingItem[] }) {
  const job = useClearing();
  const open = openPhotos(items);
  if (job)
    return job.of > 1 ? (
      <p className="row center-v center gap8 muted" role="status"><span className="spinner small" aria-hidden="true" /> Removing backgrounds, {job.done + 1 > job.of ? job.of : job.done + 1} of {job.of}</p>
    ) : null;
  if (!open.length || !canCutOut()) return null;
  const start = async () => {
    setByItself(true);
    const { made, failed } = await clearBackgrounds(open);
    if (failed) toast(noRoom() ? DEVICE_FULL : CUT_FAILED);
    else if (made < open.length) toast(`${made} of ${open.length} done. The others keep their photo.`);
  };
  return (
    <section className="card tonal" aria-label="Backgrounds">
      <p><strong>Let your clothes stand on their own.</strong> The app can take away the background of {open.length === 1 ? 'one photo' : `${open.length} photos`}. This happens on this device, and the photos are kept.</p>
      <div className="row wrap gap8">
        <button className="btn filled" onClick={() => void start()}>{open.length === 1 ? 'Remove background' : 'Remove backgrounds'}</button>
        <button className="btn text" onClick={() => keepPhotos(open.map((i) => i.imageId))}>Not now</button>
      </div>
    </section>
  );
}

/** A wardrobe that exists only in this browser is gone with it. */
function BackupReminder({ items }: { items: ClothingItem[] }) {
  const acct = useAccount();
  const [, look] = useState(0);
  const [busy, setBusy] = useState(false);
  const n = acct.ready && !acct.user ? notKeptNow(items) : 0;
  if (!n) return null;
  const save = async () => {
    setBusy(true);
    try {
      await saveBackupFile();
      toast('Backup saved to your downloads.');
    } catch {
      toast("Couldn't save the backup. Please try again.");
    }
    setBusy(false);
  };
  return (
    <section className="card tonal" aria-label="Backup">
      <p>{n === items.length ? `Your ${n} pieces are only on this device.` : `${n} new pieces are only on this device.`} {inApp() ? 'Uninstalling the app' : 'Clearing the browser'} would delete them.</p>
      <div className="row wrap gap8">
        <button className="btn filled" onClick={() => void save()} disabled={busy}><Icon name="download" size={18} /> {busy ? 'Saving…' : 'Save a backup'}</button>
        {accountsConfigured && <button className="btn text" onClick={() => go('account')}>Sync instead</button>}
        <button className="btn text" onClick={() => (remindLater(), look((x) => x + 1))}>Later</button>
      </div>
    </section>
  );
}
