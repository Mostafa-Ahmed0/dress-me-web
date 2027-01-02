// Browser storage: IndexedDB for items, photos (Blobs), saved outfits and the wear log; localStorage for the
// profile, the weather cache and small UI flags. Nothing leaves the browser unless the user signs in to sync
// (src/sync/): every write here also records a pending change, which the sync pushes when signed in.
import { openDB, type IDBPDatabase } from 'idb';
import { reloadWhenSafe } from '../ui/reload';
import { editClock, nextEditTime } from './clock';
import { emptyProfile, type ClothingItem, type Formality, type Rating, type SavedOutfit, type UserProfile, type WearEntry, type WeatherSnapshot } from '../engine/model';

const DB_NAME = 'wardrobe-match';
const DB_VERSION = 4; // 2: wear log; 3: sync ids (uid, modifiedAt) and the pending-changes store; 4: thumbs

export type SyncTable = 'items' | 'outfits' | 'wears' | 'ratings';
/** Items first: the others refer to them. */
export const SYNC_TABLES: SyncTable[] = ['items', 'outfits', 'wears', 'ratings'];

/** A local change not yet pushed: the record [uid] of [table] was saved or deleted at [modifiedAt]. */
export interface PendingChange {
  key: string; // `${table}:${uid}`
  table: SyncTable;
  uid: string;
  deleted: boolean;
  modifiedAt: number;
  /** Items only: the photo still has to be uploaded. */
  photo?: boolean;
  /** Items only: the same for the shop-style picture. */
  shop?: boolean;
}

/**
 * A photo as its raw bytes. Not as a Blob: Safari cannot store those in private browsing, which made adding
 * clothes fail there. Photos stored as a Blob by earlier versions are still read.
 */
export interface StoredImage {
  id: string;
  bytes?: ArrayBuffer;
  type?: string;
  blob?: Blob;
}

/** What to store for a photo. Needed before the transaction starts: one cannot wait for the bytes. */
export const imageRecord = async (id: string, photo: Blob): Promise<StoredImage> => ({ id, bytes: await photo.arrayBuffer(), type: photo.type });

interface Schema {
  items: { key: number; value: ClothingItem; indexes: { uid: string } };
  images: { key: string; value: StoredImage };
  outfits: { key: number; value: SavedOutfit; indexes: { uid: string } };
  wears: { key: number; value: WearEntry; indexes: { date: string; uid: string } };
  ratings: { key: number; value: Rating; indexes: { uid: string } };
  pending: { key: string; value: PendingChange };
}

let waitingForOtherTab = false;
/** True while the data cannot be opened because an older version of the app is open in another tab. */
export const isWaitingForOtherTab = () => waitingForOtherTab;

let dbp: Promise<IDBPDatabase<Schema>> | null = null;

export function db(): Promise<IDBPDatabase<Schema>> {
  if (!dbp) {
    dbp = openDB<Schema>(DB_NAME, DB_VERSION, {
      // A newer version of the app was opened in another tab and needs this one to let go of the data.
      blocking(_current, _newer, event) {
        reloadWhenSafe(() => {
          (event.target as IDBDatabase).close();
          location.reload();
        });
      },
      // The other way round: an older version is open elsewhere, with something unsaved.
      blocked() {
        waitingForOtherTab = true;
        notify();
      },
      upgrade(d, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          d.createObjectStore('items', { keyPath: 'id', autoIncrement: true });
          d.createObjectStore('images', { keyPath: 'id' });
          d.createObjectStore('outfits', { keyPath: 'id', autoIncrement: true });
        }
        if (oldVersion < 2) d.createObjectStore('wears', { keyPath: 'id', autoIncrement: true }).createIndex('date', 'date');
        if (oldVersion < 3) {
          d.createObjectStore('pending', { keyPath: 'key' });
          const now = Date.now();
          for (const name of ['items', 'outfits', 'wears'] as const) {
            const store = tx.objectStore(name);
            store.createIndex('uid', 'uid', { unique: true });
            // Give existing records a sync id. They are not marked pending: the first sign-in pushes everything.
            void store.openCursor().then(async function step(c): Promise<void> {
              if (!c) return;
              await c.update({ ...c.value, uid: c.value.uid ?? crypto.randomUUID(), modifiedAt: c.value.modifiedAt ?? now });
              return step(await c.continue());
            });
          }
        }
        if (oldVersion < 4) d.createObjectStore('ratings', { keyPath: 'id', autoIncrement: true }).createIndex('uid', 'uid', { unique: true });
      },
    });
  }
  void dbp.then(() => { waitingForOtherTab = false; }, () => undefined);
  return dbp;
}

const listeners = new Set<() => void>();
export const onChange = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const heard = () => listeners.forEach((l) => l());
/** Tells the app's other open tabs, which would otherwise show old data and could save it over the new. */
const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('wm.data');
if (tabs) tabs.onmessage = heard;
export const notify = () => {
  heard();
  tabs?.postMessage(null);
};

// ---------------------------------------------------------------- pending changes

type AnyTx = { objectStore(name: 'pending'): { get(k: string): Promise<PendingChange | undefined>; put(v: PendingChange): Promise<unknown> } };

/** Records that [uid] of [table] changed. Called inside the transaction that makes the change. */
async function markPending(tx: AnyTx, table: SyncTable, uid: string | undefined, deleted: boolean, modifiedAt: number, photo = false, shop = false) {
  if (!uid) return;
  const key = `${table}:${uid}`;
  const prev = await tx.objectStore('pending').get(key);
  // A photo not uploaded yet stays owed until the item is deleted.
  await tx.objectStore('pending').put({ key, table, uid, deleted, modifiedAt, photo: !deleted && (photo || !!prev?.photo), ...(!deleted && (shop || prev?.shop) ? { shop: true } : {}) });
}

export const pendingTx = markPending;

// ---------------------------------------------------------------- items

export async function allItems(): Promise<ClothingItem[]> {
  const items = await (await db()).getAll('items');
  return items.sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
}

export async function getItem(id: number): Promise<ClothingItem | undefined> {
  return (await db()).get('items', id);
}

export async function addItem(item: ClothingItem, photo: Blob): Promise<number> {
  const d = await db();
  const imageId = item.imageId || crypto.randomUUID();
  const image = await imageRecord(imageId, photo);
  const tx = d.transaction(['items', 'images', 'pending'], 'readwrite');
  await tx.objectStore('images').put(image);
  const { id: _omit, ...rest } = item;
  void _omit;
  const uid = item.uid ?? crypto.randomUUID();
  const modifiedAt = editClock();
  // In-line key with a key generator: IndexedDB assigns `id` and writes it into the stored record.
  const id = (await tx.objectStore('items').add({ ...rest, imageId, uid, modifiedAt } as ClothingItem)) as number;
  await markPending(tx, 'items', uid, false, modifiedAt, true);
  await tx.done;
  notify();
  return id;
}

/** Stores a photo that is not an item yet, and returns its id. */
export async function keepPhoto(photo: Blob): Promise<string> {
  const image = await imageRecord(crypto.randomUUID(), photo);
  await (await db()).put('images', image);
  return image.id;
}
/** The size of every stored photo, with the ids of those that have it. Reads one at a time: there may be hundreds. */
export async function photoSizes(): Promise<Map<number, string[]>> {
  const sizes = new Map<number, string[]>();
  for (let c = await (await db()).transaction('images').store.openCursor(); c; c = await c.continue()) {
    const size = c.value.bytes?.byteLength ?? c.value.blob?.size ?? 0;
    sizes.set(size, [...(sizes.get(size) ?? []), c.value.id]);
  }
  return sizes;
}
export async function samePhoto(id: string, photo: Blob): Promise<boolean> {
  const stored = await getImage(id);
  if (stored?.size !== photo.size) return false;
  const [a, b] = (await Promise.all([stored.arrayBuffer(), photo.arrayBuffer()])).map((x) => new Uint8Array(x));
  return a.every((x, i) => x === b[i]);
}
/** The piece that has this very [photo] already, also one on the wish list or put away. */
export async function addedBefore(photo: Blob): Promise<ClothingItem | undefined> {
  const items = await allItems();
  for (const id of (await photoSizes()).get(photo.size) ?? []) {
    const item = items.find((i) => i.imageId === id);
    if (item && (await samePhoto(id, photo))) return item;
  }
  return undefined;
}
export async function dropPhotos(ids: string[]): Promise<void> {
  const tx = (await db()).transaction('images', 'readwrite');
  await Promise.all(ids.map((id) => tx.store.delete(id)));
  await tx.done;
}
/** Of the photos [ids]: which are stored, and which already belong to an item. */
export async function storedAlready(ids: string[]): Promise<{ photos: Set<string>; items: Set<string> }> {
  const tx = (await db()).transaction(['images', 'items']);
  const keys = new Set(await tx.objectStore('images').getAllKeys());
  const used = new Set((await tx.objectStore('items').getAll()).map((i) => i.imageId));
  return { photos: new Set(ids.filter((id) => keys.has(id))), items: new Set(ids.filter((id) => used.has(id))) };
}

/** Adds items whose photos are stored already, all of them or none, and returns them. One that is there already is not added again. */
export async function addItems(items: ClothingItem[]): Promise<ClothingItem[]> {
  const tx = (await db()).transaction(['items', 'images', 'pending'], 'readwrite');
  const used = new Set((await tx.objectStore('items').getAll()).map((i) => i.imageId));
  const added: ClothingItem[] = [];
  for (const { id: _omit, ...rest } of items) {
    void _omit;
    if (used.has(rest.imageId) || !(await tx.objectStore('images').getKey(rest.imageId))) continue;
    const uid = crypto.randomUUID();
    const item = { ...rest, uid, modifiedAt: editClock() };
    const id = (await tx.objectStore('items').add(item as ClothingItem)) as number;
    await markPending(tx, 'items', uid, false, item.modifiedAt, true);
    added.push({ ...item, id });
  }
  await tx.done;
  notify();
  return added;
}

/** Updates an existing item. Does nothing if it is gone (e.g. a sync just applied its deletion), as on Android. */
export async function updateItem(item: ClothingItem): Promise<void> {
  const tx = (await db()).transaction(['items', 'pending'], 'readwrite');
  const stored = await tx.objectStore('items').get(item.id);
  if (!stored) return;
  const uid = item.uid ?? stored.uid ?? crypto.randomUUID();
  const modifiedAt = nextEditTime(stored.modifiedAt);
  await tx.objectStore('items').put({ ...item, uid, modifiedAt });
  await markPending(tx, 'items', uid, false, modifiedAt);
  await tx.done;
  notify();
}

/** Puts items in the wash, or takes them out again. */
export const setAway = (ids: number[], away: boolean) => changeItems(ids, { away });
/** Puts items away for long, or back in use. */
export const setStored = (ids: number[], stored: boolean) => changeItems(ids, { stored });
export const setFavorite = (ids: number[], favorite: boolean) => changeItems(ids, { favorite });

export type Change = Partial<Pick<ClothingItem, 'away' | 'stored' | 'favorite' | 'warmth' | 'formality' | 'seasons'>>;

/** The same [change] for all of these. Pieces that are like that already stay as they are. */
export async function changeItems(ids: number[], change: Change): Promise<void> {
  const keys = Object.keys(change) as (keyof Change)[];
  const tx = (await db()).transaction(['items', 'pending'], 'readwrite');
  for (const id of ids) {
    const item = await tx.objectStore('items').get(id);
    if (!item || keys.every((k) => String(item[k] ?? false) === String(change[k]))) continue;
    const modifiedAt = nextEditTime(item.modifiedAt);
    await tx.objectStore('items').put({ ...item, ...change, modifiedAt });
    await markPending(tx, 'items', item.uid, false, modifiedAt);
  }
  await tx.done;
  notify();
}

/** Says of the piece with this photo that its picture is now a shop-style one, the user's own, or neither. */
export async function setShopAt(imageId: string, now: 'made' | 'own' | 'none'): Promise<void> {
  const tx = (await db()).transaction(['items', 'pending'], 'readwrite');
  const item = (await tx.objectStore('items').getAll()).find((i) => i.imageId === imageId);
  if (!item || (now === 'none' && !item.shopAt)) return;
  const modifiedAt = nextEditTime(item.modifiedAt);
  await tx.objectStore('items').put({ ...item, shopAt: now === 'made' ? modifiedAt : now === 'own' ? -1 : 0, modifiedAt });
  await markPending(tx, 'items', item.uid, false, modifiedAt, false, now === 'made');
  await tx.done;
  notify();
}

/** What an item cost; 0 takes the price out. */
export async function setPrice(id: number, price: number): Promise<void> {
  const item = await getItem(id);
  if (item) await updateItem({ ...item, price });
}

/** What the user wrote down about an item; '' takes it out. */
export async function setNote(id: number, note: string): Promise<void> {
  const item = await getItem(id);
  if (item) await updateItem({ ...item, note });
}

/** Gives an item another photo. Everything else stays; a cut-out of the old photo goes. */
export async function replacePhoto(id: number, photo: Blob): Promise<void> {
  // A new id: pictures on screen are cached by it.
  const image = await imageRecord(crypto.randomUUID(), photo);
  const tx = (await db()).transaction(['items', 'images', 'pending'], 'readwrite');
  const item = await tx.objectStore('items').get(id);
  if (!item) return;
  const modifiedAt = nextEditTime(item.modifiedAt);
  await tx.objectStore('images').put(image);
  await tx.objectStore('images').delete(item.imageId);
  await tx.objectStore('images').delete(cutoutId(item.imageId));
  await tx.objectStore('items').put({ ...item, imageId: image.id, photoAt: modifiedAt, ...(item.shopAt ? { shopAt: 0 } : {}), modifiedAt });
  await markPending(tx, 'items', item.uid, false, modifiedAt, true);
  await tx.done;
  notify();
}

export async function deleteItems(ids: number[]): Promise<void> {
  for (const id of ids) await deleteItem(id);
}

export async function deleteItem(id: number): Promise<void> {
  const d = await db();
  const tx = d.transaction(['items', 'images', 'outfits', 'wears', 'ratings', 'pending'], 'readwrite');
  const item = await tx.objectStore('items').get(id);
  const now = nextEditTime(item?.modifiedAt);
  await tx.objectStore('items').delete(id);
  if (item?.imageId) {
    await tx.objectStore('images').delete(item.imageId);
    await tx.objectStore('images').delete(cutoutId(item.imageId));
  }
  await markPending(tx, 'items', item?.uid, true, now);
  // Saved outfits lose the deleted garment (they may become incomplete), as on Android.
  let cursor = await tx.objectStore('outfits').openCursor();
  while (cursor) {
    const o = cursor.value;
    if (o.itemIds.includes(id)) {
      const rest = o.itemIds.filter((x: number) => x !== id);
      const at = nextEditTime(o.modifiedAt, now);
      if (rest.length) await cursor.update({ ...o, itemIds: rest, modifiedAt: at });
      else await cursor.delete();
      await markPending(tx, 'outfits', o.uid, !rest.length, at);
    }
    cursor = await cursor.continue();
  }
  // Wear entries forget the deleted garment too; an entry with nothing left is removed.
  let wc = await tx.objectStore('wears').openCursor();
  while (wc) {
    const w = wc.value;
    if (w.itemIds.includes(id)) {
      const rest = w.itemIds.filter((x: number) => x !== id);
      const at = nextEditTime(w.modifiedAt, now);
      if (rest.length) await wc.update({ ...w, itemIds: rest, modifiedAt: at });
      else await wc.delete();
      await markPending(tx, 'wears', w.uid, !rest.length, at);
    }
    wc = await wc.continue();
  }
  // A thumb was for the whole outfit: without the garment it says nothing.
  for (const r of await tx.objectStore('ratings').getAll()) {
    if (!r.itemIds.includes(id)) continue;
    await tx.objectStore('ratings').delete(r.id);
    await markPending(tx, 'ratings', r.uid, true, nextEditTime(r.modifiedAt, now));
  }
  await tx.done;
  notify();
}

export async function getImage(imageId: string): Promise<Blob | undefined> {
  const image = await (await db()).get('images', imageId);
  return image?.bytes ? new Blob([image.bytes], { type: image.type }) : image?.blob;
}

/** Where the garment without its background is kept, next to the photo it was made from. On this device only. */
export const cutoutId = (imageId: string) => `cut:${imageId}`;

/** The ids of all cut-outs. */
export async function allCutouts(): Promise<Set<string>> {
  return new Set(((await (await db()).getAllKeys('images')) as string[]).filter((k) => k.startsWith(cutoutId(''))));
}

/** Keeps [cut] as the item's picture, or goes back to the photo with null. The photo itself is never changed. */
export async function setCutout(imageId: string, cut: Blob | null): Promise<void> {
  const d = await db();
  if (cut) await d.put('images', await imageRecord(cutoutId(imageId), cut));
  else await d.delete('images', cutoutId(imageId));
  notify();
}

/** The browser has no room left for what was to be stored. */
export const isFull = (e: unknown) => (e as Error | null)?.name === 'QuotaExceededError';
export const DEVICE_FULL = 'This device is full. Make some room on it, then try again.';
/** Throws if a picture could not be stored now. Told by storing one: what the browser says about its room is only a guess. */
export async function checkRoom(): Promise<void> {
  const d = await db();
  await d.put('images', { id: 'room', bytes: new Uint8Array(500_000).map((_, i) => i * 7919 >> 5).buffer, type: '' });
  await d.delete('images', 'room');
}

// ---------------------------------------------------------------- outfits

export async function allSavedOutfits(): Promise<SavedOutfit[]> {
  return (await (await db()).getAll('outfits')).sort((a, b) => b.createdAt - a.createdAt);
}

/** The names of outfits taken out of the saved ones since the app was opened: a second tap on the bookmark brings them back whole. */
export const namesBefore = new Map<string, string>();

export async function toggleSavedOutfit(itemIds: number[]): Promise<void> {
  const tx = (await db()).transaction(['outfits', 'pending'], 'readwrite');
  const key = [...itemIds].sort((a, b) => a - b).join('-');
  // More than one if two devices saved the same outfit: all of them go.
  const existing = (await tx.objectStore('outfits').getAll()).filter((o) => [...o.itemIds].sort((a, b) => a - b).join('-') === key);
  const now = editClock();
  const named = existing.find((o) => o.name)?.name;
  const name = namesBefore.get(key) ?? null;
  for (const o of existing) {
    await tx.objectStore('outfits').delete(o.id);
    await markPending(tx, 'outfits', o.uid, true, nextEditTime(o.modifiedAt, now));
  }
  if (!existing.length) {
    const uid = crypto.randomUUID();
    await tx.objectStore('outfits').add({ itemIds, name, createdAt: now, uid, modifiedAt: now } as unknown as SavedOutfit);
    await markPending(tx, 'outfits', uid, false, now);
  }
  await tx.done;
  if (named) namesBefore.set(key, named);
  else if (existing.length) namesBefore.delete(key);
  notify();
}

/** Saves an outfit put together by hand, or changes the saved outfit [id]. The same pieces are saved once, and keep their name if none is given. */
export async function saveOutfit(itemIds: number[], name: string, id?: number): Promise<number> {
  const tx = (await db()).transaction(['outfits', 'pending'], 'readwrite');
  const store = tx.objectStore('outfits');
  const all = await store.getAll();
  const same = all.filter((o) => wearKey(o.itemIds) === wearKey(itemIds));
  const keep = all.find((o) => o.id === id) ?? same[0];
  const now = editClock();
  for (const o of same) {
    if (o.id === keep?.id) continue;
    await store.delete(o.id);
    await markPending(tx, 'outfits', o.uid, true, nextEditTime(o.modifiedAt, now));
  }
  const record = {
    ...(keep ?? { createdAt: now }), itemIds, name: name.trim() || (id == null ? keep?.name : null) || null, uid: keep?.uid ?? crypto.randomUUID(), modifiedAt: nextEditTime(keep?.modifiedAt, now),
  };
  const key = (await store.put(record as SavedOutfit)) as number;
  await markPending(tx, 'outfits', record.uid, false, record.modifiedAt);
  await tx.done;
  notify();
  return key;
}

// ---------------------------------------------------------------- wear log

export async function allWears(): Promise<WearEntry[]> {
  return (await (await db()).getAll('wears')).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}

export const wearKey = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b).join('-');

/** Logs [itemIds] as worn on [date]. The same set of items on the same day is stored once. */
export async function logWear(itemIds: number[], date: string): Promise<number> {
  const tx = (await db()).transaction(['wears', 'pending'], 'readwrite');
  const sameDay = await tx.objectStore('wears').index('date').getAll(date);
  const existing = sameDay.find((w) => wearKey(w.itemIds) === wearKey(itemIds));
  if (existing) return existing.id;
  const now = editClock();
  const uid = crypto.randomUUID();
  const id = (await tx.objectStore('wears').add({ date, itemIds: [...new Set(itemIds)], createdAt: now, uid, modifiedAt: now } as unknown as WearEntry)) as number;
  await markPending(tx, 'wears', uid, false, now);
  await tx.done;
  notify();
  return id;
}

/** Corrects what was worn. If the same is logged for that day already, one entry is left. */
export async function changeWear(id: number, itemIds: number[]): Promise<void> {
  const ids = [...new Set(itemIds)];
  const tx = (await db()).transaction(['wears', 'pending'], 'readwrite');
  const entry = await tx.objectStore('wears').get(id);
  if (!entry || wearKey(entry.itemIds) === wearKey(ids)) return;
  const sameDay = (await tx.objectStore('wears').index('date').getAll(entry.date)).filter((w) => w.id !== id);
  const there = sameDay.some((w) => wearKey(w.itemIds) === wearKey(ids));
  const copies = sameDay.filter((w) => wearKey(w.itemIds) === wearKey(entry.itemIds)); // from other devices
  for (const w of there ? [entry, ...copies] : copies) {
    await tx.objectStore('wears').delete(w.id);
    await markPending(tx, 'wears', w.uid, true, nextEditTime(w.modifiedAt));
  }
  if (!there) {
    const modifiedAt = nextEditTime(entry.modifiedAt);
    await tx.objectStore('wears').put({ ...entry, itemIds: ids, modifiedAt });
    await markPending(tx, 'wears', entry.uid, false, modifiedAt);
  }
  await tx.done;
  notify();
}

/** Removes a wear entry, and any copy of it (the same items on the same day, logged on another device). */
export async function deleteWear(id: number): Promise<void> {
  const tx = (await db()).transaction(['wears', 'pending'], 'readwrite');
  const entry = await tx.objectStore('wears').get(id);
  if (!entry) return;
  for (const w of await tx.objectStore('wears').index('date').getAll(entry.date)) {
    if (wearKey(w.itemIds) !== wearKey(entry.itemIds)) continue;
    await tx.objectStore('wears').delete(w.id);
    await markPending(tx, 'wears', w.uid, true, nextEditTime(w.modifiedAt));
  }
  await tx.done;
  notify();
}

// ---------------------------------------------------------------- thumbs

export async function allRatings(): Promise<Rating[]> {
  return (await db()).getAll('ratings');
}

/** Sets the thumb of the outfit made of [itemIds], replacing an earlier one; null takes it back. */
export async function rateOutfit(itemIds: number[], liked: boolean | null, occasion: Formality | null): Promise<void> {
  const tx = (await db()).transaction(['ratings', 'pending'], 'readwrite');
  const store = tx.objectStore('ratings');
  // More than one if two devices rated the same outfit: all but the one kept go.
  const same = (await store.getAll()).filter((r) => wearKey(r.itemIds) === wearKey(itemIds));
  const now = editClock();
  const keep = liked == null ? undefined : same.shift();
  for (const r of same) {
    await store.delete(r.id);
    await markPending(tx, 'ratings', r.uid, true, nextEditTime(r.modifiedAt, now));
  }
  if (liked != null) {
    const modifiedAt = nextEditTime(keep?.modifiedAt, now);
    const uid = keep?.uid ?? crypto.randomUUID();
    if (keep) await store.put({ ...keep, uid, liked, occasion, modifiedAt });
    else await store.add({ itemIds: [...itemIds], liked, occasion, createdAt: now, uid, modifiedAt } as unknown as Rating);
    await markPending(tx, 'ratings', uid, false, modifiedAt);
  }
  await tx.done;
  notify();
}

// ---------------------------------------------------------------- profile & small values

const PROFILE_KEY = 'wm.profile';
/** When the profile was last changed here (epoch ms), and whether that change still has to be pushed. */
const PROFILE_MODIFIED_KEY = 'wm.profileModifiedAt';
const PROFILE_DIRTY_KEY = 'wm.profileDirty';
const WEATHER_KEY = 'wm.weather';
export const WEEK_KEY = 'wm.week';
export const TRIP_KEY = 'wm.trip';
/** Photos added together that are not items yet (src/ui/batch.ts). */
export const WAITING_KEY = 'wm.waiting';
export const waitingPhotos = () => (readJson<{ id: string }[]>(WAITING_KEY) ?? []).map((p) => p.id);
/** Pieces added up to this time also exist elsewhere: in a backup file or in the account. */
export const KEPT_KEY = 'wm.keptAt';
export const PROMPT_KEY = 'wm.profilePromptDismissed';

function readJson<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: keep in memory only */
  }
}

export function loadProfile(): UserProfile {
  return { ...emptyProfile(), ...(readJson<UserProfile>(PROFILE_KEY) ?? {}) };
}
export function saveProfile(p: UserProfile) {
  writeJson(PROFILE_KEY, p);
  writeJson(PROFILE_MODIFIED_KEY, nextEditTime(readJson<number>(PROFILE_MODIFIED_KEY)));
  writeJson(PROFILE_DIRTY_KEY, true);
  notify();
}

/** The profile's sync state: when it was last changed here and whether that is not pushed yet. */
export function profileSyncState(): { modifiedAt: number; dirty: boolean } {
  return { modifiedAt: readJson<number>(PROFILE_MODIFIED_KEY) ?? 0, dirty: readJson<boolean>(PROFILE_DIRTY_KEY) ?? false };
}
/** Marks the profile as pushed, unless it changed again since [modifiedAt]. */
export function profilePushed(modifiedAt: number) {
  if ((readJson<number>(PROFILE_MODIFIED_KEY) ?? 0) === modifiedAt) writeJson(PROFILE_DIRTY_KEY, null);
}
/** Stores a profile pulled from the account (not a local change). */
export function storePulledProfile(p: UserProfile, modifiedAt: number) {
  writeJson(PROFILE_KEY, p);
  writeJson(PROFILE_MODIFIED_KEY, modifiedAt);
  writeJson(PROFILE_DIRTY_KEY, null);
  notify();
}
/** Marks the profile as changed so that the next sync pushes it (first sign-in). */
export function markProfileDirty() {
  // Not in the future: a clock that ran ahead before the first sync must not beat later edits elsewhere.
  writeJson(PROFILE_MODIFIED_KEY, Math.min(readJson<number>(PROFILE_MODIFIED_KEY) ?? 0, editClock()));
  writeJson(PROFILE_DIRTY_KEY, true);
}
/** Forgets the profile and the last weather with its place (sign-out with "remove from this device"). */
export function clearProfile() {
  for (const k of [PROFILE_KEY, PROFILE_MODIFIED_KEY, PROFILE_DIRTY_KEY, WEATHER_KEY]) writeJson(k, null);
}

export function readJsonValue<T>(key: string): T | null {
  return readJson<T>(key);
}
export function writeJsonValue(key: string, value: unknown) {
  writeJson(key, value);
}

export interface StoredWeather {
  fetched: WeatherSnapshot | null;
  override: WeatherSnapshot | null;
}
/** Weather set by hand is for that day only, unless there is no real weather to go back to. */
export function loadWeather(): StoredWeather {
  const w = readJson<StoredWeather>(WEATHER_KEY) ?? { fetched: null, override: null };
  const old = w.override && new Date(w.override.fetchedAt).toDateString() !== new Date().toDateString();
  return old && (w.fetched || loadProfile().location) ? { ...w, override: null } : w;
}
export function saveWeather(w: StoredWeather) {
  writeJson(WEATHER_KEY, w);
  notify();
}

export function getFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
export function setFlag(key: string, v: boolean) {
  try {
    localStorage.setItem(key, v ? '1' : '0');
  } catch {
    /* ignore */
  }
  notify();
}

// ---------------------------------------------------------------- persistence

/** Asks the browser not to evict our storage. Returns the resulting state. */
export async function requestPersistence(): Promise<'persisted' | 'best-effort' | 'unsupported'> {
  try {
    if (!navigator.storage?.persist) return 'unsupported';
    if (await navigator.storage.persisted()) return 'persisted';
    return (await navigator.storage.persist()) ? 'persisted' : 'best-effort';
  } catch {
    return 'unsupported';
  }
}

/** Empties every store, pending changes included (nothing is pushed for what was cleared). */
export async function clearAll(): Promise<void> {
  const d = await db();
  const names = ['items', 'images', 'outfits', 'wears', 'ratings', 'pending'] as const;
  const tx = d.transaction([...names], 'readwrite');
  await Promise.all(names.map((s) => tx.objectStore(s).clear()));
  await tx.done;
  namesBefore.clear();
  writeJson(WEEK_KEY, null); // the plan names items that are gone
  writeJson(TRIP_KEY, null);
  writeJson(WAITING_KEY, null);
}
